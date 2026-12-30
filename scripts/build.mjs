// Collects headlines from the RSS feeds in sources.json, adds them to the weekly archive
// (data/archive.json) and builds the website into dist/.
// Run with: npm run build
import { readFile, writeFile, mkdir, copyFile, rm, cp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';
import Parser from 'rss-parser';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { canRewrite, writeStory } from './rewrite.mjs';
import { writeDigest } from './digest.mjs';
import { readColumns, readPages } from './columns.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, 'dist');
const archiveFile = path.join(root, 'data', 'archive.json');
const digestsFile = path.join(root, 'data', 'digests.json');
const pagesFile = path.join(root, 'data', 'pages.json');  // every AI-written article page, kept permanently

const DOMAIN = 'jatimsepekan.com';
const ADSENSE_CLIENT = 'ca-pub-4160138577851742';  // Google AdSense publisher ID
const ANALYTICS_ID = 'G-VXYM2H2SEV';  // Google Analytics 4 measurement ID
const EDITION_DAYS = 7;          // one edition = the last 7 days
const KEEP_DAYS = 8;             // the archive keeps a little more than one edition
const MAX_PER_SOURCE_PER_DAY = 25; // so one busy site cannot fill a whole day
const SUMMARY_LENGTH = 200;      // characters
const MAX_STORIES_PER_RUN = 15;  // AI-written articles per hourly run, to keep the cost predictable
const BODY_LENGTH = 8000;        // characters of a press release kept for the AI writer
const USER_AGENT = 'Mozilla/5.0 (compatible; JatimSepekan/0.2; +https://' + DOMAIN + ')';

// Indonesian sites can be slow to answer servers abroad (GitHub runs in the US): allow 30 seconds
// to connect instead of 10. EnvHttpProxyAgent also respects a proxy when one is set.
setGlobalDispatcher(new EnvHttpProxyAgent({ connect: { timeout: 30000 } }));

// Downloads a page; when it fails (timeout, connection reset, server error, block), waits a
// few seconds and tries once more.
async function fetchText(url, attempts = 2) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(45000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } catch (err) {
      if (attempt >= attempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}

const parser = new Parser({
  customFields: { item: [['media:content', 'mediaContent'], ['media:thumbnail', 'mediaThumbnail']] },
});

const decode = (s) => s
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&[a-z]+;/gi, ' ');

const clean = (html = '') => decode(String(html).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function shorten(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return cut.slice(0, cut.lastIndexOf(' ')).replace(/[\s,.;:–-]+$/, '') + '…';
}

// Removes datelines at the start of a summary: "JATIMTIMES - ", "Surabaya (ANTARA) - ",
// "KOMINFO, Sidoarjo – ", "Pemkab Pamekasan- ", "Media Center, Senin ( 16/11 ) ".
function dropDateline(text) {
  return text
    .replace(/^[^.!?]{0,40}?\([A-Za-z]+\)\s*[-–—]\s*/, '')
    .replace(/^[A-Z][A-Z .]{2,30}\s[-–—]\s/, '')
    .replace(/^[A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?,\s*[A-Z][a-z]+\s*[-–—]\s*/, '')
    .replace(/^(?:Pemkab|Pemkot|Humas|Diskominfo|Kominfo)\s+\w+\s*[-–—]\s*/, '')
    .replace(/^[^.!?]{0,40}?\(\s*\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*\)\s*[-–—,]?\s*/, '');
}

// Removes promotional leftovers from a summary: links, "Ikuti kami di ...", "Baca juga ...",
// and labels such as "Ringkasan Berita *".
function tidySummary(text = '') {
  return text
    .replace(/^Ringkasan Berita\s*\*?\s*/i, '')
    .replace(/^[A-Z][\w.]*(?:\s[A-Z][\w.]*){0,2}\s+[–—]\s+/, '')  // "Malang Post – " at the start
    .replace(/^[A-Z][a-z]+(?:\s[A-Z][a-z]+)?,\s*[\w.]+\.(?:id|com|net)\s+[–—-]\s+/, '')  // "Malang, Tugumalang.id – "
    .split(/\s+The post\s/)[0]  // WordPress feeds end with "The post ... appeared first on ..."
    .split(/\s+--\s+|\s*(?:Ikuti kami|Baca juga|Simak juga|Simak berita|Dapatkan update|Klik di sini)\b/i)[0]
    .replace(/(?:👉\s*)?https?:\/\/\S+/g, '')
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function findImage(item) {
  const fromAttr = (x) => x && (x.$?.url || x.url);
  const candidates = [
    item.enclosure?.type?.startsWith('image') || item.enclosure?.url?.match(/\.(jpe?g|png|webp)/i) ? item.enclosure.url : null,
    fromAttr(Array.isArray(item.mediaContent) ? item.mediaContent[0] : item.mediaContent),
    fromAttr(Array.isArray(item.mediaThumbnail) ? item.mediaThumbnail[0] : item.mediaThumbnail),
    (item['content:encoded'] || item.content || '').match(/<img[^>]+src=["']([^"']+)["']/i)?.[1],
  ];
  const url = candidates.find((u) => typeof u === 'string' && u.startsWith('http'));
  return url ? decode(url) : null;
}

// What each source delivered in this run, for the report page (/laporan/).
const sourceStatus = {};

async function fetchSource(source) {
  try {
    const feed = await parser.parseString(await fetchText(source.url));
    const items = feed.items.map((item) => {
      const date = fixClock(new Date(item.isoDate || item.pubDate));
      const summary = dropDateline(clean(item.contentSnippet || item.content || item.summary || ''));
      const title = clean(item.title);
      // some feeds repeat the headline at the start of the summary
      const body = summary.startsWith(title) ? summary.slice(title.length).replace(/^[^\p{L}\p{N}"'(]+/u, '') : summary;
      const fullText = source.official ? paragraphsOf(item['content:encoded'] || item.content || '') : undefined;
      return {
        title,
        body: fullText,
        link: (item.link || item.guid || '').trim(),
        date: isNaN(date) ? null : date.toISOString(),
        summary: shorten(tidySummary(body), SUMMARY_LENGTH),
        image: findImage(item),
        clockFixed: source.url.includes('jawapos.com') || undefined,
        ...sourceFields(source),
      };
    }).filter((a) => a.title && a.link.startsWith('http') && a.date);
    console.log(`  ok   ${String(items.length).padStart(3)}  ${source.name} (${source.section})`);
    sourceStatus[source.name] = { ok: true, items: items.length };
    return items;
  } catch (err) {
    console.log(`  FAIL      ${source.name} (${source.section}): ${err.cause?.message || err.message}`);
    sourceStatus[source.name] = { ok: false, error: err.cause?.message || err.message };
    return [];
  }
}

// Some feeds (the Jawa Pos Radar papers) write Jakarta time but label it GMT, which puts
// their stories 7 hours in the future. A date more than 30 minutes ahead is moved back 7 hours.
function fixClock(date) {
  if (date - Date.now() > 30 * 60000) date = new Date(date.getTime() - 7 * 3600000);
  return date > new Date() ? new Date() : date;  // scheduled a few minutes ahead: show as "now"
}

// A summary is a real sentence: long, with enough lower-case words (menu text is Title Case).
const isSentence = (t) => t.length > 80
  && t.split(/\s+/).filter((w) => /^[a-z]/.test(w)).length >= t.split(/\s+/).length * 0.25;

// The readable paragraphs of an HTML fragment, joined with blank lines.
function paragraphsOf(html) {
  const parts = [...String(html).matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => clean(m[1])).filter(isSentence);
  return [...new Set(parts)].join('\n\n').slice(0, BODY_LENGTH) || undefined;
}

function sourceFields(source) {
  const fields = { source: source.name, section: source.section, lang: source.lang };
  if (source.official) Object.assign(fields, { official: true, homeArea: source.area, place: source.place });
  if (source.localArea) fields.localArea = source.localArea;  // a local outlet, such as a Malang paper
  return fields;
}

const get = (url) => fetchText(url);

const MONTHS = { januari: 0, februari: 1, maret: 2, april: 3, mei: 4, juni: 5, juli: 6, agustus: 7, september: 8, oktober: 9, november: 10, desember: 11,
  jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, agu: 7, agt: 7, ags: 7, sep: 8, okt: 9, nov: 10, des: 11 };

function metaTag(page, name) {
  const n = name.replace(/[.:]/g, '\\$&');
  // content="..." or content='...': the closing quote must match the opening one (titles contain apostrophes)
  const m = page.match(new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${n}["'][^>]*content=(["'])([\\s\\S]*?)\\1`, 'i'))
    || page.match(new RegExp(`<meta[^>]+content=(["'])([\\s\\S]*?)\\1[^>]*(?:property|name|itemprop)=["']${n}["']`, 'i'));
  return m ? clean(m[2]) : '';
}

// Finds the publication date on an article page: machine-readable tags first, then a written
// Indonesian date such as "20 November 2026". Dates without a time are set to noon in Jakarta.
function findDate(page, opening = '') {
  const machine = metaTag(page, 'article:published_time') || page.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1];
  if (machine && !isNaN(new Date(machine))) return new Date(machine);
  return dateInText(opening) || dateInText(clean(page.replace(/<script[\s\S]*?<\/script>/gi, ' ')));
}

function dateInText(text) {
  const short = text.match(/\(\s*(\d{1,2})\/(\d{1,2})(?:\/(20\d\d))?\s*\)/);
  const m = text.match(/\b(\d{1,2})\s+(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember|Jan|Feb|Mar|Apr|Jun|Jul|Agu|Agt|Ags|Sep|Okt|Nov|Des)\.?\s+(20\d\d)\b/i);
  // Press releases write their date as "(16/11)" right after the place: prefer that.
  let noon = null;
  if (short) {
    const year = Number(short[3]) || new Date().getUTCFullYear();
    noon = new Date(Date.UTC(year, Number(short[2]) - 1, Number(short[1]), 5));
    if (!short[3] && noon - Date.now() > 86400000) noon.setUTCFullYear(year - 1);  // "(28/12)" read in January
  } else if (m) noon = new Date(Date.UTC(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]), 5));
  if (!noon || isNaN(noon)) return null;
  return noon > new Date() ? new Date() : noon;
}

// Reads one article page and returns its headline, summary, photo and date.
async function readArticle(url, source, linkText) {
  const page = await get(url);
  // Many government pages use the site's name as their title; skip those.
  const generic = (t) => !t || t.length < 15 || /^(?:Pemerintah\s+(?:Kota|Kabupaten|Provinsi)|Pemkot|Pemkab|Portal|Website|Beranda|Home)\b/i.test(t) && t.length < 60;
  const description = metaTag(page, 'og:description') || metaTag(page, 'description');
  const title = [
    metaTag(page, 'og:title'),
    clean(page.match(/<title>([\s\S]*?)<\/title>/i)?.[1]).split(/\s+[|–]\s+|\s+-\s+(?=Pemerintah|Pemkab|Pemkot|Portal)/)[0],
    clean(page.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]),
    description.length < 160 && !/[.!?]$/.test(description) ? description : '',
    linkText,
  ].map((t) => (t || '').replace(/\s+[-|–]\s+(?:Pemerintah|Pemkab|Pemkot|Portal|Website|Diskominfo|Kominfo)\b[^|–]*$/i, ''))
    .find((t) => !generic(t)) || '';
  // A summary is a real sentence: long, with mostly lower-case words (menu text is Title Case).
  const sentence = (t) => isSentence(t) && !t.startsWith(title);
  let summary = sentence(description) ? description : '';
  if (!summary) summary = [...page.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => clean(m[1])).find(sentence) || '';
  summary = dropDateline(summary);
  const image = metaTag(page, 'og:image');
  const opening = description + ' ' + ([...page.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => clean(m[1])).find(sentence) || '');
  const date = findDate(page, opening) || new Date();
  return {
    title,
    body: paragraphsOf(page),
    link: url,
    date: date.toISOString(),
    summary: shorten(summary, SUMMARY_LENGTH),
    image: image.startsWith('http') ? image : null,
    ...sourceFields(source),
  };
}

// For official websites without a news feed: finds article links on the news page, then reads
// each article page it has not seen before.
async function fetchHtmlSource(source, known) {
  try {
    const page = await get(source.url);
    const pattern = new RegExp(source.links);
    const texts = new Map();
    for (const m of page.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const href = new URL(decode(m[1]), source.url).href.split('#')[0];
      if (!pattern.test(href) || href.includes('?text=')) continue;
      const text = clean(m[2]);
      if (text.length > (texts.get(href) || '').length) texts.set(href, text);
    }
    const links = [...texts].filter(([, text]) => text.length >= (source.minText || 20)).map(([href]) => href).slice(0, 12);
    const fresh = links.filter((href) => !known.has(href));
    const items = [];
    for (const href of fresh) {  // one at a time, to be gentle with government servers
      try {
        items.push(await readArticle(href, source, texts.get(href).split(' ... ')[0]));
        known.add(href);  // remembered even if the article is not kept (too old, or not about East Java)
      } catch (err) { console.log(`       skip ${href}: ${err.message}`); }
    }
    console.log(`  ok   ${String(links.length).padStart(3)}  ${source.name} (${fresh.length} new)`);
    sourceStatus[source.name] = { ok: true, items: links.length };
    return items.filter((a) => a.title);
  } catch (err) {
    console.log(`  FAIL      ${source.name}: ${err.cause?.message || err.message}`);
    sourceStatus[source.name] = { ok: false, error: err.cause?.message || err.message };
    return [];
  }
}

// Words that, placed before a strict word, show it is a place name: "Kota Batu", "Pemkab Malang".
const PLACE_PREFIX = '(?:Kota|Kabupaten|Kab\\.|Pemkot|Pemkab|Polres|Polresta|Bupati|Wali Kota|Wakil Wali Kota|Wawali|DPRD|Kecamatan|Kejari|Kodim|Dinas\\s+\\S+|warga|di|ke|dari|asal|in|from|to|of)';

function areaMatchers(areas) {
  return Object.entries(areas)
    .filter(([key]) => !key.startsWith('_'))
    .map(([key, area]) => {
      const escape = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const parts = [];
      if (area.words.length) parts.push(`\\b(?:${area.words.map(escape).join('|')})\\b`);
      if (area.strict.length) parts.push(`\\b${PLACE_PREFIX}\\s+(?:${area.strict.map(escape).join('|')})\\b`);
      // For a local outlet of this area, the strict words are place names too ("Malang" in a Malang paper).
      const relaxed = new RegExp(`\\b(?:${[...area.words, ...area.strict].map(escape).join('|')})\\b`);
      // Optional words that keep a story out of this tab (case-insensitive), e.g. accidents at tourist spots.
      const exclude = area.exclude?.length ? new RegExp(`\\b(?:${area.exclude.map(escape).join('|')})\\b`, 'i') : null;
      return { key, regex: new RegExp(parts.join('|')), relaxed, exclude, lang: area.lang };
    });
}

function tagAreas(articles, matchers) {
  for (const a of articles) {
    if (a.section !== 'jatim') continue;
    const text = a.title + ' ' + a.summary;
    a.areas = matchers.filter((m) => (m.regex.test(text) || (a.localArea === m.key && m.relaxed.test(text)))
      && !(m.exclude && m.exclude.test(text)) && (!m.lang || a.lang === m.lang)).map((m) => m.key);
    if (a.official && !a.areas.includes(a.homeArea)) a.areas.push(a.homeArea);
  }
}

// Government sites also repost national releases (from ministries, for example). Keep only
// official releases that mention their own place or another East Java area.
// Local outlets also publish lifestyle and national pieces: keep only their stories about an
// East Java area.
// Advertorials and shopping tips are not news: leave them out.
const PROMOTIONAL = /\b(?:promo|diskon|cashback|bawa pulang|rekomendasi|konsumen|harga terjangkau|giveaway|kode voucher)\b/i;

// The editor's controls (kontrol.json): words that hide a story, and links of stories or AI
// pages to remove.
let control = { artikelAI: true, ringkasanHarian: true, ringkasanSepekan: true, kataTerlarang: [], tautanDihapus: [], sumberDijeda: [] };
let blockedWords = null;
const removedLinks = new Set();
const isRemoved = (a) => removedLinks.has(a.link) || (a.page && removedLinks.has(a.page));
const isBlocked = (a) => isRemoved(a) || (blockedWords && blockedWords.test(a.title))
  || (control.sumberDijeda || []).includes(a.source);  // a paused source's saved stories are hidden too

async function readControl() {
  try {
    control = { ...control, ...JSON.parse(await readFile(path.join(root, 'kontrol.json'), 'utf8')) };
  } catch (err) {
    console.log(`  kontrol.json not read (${err.message}); using the defaults`);
  }
  const words = (control.kataTerlarang || []).map((w) => String(w).trim()).filter(Boolean);
  if (words.length) blockedWords = new RegExp(`(?:${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'i');
  for (const link of control.tautanDihapus || []) {
    // Accept a full story link, or a link to a page on this site (https://jatimsepekan.com/berita/...).
    const value = String(link).trim();
    if (!value) continue;
    removedLinks.add(value);
    removedLinks.add(value.replace(`https://${DOMAIN}/`, '').replace(/^\//, ''));
  }
}

// Topics (Jelajah Jatim) are not places: "wisata" in a Malang paper does not make a story about Malang.
const TOPIC_AREAS = ['jelajah'];

function aboutEastJava(a, matchers) {
  const text = a.title + ' ' + a.summary;
  const places = matchers.filter((m) => !TOPIC_AREAS.includes(m.key));
  if (PROMOTIONAL.test(a.title) || isBlocked(a)) return false;
  if (a.localArea) return places.some((m) => m.regex.test(text) || (a.localArea === m.key && m.relaxed.test(text)));
  if (!a.official) return true;
  return text.toLowerCase().includes(a.place.toLowerCase()) || places.some((m) => m.regex.test(text));
}

const jakartaDay = (iso) => new Date(new Date(iso).getTime() + 7 * 3600000).toISOString().slice(0, 10);

// Busy outlets (the Radar papers publish about 100 articles a day) can have a lower daily limit
// in sources.json ("maxPerDay"), keeping the front page light.
let dailyLimits = {};

function pickArticles(all, keepDays) {
  const oldest = Date.now() - keepDays * 86400000;
  const newestFirst = all
    .filter((a) => new Date(a.date).getTime() >= oldest && new Date(a.date).getTime() <= Date.now() + 3600000)
    .sort((a, b) => b.date.localeCompare(a.date));

  const kept = new Map();
  const counts = {};
  const result = [];
  for (const a of newestFirst) {
    // The same story often appears in several feeds: keep the first copy only, but carry over
    // an article already written for it (the fresh copy from the feed does not have one).
    const key = a.section + '|' + a.title.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const linkKey = a.section + '|' + a.link;
    const earlier = kept.get(key) || kept.get(linkKey);
    if (earlier) {
      if (!earlier.story && a.story) earlier.story = a.story;
      if (!earlier.body && a.body) earlier.body = a.body;
      continue;
    }
    kept.set(key, a); kept.set(linkKey, a);
    const perDay = `${a.section}|${a.source}|${jakartaDay(a.date)}`;
    counts[perDay] = (counts[perDay] || 0) + 1;
    if (counts[perDay] > (dailyLimits[a.source] || MAX_PER_SOURCE_PER_DAY)) continue;
    result.push(a);
  }
  return result;
}

// "jatim.antaranews.com" -> "antaranews.com", "www.detik.com" -> "detik.com",
// "sumenepkab.go.id" stays as it is (Indonesian second-level domains such as .go.id and .co.id).
function siteName(link) {
  const labels = new URL(link).hostname.replace(/^www\./, '').split('.');
  const keep = /^(?:go|co|ac|or|web|my|sch|net)$/.test(labels.at(-2)) ? 3 : 2;
  return labels.slice(-keep).join('.');
}

const STOPWORDS = new Set(('yang dengan untuk dari dalam pada akan oleh atas bagi para ini itu jadi lebih secara '
  + 'kabupaten kota pemkab pemkot pemerintah jawa timur jatim tahun hari warga masyarakat juga telah sudah bisa '
  + 'tidak menjadi saat setelah sebagai kepada antara karena masih adalah').split(' '));
const keywords = (text) => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !STOPWORDS.has(w)));
const sharedCount = (a, b) => [...a].filter((w) => b.has(w)).length;

// Same story: at least half of the headline keywords shared, and the headline plus summary
// overlapping clearly. Headlines alone mix up a match preview with its result.
function sameStory(a, b) {
  if (a.section !== b.section || a.source === b.source) return false;
  if (Math.abs(new Date(a.date) - new Date(b.date)) > 36 * 3600000) return false;
  const ta = keywords(a.title), tb = keywords(b.title);
  const inTitles = sharedCount(ta, tb);
  if (inTitles < 2 || inTitles / Math.min(ta.size, tb.size) < 0.5) return false;
  const fa = keywords(a.title + ' ' + a.summary), fb = keywords(b.title + ' ' + b.summary);
  const inBoth = sharedCount(fa, fb);
  return inBoth / (fa.size + fb.size - inBoth) >= 0.2;
}

// The same story is often reported by two outlets. Attach the second outlet's version to the
// first ("also"), so the page shows one story with two sources. Official releases go first,
// because they get their own article page.
function groupSameStories(articles) {
  const order = [...articles].sort((a, b) => (b.official ? 1 : 0) - (a.official ? 1 : 0) || b.date.localeCompare(a.date));
  const primaries = [];
  const absorbed = new Set();
  for (const a of order) {
    const match = primaries.find((p) => !p.also && sameStory(p, a));
    if (match) {
      match.also = { source: a.source, link: a.link, summary: a.summary, site: siteName(a.link), official: a.official || undefined };
      absorbed.add(a);
    } else primaries.push(a);
  }
  return articles.filter((a) => !absorbed.has(a));
}

const pageSlug = (a) => a.title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70)
  + '-' + createHash('sha1').update(a.link).digest('hex').slice(0, 6);

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Wraps the last three words of a paragraph in a link to the source.
function linkLastWords(paragraph, href) {
  const words = paragraph.split(' ');
  const cut = Math.max(0, words.length - 3);
  const lead = words.slice(0, cut).join(' ');
  const tail = words.slice(cut).join(' ');
  const trailing = tail.match(/[.,;:!?"”)]+$/)?.[0] || '';
  const linked = trailing ? tail.slice(0, -trailing.length) : tail;
  return `${escapeHtml(lead)}${lead ? ' ' : ''}<a href="${escapeHtml(href)}" rel="noopener">${escapeHtml(linked)}</a>${escapeHtml(trailing)}`;
}

const WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
function longDate(iso) {
  const d = new Date(new Date(iso).getTime() + 7 * 3600000);  // Jakarta time
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function renderStoryPage(template, a) {
  // Paragraph 1 links to the official source; paragraph 2 to the second outlet, when there is one.
  const paragraphs = a.story.map((p, i) => {
    if (i === 0) return `<p>${linkLastWords(p, a.link)}</p>`;
    if (i === 1 && a.also) return `<p>${linkLastWords(p, a.also.link)}</p>`;
    return `<p>${escapeHtml(p)}</p>`;
  });
  const sites = [siteName(a.link), a.also?.site].filter(Boolean);
  const fill = {
    TITLE: escapeHtml(a.title),
    DESCRIPTION: escapeHtml(a.story[0].slice(0, 160)),
    URL: `https://${DOMAIN}/${a.page}`,
    IMAGE: a.image ? `<figure class="story__image"><img src="${escapeHtml(a.image)}" alt="" referrerpolicy="no-referrer"></figure>` : '',
    OG_IMAGE: a.image ? `<meta property="og:image" content="${escapeHtml(a.image)}">` : '',
    // The automatic pages that retell an official release are kept out of Google (Google itself declines most of them as
    // thin); readers still reach them from the front page. Wrap-ups are noindex too; columns and own stories stay indexed.
    ROBOTS: '<meta name="robots" content="noindex, follow">',
    RUBRIC: 'Rilis resmi',
    NOTE: `<p class="story__note">Berita ini disusun ulang dengan bantuan AI dari siaran pers resmi ${escapeHtml(a.source)}. Fakta, nama, dan angka berasal dari siaran pers tersebut.</p>`,
    SOURCE: escapeHtml(a.source),
    DATE: escapeHtml(longDate(a.date)),
    DATETIME: escapeHtml(a.date),
    BODY: paragraphs.join('\n      '),
    SOURCES: `<p class="story__sources">Sumber: ${escapeHtml(sites.join(', '))}</p>`,
  };
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => fill[key] ?? '');
}

// ---------- Daily and weekly wrap-ups ----------

const DIGEST_LABEL = { daily: 'Ringkasan harian', weekly: 'Ringkasan sepekan' };
const jakartaNow = () => new Date(Date.now() + 7 * 3600000);  // read with getUTC* methods

// Which wrap-ups are due now: daily from 07:55 WIB, weekly from Friday 16:55 WIB (until Saturday
// night, in case GitHub skipped a run). An external alarm (cron-job.org) starts the job at 07:56 and
// 16:56 so the wrap-up is live at about 08:00 / 17:00; GitHub's own schedule at 08:03 / 17:03 is the
// backup. The key is the Jakarta date, so each is written once.
function dueDigests(digests) {
  const now = jakartaNow();
  const today = now.toISOString().slice(0, 10);
  const due = [];
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (minutes >= 7 * 60 + 55) due.push({ kind: 'daily', key: today });
  const day = now.getUTCDay();
  if ((day === 5 && minutes >= 16 * 60 + 55) || day === 6) {
    const friday = new Date(now.getTime() - (day - 5) * 86400000).toISOString().slice(0, 10);
    due.push({ kind: 'weekly', key: friday });
  }
  return due.filter((d) => !digests.some((x) => x.kind === d.kind && x.key === d.key));
}

// The news Claude chooses from: East Java stories in Indonesian, stories reported by two outlets
// and official releases first.
function digestCandidates(archive, hours, limit) {
  const since = Date.now() - hours * 3600000;
  const recent = archive.filter((a) => a.section === 'jatim' && a.lang === 'id' && new Date(a.date) >= since)
    .map((a) => ({ ...a, summary: tidySummary(a.summary), also: undefined }));
  const grouped = groupSameStories(recent)
    .sort((a, b) => (b.also ? 1 : 0) - (a.also ? 1 : 0) || (b.official ? 1 : 0) - (a.official ? 1 : 0) || b.date.localeCompare(a.date))
    .slice(0, limit);
  return grouped.map((a, i) => {
    const id = i + 1;
    const areas = (a.areas || []).map((k) => AREA_NAMES[k]).join(', ');
    let line = `[${id}] ${longDate(a.date)}${areas ? ` (${areas})` : ''}. ${a.source}: ${a.title}. ${a.summary}`;
    if (a.story) line += ` Isi rilis: ${a.story.slice(0, 3).join(' ')}`;
    if (a.also) line += ` Juga diberitakan ${a.also.source}: ${a.also.summary}`;
    return { id, line, article: a };
  });
}

const AREA_NAMES = { surabaya: 'Surabaya Raya', malang: 'Malang Raya', madura: 'Madura', mataraman: 'Mataraman', tapalkuda: 'Tapal Kuda', jelajah: 'Jelajah Jatim' };

async function writeDigests(archive, digests) {
  const due = dueDigests(digests).filter((d) => (d.kind === 'daily' ? control.ringkasanHarian : control.ringkasanSepekan) !== false);
  if (!due.length) return;
  if (!canRewrite()) {
    console.log(`  Wrap-ups off (no ANTHROPIC_API_KEY): ${due.map((d) => d.kind).join(', ')} not written`);
    return;
  }
  for (const d of due) {
    const candidates = d.kind === 'daily' ? digestCandidates(archive, 24, 60) : digestCandidates(archive, 7 * 24, 100);
    if (candidates.length < 6) { console.log(`  ${DIGEST_LABEL[d.kind]}: not enough news yet`); continue; }
    const written = await writeDigest(d.kind, candidates);
    if (!written) continue;
    const byId = new Map(candidates.map((c) => [c.id, c.article]));
    const used = written.paragraphs.map((p) => byId.get(p.story)).filter(Boolean);
    digests.push({
      kind: d.kind,
      key: d.key,
      date: new Date().toISOString(),
      title: written.title,
      paragraphs: written.paragraphs.map((p) => {
        const a = byId.get(p.story);
        return a ? { text: p.text, link: a.link, site: siteName(a.link) } : { text: p.text };
      }),
      image: used.find((a) => a.image)?.image || null,
      page: `berita/${d.kind === 'daily' ? 'ringkasan-harian' : 'ringkasan-sepekan'}-${d.key}.html`,
    });
    console.log(`  ${DIGEST_LABEL[d.kind]} written: ${written.title} (${new Set(used).size} stories)`);
  }
}

function renderDigestPage(template, d) {
  const sites = [...new Set(d.paragraphs.map((p) => p.site).filter(Boolean))];
  const fill = {
    TITLE: escapeHtml(d.title),
    DESCRIPTION: escapeHtml(d.paragraphs[0].text.slice(0, 160)),
    URL: `https://${DOMAIN}/${d.page}`,
    IMAGE: d.image ? `<figure class="story__image"><img src="${escapeHtml(d.image)}" alt="" referrerpolicy="no-referrer"></figure>` : '',
    OG_IMAGE: d.image ? `<meta property="og:image" content="${escapeHtml(d.image)}">` : '',
    ROBOTS: '<meta name="robots" content="noindex, follow">',
    RUBRIC: DIGEST_LABEL[d.kind],
    NOTE: '<p class="story__note">Ringkasan ini ditulis dengan bantuan AI dari berita yang dikumpulkan Jawa Timur Sepekan. Setiap berita ditautkan ke sumber aslinya.</p>',
    SOURCE: 'Redaksi',
    DATE: escapeHtml(longDate(d.date)),
    DATETIME: escapeHtml(d.date),
    BODY: d.paragraphs.map((p) => `<p>${p.link ? linkLastWords(p.text, p.link) : escapeHtml(p.text)}</p>`).join('\n      '),
    SOURCES: `<p class="story__sources">Sumber: ${escapeHtml(sites.join(', '))}</p>`,
  };
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => fill[key] ?? '');
}

// The archive page: every wrap-up, newest first, grouped by month (Jakarta time).
function renderArchivePage(template, digests) {
  const newestFirst = [...digests].sort((a, b) => b.date.localeCompare(a.date));
  if (!newestFirst.length) {
    return template.replace('{{LIST}}', '<p class="empty">Belum ada ringkasan. Ringkasan harian berikutnya terbit pukul 08.00 WIB.</p>');
  }
  const months = new Map();
  for (const d of newestFirst) {
    const local = new Date(new Date(d.date).getTime() + 7 * 3600000);
    const month = `${MONTH_NAMES[local.getUTCMonth()]} ${local.getUTCFullYear()}`;
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(d);
  }
  const html = [...months].map(([month, items]) => `<section class="archive__month">
      <h2 class="archive__month-name">${escapeHtml(month)}</h2>
      <ul class="archive__list">
${items.map((d) => `        <li class="archive__item${d.kind === 'weekly' ? ' archive__item--weekly' : ''}">
          <p class="meta"><time datetime="${escapeHtml(d.date)}">${escapeHtml(longDate(d.date))}</time><span class="official">${DIGEST_LABEL[d.kind]}</span></p>
          <h3 class="title"><a href="../${escapeHtml(d.page)}">${escapeHtml(d.title)}</a></h3>
          <p class="para">${escapeHtml(shorten(d.paragraphs[0].text, 240))}</p>
        </li>`).join('\n')}
      </ul>
    </section>`).join('\n    ');
  return template.replace('{{LIST}}', () => html);
}

// A "Catatan Sepekan" column page, written by the site's own editor (no AI, no sources line).
function renderColumnPage(template, c, rubric = 'Catatan Sepekan') {
  const fill = {
    TITLE: escapeHtml(c.title),
    DESCRIPTION: escapeHtml(c.summary.slice(0, 160)),
    URL: `https://${DOMAIN}/${c.page}`,
    IMAGE: c.image ? `<figure class="story__image"><img src="${escapeHtml(c.image)}" alt="${escapeHtml(c.title)}" referrerpolicy="no-referrer"></figure>${c.credit ? `<p class="story__credit">${c.creditLink ? `<a href="${escapeHtml(c.creditLink)}" rel="noopener">${escapeHtml(c.credit)}</a>` : escapeHtml(c.credit)}</p>` : ''}` : '',
    OG_IMAGE: c.image ? `<meta property="og:image" content="${escapeHtml(c.image)}">` : '',
    RUBRIC: rubric,
    SOURCE: escapeHtml(c.author),
    DATE: escapeHtml(longDate(c.date)),
    DATETIME: escapeHtml(c.date),
    BODY: c.html,
    SOURCES: '',
    NOTE: '',
  };
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => fill[key] ?? '');
}

function renderColumnsPage(template, columns) {
  if (!columns.length) return template.replace('{{LIST}}', '<p class="empty">Belum ada catatan.</p>');
  const items = columns.map((c) => `        <li class="archive__item">
          <p class="meta"><b>${escapeHtml(c.author)}</b>, <time datetime="${escapeHtml(c.date)}">${escapeHtml(longDate(c.date))}</time></p>
          <h2 class="title"><a href="../${escapeHtml(c.page)}">${escapeHtml(c.title)}</a></h2>
          <p class="para">${escapeHtml(shorten(c.summary, 240))}</p>
        </li>`).join('\n');
  return template.replace('{{LIST}}', () => `<ul class="archive__list">\n${items}\n    </ul>`);
}

// The editor's own writing on the front page, as plain HTML so it is there without JavaScript.
function renderWritings(columns, own) {
  const group = (heading, list) => list.length ? `<div class="writings__group">
          <h3 class="writings__name">${heading}</h3>
          <ul class="writings__list">
${list.map((c) => `            <li><a class="writings__title" href="${escapeHtml(c.page)}">${escapeHtml(c.title)}</a>
              <p class="meta"><time datetime="${escapeHtml(c.date)}">${escapeHtml(longDate(c.date))}</time></p>
              <p class="para">${escapeHtml(shorten(c.summary, 220))}</p></li>`).join('\n')}
          </ul>
        </div>` : '';
  return group('Catatan Sepekan', columns.slice(0, 6)) + group('Jelajah Jatim', own.slice(0, 6));
}

// ---------- The editor's report (/laporan/) ----------

function renderReport({ sources, articles, archive, withPages, digests, columns, updated }) {
  const dayAgo = Date.now() - 86400000;
  const weekAgo = Date.now() - 7 * 86400000;
  const rows = [...new Set(sources.map((s) => s.name))].map((name) => {
    const status = sourceStatus[name] || { ok: false, error: 'not fetched' };
    const mine = articles.filter((a) => a.source === name || a.also?.source === name);
    const today = mine.filter((a) => new Date(a.date) >= dayAgo).length;
    return `<tr class="${status.ok ? '' : 'report__fail'}"><td>${escapeHtml(name)}</td><td>${status.ok ? 'OK' : `GAGAL: ${escapeHtml(status.error)}`}</td><td>${today}</td><td>${mine.length}</td></tr>`;
  });
  const areaRows = ['surabaya', 'malang', 'madura', 'mataraman', 'tapalkuda', 'jelajah'].map((k) => {
    const inArea = articles.filter((a) => a.areas?.includes(k));
    return `<tr><td>${AREA_NAMES[k]}</td><td>${inArea.filter((a) => new Date(a.date) >= dayAgo).length}</td><td>${inArea.length}</td></tr>`;
  });
  const recentPages = withPages.filter((a) => new Date(a.date) >= weekAgo);
  const pageList = (items, label) => items.length
    ? `<ul class="report__list">${items.map((x) => `<li><a href="../${escapeHtml(x.page)}">${escapeHtml(x.title)}</a> <span class="meta">${escapeHtml(label(x))}</span><br><code>https://${DOMAIN}/${escapeHtml(x.page)}</code></li>`).join('')}</ul>`
    : '<p class="meta">Belum ada.</p>';
  const blocked = (control.kataTerlarang || []).length + (control.tautanDihapus || []).length;
  const onOff = (v) => (v === false ? 'MATI' : 'HIDUP');
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Laporan redaksi — Jawa Timur Sepekan</title>
  <link rel="icon" href="../favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="../style.css">
</head>
<body>
  <main class="page report">
    <p class="rubric">Laporan redaksi</p>
    <h1 class="archive__title">Laporan Jawa Timur Sepekan</h1>
    <p class="meta">Diperbarui ${escapeHtml(longDate(updated))}, ${new Date(new Date(updated).getTime() + 7 * 3600000).toISOString().slice(11, 16)} WIB. Halaman ini tidak muncul di Google.</p>

    <h2>Ringkasan</h2>
    <table class="report__table"><tbody>
      <tr><td>Berita di edisi ini (7 hari)</td><td>${articles.length}</td></tr>
      <tr><td>Berita 24 jam terakhir</td><td>${articles.filter((a) => new Date(a.date) >= dayAgo).length}</td></tr>
      <tr><td>Disimpan dalam arsip</td><td>${archive.length}</td></tr>
      <tr><td>Sumber gagal pada pembaruan ini</td><td>${sources.filter((s) => !sourceStatus[s.name]?.ok).length} dari ${sources.length}</td></tr>
      <tr><td>Artikel AI (rilis resmi), 7 hari</td><td>${recentPages.length}</td></tr>
      <tr><td>Ringkasan harian / sepekan tersimpan</td><td>${digests.filter((d) => d.kind === 'daily').length} / ${digests.filter((d) => d.kind === 'weekly').length}</td></tr>
      <tr><td>Catatan Sepekan terbit</td><td>${columns.length}</td></tr>
      <tr><td>Aturan blokir di kontrol.json</td><td>${blocked}</td></tr>
      <tr><td>Artikel AI / ringkasan harian / ringkasan sepekan</td><td>${onOff(control.artikelAI)} / ${onOff(control.ringkasanHarian)} / ${onOff(control.ringkasanSepekan)}</td></tr>
    </tbody></table>

    <h2>Per rubrik</h2>
    <table class="report__table"><thead><tr><th>Rubrik</th><th>24 jam</th><th>7 hari</th></tr></thead><tbody>${areaRows.join('')}</tbody></table>

    <h2>Per sumber</h2>
    <table class="report__table"><thead><tr><th>Sumber</th><th>Pembaruan terakhir</th><th>24 jam</th><th>7 hari</th></tr></thead><tbody>${rows.join('')}</tbody></table>

    <h2>Periksa tulisan AI</h2>
    <p class="meta">Untuk menghapus satu halaman, salin alamatnya (baris abu-abu) ke "tautanDihapus" di kontrol.json.</p>
    <h3>Ringkasan</h3>
    ${pageList([...digests].reverse(), (d) => `${DIGEST_LABEL[d.kind]}, ${longDate(d.date)}`)}
    <h3>Artikel dari rilis resmi (7 hari)</h3>
    ${pageList(recentPages, (a) => `${a.source}, ${longDate(a.date)}`)}
  </main>
</body>
</html>
`;
}

// A short version for the GitHub Actions run page.
function reportSummary(sources, articles) {
  const failed = sources.filter((s) => !sourceStatus[s.name]?.ok);
  return `### Jawa Timur Sepekan\n\n- Berita di edisi ini: **${articles.length}**\n- Sumber gagal: **${failed.length}** dari ${sources.length}${failed.length ? ` (${failed.map((s) => s.name).join(', ')})` : ''}\n- Laporan lengkap: https://${DOMAIN}/laporan/\n`;
}

// Writes articles for official releases that do not have one yet.
async function writeStories(archive) {
  const waiting = archive.filter((a) => a.official && !a.story);
  if (!waiting.length) return;
  if (control.artikelAI === false) { console.log('  AI release articles switched off in kontrol.json'); return; }
  if (!canRewrite()) {
    console.log(`  AI writing off (no ANTHROPIC_API_KEY): ${waiting.length} official releases keep their summary only`);
    return;
  }
  let written = 0;
  for (const a of waiting.slice(0, MAX_STORIES_PER_RUN)) {
    if (!a.body) {  // saved before full texts were kept: read the release page once more
      try { a.body = paragraphsOf(await get(a.link)); } catch { /* try again next run */ }
      if (!a.body) continue;
    }
    const story = await writeStory(a);
    if (story) { a.story = story; written++; }
  }
  console.log(`  AI writing: ${written} new articles (${Math.max(0, waiting.length - MAX_STORIES_PER_RUN)} left for the next run)`);
}

// Reads a saved file from data/. If GitHub's cache was cleared, restores it from the copy
// published with the site (https://jatimsepekan.com/data/...), so no page is lost.
async function readSaved(file, name) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    try {
      const restored = JSON.parse(await fetchText(`https://${DOMAIN}/data/${name}`));
      console.log(`  restored ${name} from the live site`);
      return restored;
    } catch {
      return {};
    }
  }
}

