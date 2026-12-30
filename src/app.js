// Shows this week's edition: picks a section (tab) and a language, then draws the page.
(function () {
  'use strict';

  var data = JSON.parse(document.getElementById('news-data').textContent);
  // Tabs: 'utama' shows all East Java news, the area tabs show East Java news tagged with that
  // area (see areas.json), 'dunia' shows world news.
  var SECTIONS = ['utama', 'jelajah', 'surabaya', 'malang', 'madura', 'mataraman', 'tapalkuda', 'dunia'];
  var TOPIC = 'jelajah';  // a topic tab (Jelajah Jatim), not a place: never counts as an area for highlights
  var TZ = 'Asia/Jakarta';
  var EDITION_DAYS = 7;
  var HIGHLIGHTS = 3;
  var PER_DAY = 6;

  var TEXT = {
    id: {
      skip: 'Langsung ke berita',
      utama: 'Sorotan Utama', dunia: 'Dunia', all: 'Semua',
      leadLabel: 'Laporan utama', highlightsLabel: 'Sorotan pekan ini', weekLabel: 'Sepanjang pekan',
      edition: 'Edisi',
      about: 'Jawa Timur Sepekan mengumpulkan judul dan ringkasan berita dari media tepercaya. Klik judul untuk membaca artikel lengkap di situs aslinya.',
      sources: 'Sumber',
      sourceLine: 'Sumber',
      readAt: function (site) { return 'Berita selengkapnya dapat dibaca di ' + site; },
      official: 'Rilis resmi',
      daily: 'Ringkasan harian', weekly: 'Ringkasan sepekan', column: 'Catatan Sepekan', archive: 'Arsip ringkasan',
      officialSources: 'Rilis resmi pemerintah daerah',
      updated: 'Diperbarui',
      today: 'Hari ini', yesterday: 'Kemarin',
      more: function (n) { return 'Lihat semua ' + n + ' berita'; },
      less: 'Tampilkan lebih sedikit',
      emptyLang: 'Belum ada berita berbahasa Inggris untuk rubrik ini pekan ini.',
      emptyAny: 'Belum ada berita di rubrik ini pekan ini.',
      showAll: 'Tampilkan semua bahasa',
      locale: 'id-ID',
    },
    en: {
      skip: 'Skip to the news',
      utama: 'Top Stories', dunia: 'World', all: 'All',
      leadLabel: 'Top story', highlightsLabel: 'This week’s highlights', weekLabel: 'Through the week',
      edition: 'Edition',
      about: 'Jawa Timur Sepekan collects headlines and summaries from trusted news outlets. Click a headline to read the full article on the original site.',
      sources: 'Sources',
      sourceLine: 'Source',
      readAt: function (site) { return 'Read the full story at ' + site; },
      official: 'Official release',
      daily: 'Daily wrap-up', weekly: 'Weekly wrap-up', column: 'Weekly column', archive: 'Wrap-up archive',
      officialSources: 'Official releases from local governments',
      updated: 'Updated',
      today: 'Today', yesterday: 'Yesterday',
      more: function (n) { return 'See all ' + n + ' stories'; },
      less: 'Show fewer',
      emptyLang: 'There is no English news for this area this week. English news from East Java’s own outlets is rare; Top Stories and World have more.',
      emptyAny: 'There is no news in this area this week.',
      showAll: 'Show all languages',
      locale: 'en-GB',
    },
  };

  var state = {
    section: sectionFromHash(),
    lang: localStorage.getItem('js-lang') || 'all',
    open: {}, // days the reader expanded
  };
  if (['all', 'id', 'en'].indexOf(state.lang) < 0) state.lang = 'all';

  function sectionFromHash() {
    var s = location.hash.slice(1);
    return SECTIONS.indexOf(s) >= 0 ? s : 'utama';
  }

  function t() { return TEXT[state.lang === 'en' ? 'en' : 'id']; }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function fmt(date, options) {
    options.timeZone = TZ;
    return new Intl.DateTimeFormat(t().locale, options).format(date);
  }

  function dayKey(date) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  }

  function editionLabel() {
    var end = new Date();
    var start = new Date(end - (EDITION_DAYS - 1) * 86400000);
    var sameMonth = fmt(start, { month: 'long' }) === fmt(end, { month: 'long' });
    var from = fmt(start, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'long' });
    return t().edition + ' ' + from + '–' + fmt(end, { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function relative(date) {
    var minutes = Math.round((date - new Date()) / 60000);
    var rtf = new Intl.RelativeTimeFormat(t().locale, { numeric: 'auto' });
    if (Math.abs(minutes) < 60) return rtf.format(minutes, 'minute');
    var hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 24) return rtf.format(hours, 'hour');
    return rtf.format(Math.round(hours / 24), 'day');
  }

  function when(article) {
    var date = new Date(article.date);
    var key = dayKey(date);
    if (key === dayKey(new Date())) return relative(date);
    return fmt(date, { weekday: 'long', hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function title(article, tag) {
    var h = el(tag, 'title');
    var a = el('a', null, article.title);
    if (article.page) {
      a.href = article.page;  // AI-written article page on this site
    } else {
      a.href = article.link;
      a.target = '_blank';
      a.rel = 'noopener';
    }
    h.appendChild(a);
    return h;
  }

  // A paragraph whose last three words link to the source article.
  function paragraph(text, link, site) {
    var p = el('p', 'para');
    var words = (text || t().readAt(site)).split(' ');
    var cut = Math.max(0, words.length - 3);
    var tail = words.slice(cut).join(' ');
    var trailing = (tail.match(/[.,;:!?"”)]+$/) || [''])[0];
    if (cut) p.appendChild(document.createTextNode(words.slice(0, cut).join(' ') + ' '));
    var a = el('a', null, trailing ? tail.slice(0, -trailing.length) : tail);
    a.href = link;
    a.target = '_blank';
    a.rel = 'noopener';
    p.appendChild(a);
    if (trailing) p.appendChild(document.createTextNode(trailing));
    return p;
  }

  // The story text: one paragraph per outlet (at most two), then "Sumber: ..." after the last one.
  function storyText(article) {
    var box = document.createDocumentFragment();
    if (article.digest) {  // a wrap-up: its links to every story are on its own page
      box.appendChild(el('p', 'para', article.summary));
      return box;
    }
    box.appendChild(paragraph(article.summary, article.link, article.site));
    var sites = [article.site];
    if (article.also) {
      box.appendChild(paragraph(article.also.summary, article.also.link, article.also.site));
      if (sites.indexOf(article.also.site) < 0) sites.push(article.also.site);
    }
    box.appendChild(el('p', 'sources', t().sourceLine + ': ' + sites.join(', ')));
    return box;
  }

  function meta(article, withTime) {
    var p = el('p', 'meta');
    p.appendChild(el('b', null, article.source));
    if (withTime) p.appendChild(document.createTextNode(', ' + when(article)));
    if (article.official) p.appendChild(el('span', 'official', t().official));
    if (article.digest) p.appendChild(el('span', 'official', t()[article.digest]));
    return p;
  }

  function frame(article, onFail) {
    var box = el('div', 'frame');
    var img = el('img');
    img.src = article.image;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', function () { box.remove(); if (onFail) onFail(); });
    box.appendChild(img);
    return box;
  }

  function renderLead(article) {
    var section = document.getElementById('lead');
    var story = document.getElementById('lead-story');
    story.replaceChildren();
    story.className = 'lead__story';
    section.hidden = !article;
    if (!article) return;
    if (article.image) story.appendChild(frame(article, function () { story.classList.add('lead__story--noimage'); }));
    else story.classList.add('lead__story--noimage');
    var text = el('div');
    text.appendChild(title(article, 'h3'));
    text.appendChild(storyText(article));
    text.appendChild(meta(article, true));
    story.appendChild(text);
  }

  // The latest "Catatan Sepekan" column, on Sorotan Utama only (in Indonesian).
  function renderColumn() {
    var section = document.getElementById('column');
    var card = document.getElementById('column-card');
    var c = (data.columns || [])[0];
    section.hidden = !c || state.section !== 'utama' || state.lang === 'en';
    card.replaceChildren();
    if (section.hidden) return;
    var h = el('h3', 'title');
    var a = el('a', null, c.title);
    a.href = c.page;
    h.appendChild(a);
    card.appendChild(h);
    var meta = el('p', 'meta');
    meta.appendChild(el('b', null, c.author));
    meta.appendChild(document.createTextNode(', ' + fmt(new Date(c.date), { weekday: 'long', day: 'numeric', month: 'long' })));
    card.appendChild(meta);
    card.appendChild(el('p', 'para', c.summary));
    var more = el('a', 'more', 'Baca catatan');
    more.href = c.page;
    card.appendChild(more);
    var all = el('a', 'column__all', 'Semua catatan');
    all.href = 'catatan/';
    card.appendChild(all);
  }

  // The static list of the editor's writing (already in the page) shows on Sorotan Utama only.
  function renderWritings() {
    document.getElementById('writings').hidden = state.section !== 'utama' || state.lang === 'en';
  }

  // The editor's own tourism stories, on top of the Jelajah Jatim tab only (in Indonesian).
  function renderOwn() {
    var section = document.getElementById('own');
    var list = document.getElementById('own-list');
    var items = data.own || [];
    section.hidden = !items.length || state.section !== TOPIC || state.lang === 'en';
    list.replaceChildren();
    if (section.hidden) return;
    items.forEach(function (c) {
      var card = el('article', 'own__card' + (c.image ? ' own__card--photo' : ''));
      var body = el('div', 'own__body');
      var h = el('h3', 'title');
      var a = el('a', null, c.title);
      a.href = c.page;
      h.appendChild(a);
      body.appendChild(h);
      var meta = el('p', 'meta');
      meta.appendChild(el('b', null, c.author));
      meta.appendChild(document.createTextNode(', ' + fmt(new Date(c.date), { weekday: 'long', day: 'numeric', month: 'long' })));
      body.appendChild(meta);
      body.appendChild(el('p', 'para', c.summary));
      var more = el('a', 'more', 'Baca selengkapnya');
      more.href = c.page;
      body.appendChild(more);
      card.appendChild(body);
      if (c.image) {
        var thumb = el('a', 'own__thumb');
        thumb.href = c.page;
        thumb.tabIndex = -1;
        thumb.setAttribute('aria-hidden', 'true');
        var img = document.createElement('img');
        img.src = c.image;
        img.alt = '';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        thumb.appendChild(img);
        card.appendChild(thumb);
      }
      list.appendChild(card);
    });
  }

  // "Ringkasan Harian" box next to the column: the latest daily wrap-up, the latest weekly one,
  // and the archive (Sorotan Utama only, in Indonesian).
  function renderDigestBox(kind, sectionId, cardId) {
    var section = document.getElementById(sectionId);
    var card = document.getElementById(cardId);
    var d = DIGESTS.filter(function (x) { return x.digest === kind; })[0];
    section.hidden = !d || state.section !== 'utama' || state.lang === 'en';
    card.replaceChildren();
    if (section.hidden) return;
    card.appendChild(el('p', 'meta', fmt(new Date(d.date), { weekday: 'long', day: 'numeric', month: 'long' })));
    var h = el('h3', 'title');
    var a = el('a', null, d.title);
    a.href = d.page;
    h.appendChild(a);
    card.appendChild(h);
    card.appendChild(el('p', 'para', d.summary.length > 200 ? d.summary.slice(0, d.summary.lastIndexOf(' ', 200)) + '…' : d.summary));
    var more = el('a', 'more', 'Baca ringkasan');
    more.href = d.page;
    card.appendChild(more);
    var all = el('a', 'column__all', 'Semua ringkasan');
    all.href = 'arsip/';
    card.appendChild(all);
  }

  // "Ringkasan Sepekan" and "Ringkasan Harian" boxes next to the column (Sorotan Utama only, in
  // Indonesian): the latest weekly and the latest daily wrap-up, each with the archive link.
  function renderDigestBoxes() {
    renderDigestBox('weekly', 'weekly', 'weekly-card');
    renderDigestBox('daily', 'daily', 'daily-card');
  }

  function renderHighlights(articles) {
    var section = document.getElementById('highlights');
    var grid = document.getElementById('highlights-grid');
    grid.replaceChildren();
    section.hidden = articles.length === 0;
    articles.forEach(function (article) {
      var item = el('article', 'highlight');
      if (article.image) item.appendChild(frame(article));
      item.appendChild(title(article, 'h3'));
      item.appendChild(meta(article, true));
      item.appendChild(storyText(article));
      grid.appendChild(item);
    });
  }

  function renderDays(articles) {
    var container = document.getElementById('days');
    container.replaceChildren();
    var groups = [];
    var byKey = {};
    articles.forEach(function (article) {
      var key = dayKey(new Date(article.date));
      if (!byKey[key]) { byKey[key] = []; groups.push({ key: key, date: new Date(article.date), items: byKey[key] }); }
      byKey[key].push(article);
    });

    var todayKey = dayKey(new Date());
    var yesterdayKey = dayKey(new Date(Date.now() - 86400000));
    groups.forEach(function (group) {
      var day = el('section', 'day');
      var heading = el('h3', 'day__name');
      var name = group.key === todayKey ? t().today : group.key === yesterdayKey ? t().yesterday : fmt(group.date, { weekday: 'long' });
      heading.appendChild(document.createTextNode(name));
      heading.appendChild(el('span', 'day__date', fmt(group.date, { day: 'numeric', month: 'long' })));
      day.appendChild(heading);

      var body = el('div');
      var list = el('ul', 'day__list');
      var isOpen = !!state.open[group.key];
      group.items.slice(0, isOpen ? group.items.length : PER_DAY).forEach(function (article) {
        var li = el('li');
        li.appendChild(title(article, 'h4'));
        li.appendChild(meta(article, false));
        li.appendChild(storyText(article));
        list.appendChild(li);
      });
      body.appendChild(list);
      if (group.items.length > PER_DAY) {
        var button = el('button', 'more', isOpen ? t().less : t().more(group.items.length));
        button.type = 'button';
        button.setAttribute('aria-expanded', String(isOpen));
        button.addEventListener('click', function () {
          state.open[group.key] = !isOpen;
          loadFull();
          render();
          var again = document.querySelector('[data-day="' + group.key + '"] .more');
          if (again) again.focus();
        });
        body.appendChild(button);
      }
      day.dataset.day = group.key;
      day.appendChild(body);
      container.appendChild(day);
    });
  }

  function renderEmpty() {
    var container = document.getElementById('days');
    var box = el('div');
    box.appendChild(el('p', 'empty', state.lang === 'all' ? t().emptyAny : t().emptyLang));
    if (state.lang !== 'all') {
      var button = el('button', 'more', t().showAll);
      button.type = 'button';
      button.addEventListener('click', function () { setLang('all'); });
      box.appendChild(button);
    }
    container.appendChild(box);
  }

  // Top story and highlights: recent stories with a photo, each from a different outlet.
  // On Sorotan Utama the highlights also come from different geographic areas (not the topic
  // tab Jelajah Jatim), and if possible from an area other than the top story's, so the top of
  // the page covers all of East Java.
  function pickFeatured(articles, lead) {
    var recent = articles.filter(function (a) { return Date.now() - new Date(a.date) < 2 * 86400000 && a.image; });
    lead = lead || recent[0] || articles[0];
    if (!lead) return [];
    var picked = [lead];
    var usedSources = {};
    usedSources[lead.source] = true;
    var leadAreas = lead.areas || [];
    var highlightAreas = [];
    var overlaps = function (a, areas) { return (a.areas || []).some(function (k) { return k !== TOPIC && areas.indexOf(k) >= 0; }); };
    var take = function (accept) {
      recent.forEach(function (a) {
        if (picked.length > HIGHLIGHTS || picked.indexOf(a) >= 0 || usedSources[a.source] || !accept(a)) return;
        picked.push(a);
        usedSources[a.source] = true;
        highlightAreas = highlightAreas.concat(a.areas || []);
      });
    };
    if (state.section === 'utama') {
      var tagged = function (a) { return (a.areas || []).some(function (k) { return k !== TOPIC; }); };
      // 1: a new area, different from the top story's too; 2: a new area among the highlights.
      take(function (a) { return tagged(a) && !overlaps(a, highlightAreas.concat(leadAreas)); });
      take(function (a) { return tagged(a) && !overlaps(a, highlightAreas); });
    }
    take(function () { return true; });  // fill any gap rather than leave it empty
    return picked;
  }

  // The daily and weekly wrap-ups, shaped like articles.
  var DIGESTS = (data.digests || []).map(function (d) {
    return {
      digest: d.kind, title: d.title, date: d.date, page: d.page, link: d.page, image: d.image,
      summary: d.summary, source: 'Redaksi', section: 'jatim', lang: 'id', areas: [],
    };
  });

  // A new Catatan Sepekan is the top story of Sorotan Utama for its first 2 hours on the site
  // (firstSeen is set by the build), shaped like a wrap-up. Older than 3 days it never leads.
  function leadColumn() {
    var c = (data.columns || [])[0];
    if (!c || !c.firstSeen || state.section !== 'utama' || state.lang === 'en') return null;
    var seenAge = Date.now() - new Date(c.firstSeen);
    if (seenAge < 0 || seenAge > 2 * 3600000 || Date.now() - new Date(c.date) > 3 * 86400000) return null;
    return {
      digest: 'column', title: c.title, date: c.firstSeen, page: c.page, link: c.page, image: c.image,
      summary: c.summary, source: c.author, section: 'jatim', lang: 'id', areas: [],
    };
  }

  // The newest wrap-up leads Sorotan Utama for 2 hours. After that it stays on top (up to 12 hours
  // for the daily, 24 for the weekly) until a big story arrives: one reported by two outlets.
  function leadDigest(articles) {
    var d = DIGESTS[0];
    if (!d) return null;
    var age = Date.now() - new Date(d.date);
    if (age < 2 * 3600000) return d;
    if (age > (d.digest === 'weekly' ? 24 : 12) * 3600000) return null;
    var bigNews = articles.some(function (a) { return a.also && a.date > d.date; });
    return bigNews ? null : d;
  }

  // ---------- Jadwal Salat and Cuaca panels ----------
  // Both panels follow one city, chosen in either panel and remembered in this browser.
  // Prayer times are calculated here (adhan); the weather comes from cuaca.json (BMKG, built hourly).
  var KOTA = data.kota || [];
  var AREA_GROUPS = [['surabaya', 'Surabaya Raya'], ['malang', 'Malang Raya'], ['madura', 'Madura'],
    ['mataraman', 'Mataraman'], ['tapalkuda', 'Tapal Kuda']];
  var PRAYERS = [['imsak', 'Imsak'], ['fajr', 'Subuh'], ['sunrise', 'Terbit'], ['dhuhr', 'Dzuhur'],
    ['asr', 'Ashar'], ['maghrib', 'Maghrib'], ['isha', 'Isya']];
  var NEXT_PRAYERS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];  // the highlighted "next" prayer
  var CUACA_MAX_GAP = 6 * 3600000;  // a forecast period further away than this is too old to show
  var kotaId = (function () {
    var saved = null;
    try { saved = localStorage.getItem('js-kota'); } catch (err) { /* private mode: use the default */ }
    return KOTA.some(function (k) { return k.id === saved; }) ? saved : 'surabaya';
  })();
  var cuacaData;  // undefined while loading, null if it failed, else {updated, cities}
  var mounts = [];  // every panel on the page: {kind, body, select}

  function kotaById(id) {
    return KOTA.filter(function (k) { return k.id === id; })[0];
  }

  function setKota(id) {
    kotaId = id;
    try { localStorage.setItem('js-kota', id); } catch (err) { /* not remembered */ }
    renderPanels();
  }

  // The city picker: the cities in the order of kota.json, grouped by area.
  function kotaPicker() {
    var label = el('label', 'side__pick', 'Pilih kota');
    var select = el('select', 'side__select');
    AREA_GROUPS.forEach(function (group) {
      var optgroup = document.createElement('optgroup');
      optgroup.label = group[1];
      KOTA.filter(function (k) { return k.area === group[0]; }).forEach(function (k) {
        var option = document.createElement('option');
        option.value = k.id;
        option.textContent = k.name;
        optgroup.appendChild(option);
      });
      select.appendChild(optgroup);
    });
    select.addEventListener('change', function () { setKota(select.value); });
    label.appendChild(select);
    return { label: label, select: select };
  }

  // One panel. The same panel can sit in the side column (wide screens) or among the cards
  // under Sorotan pekan ini (narrower screens); CSS shows the right place.
  function mountPanel(host, kind) {
    var panel = el('section', 'sidepanel');
    panel.appendChild(el('h2', 'rubric', kind === 'jadwal' ? 'Jadwal Salat' : 'Cuaca'));
    var picker = kotaPicker();
    var body = el('div', 'sidepanel__body');
    panel.appendChild(picker.label);
    panel.appendChild(body);
    host.appendChild(panel);
    mounts.push({ kind: kind, body: body, select: picker.select });
  }

  // Prayer times for one day, Kemenag's method: Fajr 20 degrees, Isha 18 degrees, Asr Shafi,
  // +2 minutes on each time (ihtiyat; -2 for Terbit, which ends Subuh), Imsak 10 minutes before Subuh. Times are for the calendar
  // day in Jakarta; adhan reads the day from the Date's local fields, so it is built that way.
  function prayerTimes(kota, now) {
    var parts = dayKey(now).split('-');
    var day = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12);
    var params = adhan.CalculationMethod.Other();
    params.fajrAngle = 20;
    params.ishaAngle = 18;
    params.madhab = adhan.Madhab.Shafi;
    params.adjustments = { fajr: 2, sunrise: -2, dhuhr: 2, asr: 2, maghrib: 2, isha: 2 };  // Terbit ends Subuh time: 2 minutes earlier
    var times = new adhan.PrayerTimes(new adhan.Coordinates(kota.lat, kota.lon), day, params);
    return {
      imsak: new Date(times.fajr.getTime() - 10 * 60000),
      fajr: times.fajr, sunrise: times.sunrise, dhuhr: times.dhuhr,
      asr: times.asr, maghrib: times.maghrib, isha: times.isha,
    };
  }

  function hhmm(date) {
    return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false })
      .format(date).replace(':', '.');
  }

  function jadwalContent() {
    var box = el('div');
    var kota = kotaById(kotaId);
    if (!kota || typeof adhan === 'undefined') {
      box.appendChild(el('p', 'meta', 'Jadwal salat belum tersedia.'));
      return box;
    }
    var now = new Date();
    var times = prayerTimes(kota, now);
    var next = NEXT_PRAYERS.filter(function (key) { return times[key] > now; })[0] || 'fajr';
    box.appendChild(el('p', 'sidepanel__date', fmt(now, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })));
    var list = el('ul', 'prayers');
    PRAYERS.forEach(function (p) {
      var item = el('li', p[0] === next ? 'prayers__item is-next' : 'prayers__item');
      item.appendChild(el('span', null, p[1]));
      item.appendChild(el('span', 'prayers__time', hhmm(times[p[0]])));
      list.appendChild(item);
    });
    box.appendChild(list);
    box.appendChild(el('p', 'meta sidepanel__note', 'Perkiraan menurut metode Kemenag. Rujuk jadwal resmi masjid setempat.'));
    return box;
  }

  function cuacaContent() {
    var box = el('div');
    var periods = cuacaData && cuacaData.cities && cuacaData.cities[kotaId];
    var at = function (p) { return new Date(p.time.replace(' ', 'T') + '+07:00').getTime(); };  // BMKG gives Jakarta time
    var now = Date.now();
    var current = -1;
    (periods || []).forEach(function (p, i) {
      if (current < 0 || Math.abs(at(p) - now) < Math.abs(at(periods[current]) - now)) current = i;
    });
    if (cuacaData === undefined) {
      box.appendChild(el('p', 'meta', 'Memuat data cuaca…'));
    } else if (current < 0 || Math.abs(at(periods[current]) - now) > CUACA_MAX_GAP) {
      box.appendChild(el('p', 'meta', 'Data cuaca belum tersedia.'));
    } else {
      var p = periods[current];
      var head = el('div', 'weather__now');
      head.appendChild(el('span', 'weather__temp', Math.round(p.t) + '°'));
      var side = el('div');
      side.appendChild(el('p', 'weather__desc', p.desc));
      side.appendChild(el('p', 'meta', 'Pukul ' + p.time.slice(11, 16).replace(':', '.') + ' · Kelembapan ' + p.hu + '%'));
      head.appendChild(side);
      box.appendChild(head);
      var next = periods.slice(current + 1, current + 5);
      if (next.length) {
        var list = el('ul', 'weather__next');
        next.forEach(function (n) {
          var item = el('li');
          item.appendChild(el('span', null, n.time.slice(11, 16).replace(':', '.')));
          item.appendChild(el('span', 'weather__t', Math.round(n.t) + '°'));
          item.appendChild(el('span', null, n.desc));
          list.appendChild(item);
        });
        box.appendChild(list);
      }
    }
    var source = el('p', 'meta sidepanel__note', 'Sumber: ');
    var link = el('a', null, 'BMKG');
    link.href = 'https://www.bmkg.go.id';
    link.target = '_blank';
    link.rel = 'noopener';
    source.appendChild(link);
    box.appendChild(source);
    return box;
  }

  function renderPanels() {
    mounts.forEach(function (m) {
      m.body.replaceChildren(m.kind === 'jadwal' ? jadwalContent() : cuacaContent());
      m.select.value = kotaId;
    });
  }

  function loadCuaca() {
    fetch('cuaca.json').then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (json) {
      cuacaData = json;
      renderPanels();
    }).catch(function () {
      cuacaData = null;
      renderPanels();
    });
  }

  function render() {
    var text = t();
    document.documentElement.lang = state.lang === 'en' ? 'en' : 'id';
    document.querySelectorAll('[data-t]').forEach(function (node) {
      var value = text[node.getAttribute('data-t')];
      if (typeof value === 'string') node.textContent = value;
    });
    document.querySelectorAll('#tabs a').forEach(function (tab) {
      tab.setAttribute('aria-selected', String(tab.dataset.section === state.section));
    });
    document.querySelectorAll('#lang button').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.lang === state.lang));
    });
    document.getElementById('edition').textContent = editionLabel();
    document.getElementById('updated').textContent = text.updated + ' ' + relative(new Date(data.updated));
    document.getElementById('sources').textContent = data.sources.join(', ');
    document.getElementById('official-sources').textContent = (data.official || []).join(', ');

    var articles = data.articles.filter(function (a) {
      if (state.lang !== 'all' && a.lang !== state.lang) return false;
      if (state.section === 'dunia') return a.section === 'dunia';
      if (a.section !== 'jatim') return false;
      return state.section === 'utama' || (a.areas || []).indexOf(state.section) >= 0;
    });
    var listed = articles;
    var lead = null;
    // On Sorotan Utama, the wrap-ups join the news, and the newest one can take the top spot.
    if (state.section === 'utama' && state.lang !== 'en' && DIGESTS.length) {
      lead = leadColumn() || leadDigest(articles);
      listed = articles.concat(DIGESTS.filter(function (d) { return Date.now() - new Date(d.date) < 7 * 86400000; })).sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    }
    var featured = stableFeatured(pickFeatured(articles, lead), articles);
    renderLead(featured[0]);
    renderHighlights(featured.slice(1));
    renderColumn();
    renderOwn();
    renderWritings();
    renderDigestBoxes();
    renderPanels();
    renderDays(listed.filter(function (a) { return featured.indexOf(a) < 0; }));
    if (!articles.length) renderEmpty();
  }

  // The top story and highlights stay put when the rest of the week arrives (no jumping page).
  var featuredCache = {};
  function stableFeatured(fresh, articles) {
    var key = state.section + '|' + state.lang + '|' + (fresh[0] && fresh[0].digest ? 'd' : 'a');
    var cached = featuredCache[key];
    if (cached) {
      var pool = articles.concat(DIGESTS, leadColumn() || []);
      var again = cached.map(function (link) { return pool.find(function (a) { return a.link === link; }); });
      if (again.every(Boolean)) return again;
    }
    featuredCache[key] = fresh.map(function (a) { return a.link; });
    return fresh;
  }

  // Speed: the page arrives with the newest stories only. The whole week (edisi.json) is loaded
  // when the reader needs it: scrolling down to "Sepanjang pekan", switching tab or language,
  // or opening a day.
  var fullLoaded = !data.partial;
  var fullLoading = false;
  function loadFull() {
    if (fullLoaded || fullLoading) return;
    fullLoading = true;
    fetch(data.partial.file).then(function (r) { return r.json(); }).then(function (full) {
      data.articles = full.articles;
      fullLoaded = true;
      render();
    }).catch(function () { fullLoading = false; });  // try again on the next trigger
  }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries, observer) {
      if (entries.some(function (e) { return e.isIntersecting; })) { loadFull(); observer.disconnect(); }
    }, { rootMargin: '200px 0px' }).observe(document.querySelector('.week'));
  } else {
    loadFull();
  }

  function setLang(lang) {
    state.lang = lang;
    localStorage.setItem('js-lang', lang);
    loadFull();
    render();
  }

  document.getElementById('lang').addEventListener('click', function (event) {
    var button = event.target.closest('button[data-lang]');
    if (button) setLang(button.dataset.lang);
  });

  window.addEventListener('hashchange', function () {
    state.section = sectionFromHash();
    state.open = {};
    loadFull();
    render();
    window.scrollTo({ top: 0 });
  });

  if (KOTA.length) {
    mountPanel(document.getElementById('side-jadwal'), 'jadwal');
    mountPanel(document.getElementById('side-cuaca'), 'cuaca');
    mountPanel(document.getElementById('side-cards'), 'jadwal');
    mountPanel(document.getElementById('side-cards'), 'cuaca');
    loadCuaca();
  }

  render();
  if (state.section !== 'utama' || state.lang !== 'all') loadFull();  // opened on an area tab
  setInterval(render, 60000); // keeps "5 minutes ago" labels fresh
})();