// BMKG's forecast for each city in kota.json (3 days in 3-hour steps). BMKG updates it only a few
// times a day, so the saved copy is used for 3 hours. A city that fails keeps its previous
// forecast; if every city fails the saved file is kept. The build never fails because of this.
const cuacaFile = path.join(root, 'data', 'cuaca.json');
const CUACA_MAX_AGE = 3 * 3600000;
const CUACA_PERIODS = 8;  // 3-hour periods kept per city: 24 hours

async function updateCuaca(cities) {
  let saved = { updated: null, cities: {} };
  try {
    saved = { ...saved, ...(await readSaved(cuacaFile, 'cuaca.json')) };
    if (saved.updated && Date.now() - new Date(saved.updated) < CUACA_MAX_AGE) {
      console.log(`  Cuaca: saved forecast is recent (${saved.updated})`);
      return saved;
    }
    const fresh = {};
    let failed = 0;
    for (const [i, city] of cities.entries()) {
      if (i) await new Promise((resolve) => setTimeout(resolve, 400));  // gentle with BMKG
      try {
        const body = JSON.parse(await fetchText(`https://api.bmkg.go.id/publik/prakiraan-cuaca?adm4=${encodeURIComponent(city.adm4)}`));
        const periods = body.data[0].cuaca.flat()
          .filter((p) => new Date(p.datetime).getTime() >= Date.now() - 3 * 3600000)  // not periods that have ended
          .slice(0, CUACA_PERIODS)
          .map((p) => ({ time: p.local_datetime, t: p.t, hu: p.hu, desc: p.weather_desc, desc_en: p.weather_desc_en, ws: p.ws, wd: p.wd }));
        if (periods.length === 0) throw new Error('no forecast periods');
        fresh[city.id] = periods;
      } catch (err) {
        failed++;
        const kept = saved.cities[city.id];
        console.log(`  Cuaca ${city.name}: ${err.cause?.message || err.message}${kept ? ' (kept the previous forecast)' : ''}`);
        if (kept) fresh[city.id] = kept;
      }
    }
    if (failed === cities.length) {
      console.log('  Cuaca: no city could be read from BMKG; keeping the saved file');
      return saved;
    }
    const result = { updated: new Date().toISOString(), cities: fresh };
    await mkdir(path.dirname(cuacaFile), { recursive: true });
    await writeFile(cuacaFile, JSON.stringify(result) + '\n');
    console.log(`  Cuaca: ${Object.keys(fresh).length} of ${cities.length} cities (BMKG)`);
    return result;
  } catch (err) {
    console.log(`  Cuaca not updated: ${err.message}`);
    return saved;
  }
}

async function readArchive() {
  try {
    const saved = JSON.parse(await readFile(archiveFile, 'utf8'));
    return { articles: saved.articles || [], seen: saved.seen || [] };
  } catch {
    return { articles: [], seen: [] };
  }
}

async function main() {
  await readControl();
  const paused = new Set(control.sumberDijeda || []);
  const sources = JSON.parse(await readFile(path.join(root, 'sources.json'), 'utf8')).filter((s) => !paused.has(s.name));
  if (paused.size) console.log(`  paused in kontrol.json: ${[...paused].join(', ')}`);
  dailyLimits = Object.fromEntries(sources.filter((s) => s.maxPerDay).map((s) => [s.name, s.maxPerDay]));
  console.log(`Collecting news from ${sources.length} sources…`);
  const saved = await readArchive();
  const previous = saved.articles;
  // One-time repair: Radar stories saved before fixClock existed are 7 hours late.
  for (const a of previous) {
    if (a.link.includes('jawapos.com') && !a.clockFixed) a.date = new Date(new Date(a.date) - 7 * 3600000).toISOString();
    if (a.link.includes('jawapos.com')) a.clockFixed = true;
    if (new Date(a.date) > new Date()) a.date = new Date().toISOString();
  }
  // Links of official pages already read, so government servers are not asked twice.
  const known = new Set([...saved.seen, ...previous.map((a) => a.link)]);
  const fresh = (await Promise.all(sources.map((s) => (s.type === 'html' ? fetchHtmlSource(s, known) : fetchSource(s))))).flat();

  // Fresh copies first, so updated titles and images win over older saved copies.
  // Drop saved articles from sections that no longer exist in sources.json.
  const sections = new Set(sources.map((s) => s.section));
  const areas = JSON.parse(await readFile(path.join(root, 'areas.json'), 'utf8'));
  const matchers = areaMatchers(areas);
  const candidates = [...fresh, ...previous.filter((a) => sections.has(a.section))].filter((a) => aboutEastJava(a, matchers));
  const archive = pickArticles(candidates, KEEP_DAYS);
  tagAreas(archive, matchers);
  await writeStories(archive);
  let digests = (await readSaved(digestsFile, 'digests.json')).digests || [];
  // One-time repair: this wrap-up named a victim, so it is written again under the new naming rule.
  digests = digests.filter((d) => !(d.page === 'berita/ringkasan-harian-2026-12-30.html' && d.date < '2026-12-30T11:59:49.000Z'));
  await writeDigests(archive, digests);
  digests = digests.filter((d) => !removedLinks.has(d.page));  // removed in kontrol.json
  // Wrap-up pages stay online (Google may have listed them); the front page shows only this week's.
  digests = digests.filter((d) => Date.now() - new Date(d.date) < 5 * 365 * 86400000);
  for (const a of archive) {
    if (a.story) delete a.body;  // the full release text is only needed until the article is written
    a.page = a.story ? `berita/${pageSlug(a)}.html` : undefined;
  }
  if (archive.length === 0) throw new Error('No articles were collected. Check the network and sources.json.');
  await mkdir(path.dirname(archiveFile), { recursive: true });
  const seen = [...known].slice(-3000);
  await writeFile(archiveFile, JSON.stringify({ updated: new Date().toISOString(), articles: archive, seen }) + '\n');
  await writeFile(digestsFile, JSON.stringify({ digests }) + '\n');

  const editionStart = Date.now() - EDITION_DAYS * 86400000;
  const edition = archive.filter((a) => new Date(a.date).getTime() >= editionStart)
    .map((a) => ({ ...a, summary: tidySummary(a.summary), also: undefined, body: undefined, homeArea: undefined, place: undefined, site: siteName(a.link) }));
  const articles = groupSameStories(edition);

  const kota = JSON.parse(await readFile(path.join(root, 'kota.json'), 'utf8')).cities;
  const cuaca = await updateCuaca(kota);

  const data = {
    updated: new Date().toISOString(),
    // The cities of the Jadwal Salat and Cuaca panels (kota.json, without the BMKG code).
    kota: kota.map(({ id, name, area, lat, lon }) => ({ id, name, area, lat, lon })),
    sources: [...new Set(sources.filter((s) => !s.official).map((s) => s.name))],
    official: [...new Set(sources.filter((s) => s.official).map((s) => s.name))],
    // Only what the page shows: the full article text lives on its own page, and build-only
    // fields stay out.
    articles: articles.map(({ story, body, clockFixed, localArea, homeArea, place, ...rest }) => rest),
    // Wrap-ups of this edition, for the front page (newest first).
    // Wrap-ups of this edition, plus the latest daily and weekly one whatever their age (the
    // front-page boxes should never go empty if a run was skipped).
    digests: digests.filter((d) => new Date(d.date).getTime() >= editionStart || [...digests].reverse().find((x) => x.kind === d.kind) === d).reverse()
      .map((d) => ({ kind: d.kind, title: d.title, date: d.date, page: d.page, image: d.image, summary: shorten(d.paragraphs[0].text, 260) })),
  };

  await rm(dist, { recursive: true, force: true });
  await mkdir(path.join(dist, 'fonts'), { recursive: true });

  const fonts = [
    ['@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff2', 'serif-400.woff2'],
    ['@fontsource/source-serif-4/files/source-serif-4-latin-400-italic.woff2', 'serif-400-italic.woff2'],
    ['@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff2', 'serif-600.woff2'],
    ['@fontsource/source-serif-4/files/source-serif-4-latin-700-normal.woff2', 'serif-700.woff2'],
    ['@fontsource/schibsted-grotesk/files/schibsted-grotesk-latin-400-normal.woff2', 'sans-400.woff2'],
    ['@fontsource/schibsted-grotesk/files/schibsted-grotesk-latin-600-normal.woff2', 'sans-600.woff2'],
  ];
  for (const [from, to] of fonts) await copyFile(path.join(root, 'node_modules', from), path.join(dist, 'fonts', to));
  for (const file of ['style.css', 'app.js', 'favicon.svg']) await copyFile(path.join(root, 'src', file), path.join(dist, file));
  // Prayer times for the Jadwal Salat panel are calculated in the browser (adhan, MIT licence).
  await copyFile(path.join(root, 'node_modules', 'adhan', 'lib', 'bundles', 'adhan.umd.min.js'), path.join(dist, 'adhan.umd.min.js'));
  await cp(path.join(root, 'foto'), path.join(dist, 'foto'), { recursive: true }).catch(() => {});  // the editor's own photos and credited official ones
  await writeFile(path.join(dist, 'CNAME'), DOMAIN + '\n'); // tells GitHub Pages which domain to answer

  // Browsers keep style.css and app.js for a while. A version number that changes with their
  // content (style.css?v=1a2b3c) makes every visitor load the new files right after an update.
  const versions = {};
  for (const file of ['style.css', 'app.js']) {
    versions[file] = createHash('sha1').update(await readFile(path.join(root, 'src', file))).digest('hex').slice(0, 8);
  }
  // Google AdSense: its code goes into every public page (ads show only once AdSense approves the
  // site and they are switched on there). "iklan": false in kontrol.json removes it.
  const adsCode = control.iklan === false ? ''
    : `  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}" crossorigin="anonymous"></script>\n`;
  // Google Analytics (visitor counts, "Realtime" report). "analitik": false in kontrol.json removes it.
  const analyticsCode = control.analitik === false ? ''
    : `  <script async src="https://www.googletagmanager.com/gtag/js?id=${ANALYTICS_ID}"></script>\n`
      + `  <script>window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', '${ANALYTICS_ID}');</script>\n`;
  const withVersions = (html, prefix) => html
    .replace(`href="${prefix}style.css"`, `href="${prefix}style.css?v=${versions['style.css']}"`)
    .replace(`src="${prefix}app.js"`, `src="${prefix}app.js?v=${versions['app.js']}"`)
    .replace('</head>', () => (html.includes('noindex') ? '' : analyticsCode + adsCode) + '</head>');

  // One page per AI-written official release.
  const storyTemplate = withVersions(await readFile(path.join(root, 'src', 'article.html'), 'utf8'), '../');
  // Article pages are kept after their story leaves the weekly archive, so links (and Google's
  // index) keep working. The newest copy of a page wins (it may have gained a second outlet).
  const storedPages = (await readSaved(pagesFile, 'pages.json')).pages || [];
  const pageFields = ({ title, story, link, also, source, date, image, page }) => ({ title, story, link, also, source, date, image, page });
  const byPage = new Map(storedPages.map((a) => [a.page, a]));
  for (const a of articles.filter((x) => x.story)) byPage.set(a.page, pageFields(a));
  const withPages = [...byPage.values()].filter((a) => !isRemoved(a)).sort((a, b) => b.date.localeCompare(a.date));
  await writeFile(pagesFile, JSON.stringify({ pages: withPages }) + '\n');
  if (withPages.length) await mkdir(path.join(dist, 'berita'), { recursive: true });
  for (const a of withPages) await writeFile(path.join(dist, a.page), renderStoryPage(storyTemplate, a));
  if (digests.length) await mkdir(path.join(dist, 'berita'), { recursive: true });
  for (const d of digests) await writeFile(path.join(dist, d.page), renderDigestPage(storyTemplate, d));

  // Catatan Sepekan: the editor's own columns, from catatan/*.md.
  const columns = await readColumns(path.join(root, 'catatan'));
  if (columns.length) await mkdir(path.join(dist, 'catatan'), { recursive: true });
  for (const c of columns) await writeFile(path.join(dist, c.page), renderColumnPage(storyTemplate, c));
  await mkdir(path.join(dist, 'catatan'), { recursive: true });
  await writeFile(path.join(dist, 'catatan', 'index.html'),
    renderColumnsPage(withVersions(await readFile(path.join(root, 'src', 'columns.html'), 'utf8'), '../'), columns));
  if (columns.length) console.log(`  Catatan Sepekan: ${columns.length} published`);
  // When each column first appeared (kept in data/, with a copy on the site), so the front page can
  // make a new Catatan Sepekan the top story for its first 2 hours.
  const seenFile = path.join(root, 'data', 'columns-seen.json');
  const columnsSeen = await readSaved(seenFile, 'columns-seen.json');
  const nowIso = new Date().toISOString();
  for (const c of columns) columnsSeen[c.page] ||= nowIso;
  await writeFile(seenFile, JSON.stringify(columnsSeen) + '\n');
  data.columns = columns.slice(0, 1).map(({ html, ...c }) => ({ ...c, summary: shorten(c.summary, 320), firstSeen: columnsSeen[c.page] }));
  // Jelajah Jatim: the editor's own tourism stories, from jelajah/*.md, shown on top of that tab.
  const own = await readColumns(path.join(root, 'jelajah'), 'jelajah');
  if (own.length) await mkdir(path.join(dist, 'jelajah'), { recursive: true });
  for (const c of own) await writeFile(path.join(dist, c.page), renderColumnPage(storyTemplate, c, 'Jelajah Jatim'));
  if (own.length) console.log(`  Jelajah Jatim: ${own.length} own stories`);
  data.own = own.slice(0, 6).map(({ html, ...c }) => ({ ...c, summary: shorten(c.summary, 240) }));

  // The site's own pages (Tentang Kami, Kontak, Kebijakan Privasi, Pedoman), from halaman/*.md.
  const sitePages = await readPages(path.join(root, 'halaman'));
  const pageTemplate = withVersions(await readFile(path.join(root, 'src', 'page.html'), 'utf8'), '../');
  for (const pg of sitePages) {
    const fill = { TITLE: escapeHtml(pg.title), DESCRIPTION: escapeHtml(pg.description), URL: `https://${DOMAIN}/${pg.address}/`, BODY: pg.html };
    await mkdir(path.join(dist, pg.address), { recursive: true });
    await writeFile(path.join(dist, pg.address, 'index.html'), pageTemplate.replace(/\{\{(\w+)\}\}/g, (_, key) => fill[key] ?? ''));
  }

  const archiveTemplate = withVersions(await readFile(path.join(root, 'src', 'archive.html'), 'utf8'), '../');
  await mkdir(path.join(dist, 'arsip'), { recursive: true });
  await writeFile(path.join(dist, 'arsip', 'index.html'), renderArchivePage(archiveTemplate, digests));

  // For search engines: robots.txt points to sitemap.xml, which lists the front page and every
  // article and wrap-up page with the date it was last changed.
  const urls = [
    { loc: `https://${DOMAIN}/`, lastmod: data.updated },
    { loc: `https://${DOMAIN}/arsip/`, lastmod: digests.at(-1)?.date || data.updated },
    { loc: `https://${DOMAIN}/catatan/`, lastmod: columns[0]?.date || data.updated },
    ...sitePages.map((pg) => ({ loc: `https://${DOMAIN}/${pg.address}/`, lastmod: data.updated })),
    ...columns.map((c) => ({ loc: `https://${DOMAIN}/${c.page}`, lastmod: c.date })),
    ...own.map((c) => ({ loc: `https://${DOMAIN}/${c.page}`, lastmod: c.date })),
  ];
  await writeFile(path.join(dist, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + urls.map((u) => `  <url><loc>${escapeHtml(u.loc)}</loc><lastmod>${u.lastmod.slice(0, 10)}</lastmod></url>`).join('\n')
    + '\n</urlset>\n');
  await writeFile(path.join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /data/\nDisallow: /laporan/\n\nSitemap: https://${DOMAIN}/sitemap.xml\n`);

  // The editor's report (/laporan/): what came in, what failed, and every AI-written page to review.
  const report = renderReport({ sources, articles, archive, withPages, digests, columns, updated: data.updated });
  await mkdir(path.join(dist, 'laporan'), { recursive: true });
  await writeFile(path.join(dist, 'laporan', 'index.html'), withVersions(report, '../'));
  if (process.env.GITHUB_STEP_SUMMARY) await writeFile(process.env.GITHUB_STEP_SUMMARY, reportSummary(sources, articles), { flag: 'a' });

  // ads.txt tells advertisers that Google may sell ads on this site.
  if (control.iklan !== false) {
    await writeFile(path.join(dist, 'ads.txt'), `google.com, ${ADSENSE_CLIENT.replace('ca-', '')}, DIRECT, f08c47fec0942fa0\n`);
  }

  // Backup copies of the saved pages and wrap-ups (see readSaved).
  await mkdir(path.join(dist, 'data'), { recursive: true });
  await copyFile(pagesFile, path.join(dist, 'data', 'pages.json'));
  await copyFile(digestsFile, path.join(dist, 'data', 'digests.json'));
  await copyFile(seenFile, path.join(dist, 'data', 'columns-seen.json'));
  // The weather for the Cuaca panel: a small file the page loads once, and its backup copy.
  await writeFile(path.join(dist, 'cuaca.json'), JSON.stringify(cuaca) + '\n');
  await writeFile(path.join(dist, 'data', 'cuaca.json'), JSON.stringify(cuaca) + '\n');

  // Speed: the front page carries only the newest stories (enough for the top of every tab and
  // today's list). The whole week is in edisi.json, which the page loads when the reader scrolls
  // down, switches tab or opens a day.
  const allArticles = data.articles;
  const newestFirst = [...allArticles].sort((a, b) => b.date.localeCompare(a.date));
  const first = new Set(newestFirst.slice(0, 120));
  for (const key of ['surabaya', 'malang', 'madura', 'mataraman', 'tapalkuda', 'jelajah']) {
    newestFirst.filter((a) => a.areas?.includes(key)).slice(0, 12).forEach((a) => first.add(a));
  }
  newestFirst.filter((a) => a.section === 'dunia').slice(0, 12).forEach((a) => first.add(a));
  newestFirst.filter((a) => a.lang === 'en').slice(0, 12).forEach((a) => first.add(a));
  const fullJson = JSON.stringify({ articles: allArticles });
  const fullName = `edisi.json?v=${createHash('sha1').update(fullJson).digest('hex').slice(0, 8)}`;
  await writeFile(path.join(dist, 'edisi.json'), fullJson);
  data.articles = newestFirst.filter((a) => first.has(a));
  data.partial = { file: fullName, total: allArticles.length };

  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const template = await readFile(path.join(root, 'src', 'index.html'), 'utf8');
  await writeFile(path.join(dist, 'index.html'), withVersions(template, '')
    .replace('__OWN_WRITINGS__', () => renderWritings(columns, own))
    .replace('__NEWS_DATA__', () => json));

  const count = (s) => articles.filter((a) => a.section === s).length;
  const inArea = (k) => articles.filter((a) => a.areas?.includes(k)).length;
  console.log(`Done: ${articles.length} articles this edition; archive holds ${archive.length} → dist/index.html`);
  console.log(`  Official releases ${articles.filter((a) => a.official).length}, with their own article page ${withPages.length}`);
  console.log(`  Stories reported by two outlets ${articles.filter((a) => a.also).length}`);
  console.log(`  Jawa Timur ${count('jatim')} (Surabaya Raya ${inArea('surabaya')}, Malang Raya ${inArea('malang')}, Madura ${inArea('madura')}, Mataraman ${inArea('mataraman')}, Tapal Kuda ${inArea('tapalkuda')}, Jelajah Jatim ${inArea('jelajah')}), Dunia ${count('dunia')}`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
