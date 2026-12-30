# Jawa Timur Sepekan

A weekly digest of news from East Java, Indonesia and the world: https://jatimsepekan.com

The site collects headlines and short summaries from public news feeds (RSS)
and links every headline to the original article. Each edition covers the last 7 days.

## How it works

- `sources.json` lists the news sources. Add or remove a line to change sources.
  `section` is `jatim` or `dunia`; `lang` is `id` or `en`.
  - News feeds (RSS) need only `name` and `url`.
  - Official local government sites without a feed use `"type": "html"`: `url` is
    their news page and `links` is a pattern that matches their article links. The
    build reads each new article page once for its headline, summary, photo and date.
  - `"official": true` marks a local government source: its stories get the
    *Rilis resmi* label, always appear in its `area` tab, and are dropped when they do
    not mention `place` or another East Java area (government sites also repost
    national releases).
- Every story shows its summary with the **last three words linked to the source**, then
  "Sumber: site.com". When two outlets report the same story, both summaries appear,
  each linking to its own outlet.
- Official releases can get **their own article page** (`dist/berita/…`), written from the
  release by Claude (`scripts/rewrite.mjs`). This needs an Anthropic API key in the
  `ANTHROPIC_API_KEY` environment variable (a repository secret on GitHub). Without it,
  official releases simply show their summary. At most 15 articles are written per run.
- **Wrap-ups** (`scripts/digest.mjs`): every day from 08:00 WIB a daily wrap-up (5-6
  paragraphs) and every Friday from 17:00 WIB a weekly wrap-up (7-8 paragraphs), written by
  Claude from 3-4 interesting stories, each story paragraph linked to its source. The newest
  wrap-up leads Sorotan Utama for 2 hours, and up to 12 hours (daily) or 24 hours (weekly)
  until a story reported by two outlets arrives. Saved in `data/digests.json`.
- **Catatan Sepekan:** the editor's own column, published twice a week (Monday opens the week, Friday sums it up). One Markdown file per column in `catatan/`
  (see `catatan/README.md` and the template `catatan/_contoh.md`). Shown on its own page, in
  the list at `/catatan/`, and the latest one on Sorotan Utama. A future `tanggal` keeps a
  column hidden until that day.
- **Archive:** `/arsip/` lists every daily and weekly wrap-up, newest first, grouped by
  month (template `src/archive.html`). Linked from the front page, footer and article pages.
- **Search engines:** every build writes `sitemap.xml` (front page, every article and wrap-up
  page) and `robots.txt`. Article and wrap-up pages are kept permanently in
  `data/pages.json` and `data/digests.json`; a copy is published under `/data/` and is used
  to restore them if GitHub's cache is ever cleared.
- `areas.json` lists the place names for each area tab (Surabaya Raya, Malang Raya,
  Madura, Mataraman, Tapal Kuda). The **Jelajah Jatim** tab (travel and places to visit)
  is a topic, not a place: its words (wisata, pantai, Bromo, and so on) only pick the
  stories for that tab. Topic stories do not count as East Java news for the highlights
  or the East Java filter.
- **Jadwal Salat and Cuaca panels:** the side columns on wide screens (1500 px and more),
  and cards under Sorotan pekan ini on narrower screens. One city, chosen in either panel,
  is remembered in the browser (`js-kota`). The city list is `kota.json` (38 cities,
  each with its BMKG village code `adm4` for the weather and its coordinates for prayer
  times). Prayer times are calculated in the browser with the `adhan` library (MIT), using
  the Kemenag method: Fajr 20°, Isha 18°, Asr Shafi, +2 minutes on each time, Imsak 10
  minutes before Subuh, Jakarta time.
- **Weather (BMKG):** `scripts/build.mjs` reads the 3-day forecast of each city from
  `https://api.bmkg.go.id/publik/prakiraan-cuaca` (one request per city, 400 ms apart) and
  keeps the next 8 periods (24 hours) in `data/cuaca.json`, published as `cuaca.json`. The
  forecast is refreshed when the saved copy is older than 3 hours, because BMKG updates it
  only a few times a day. A city that fails keeps its previous forecast, and a failure never
  stops the build. The panel shows "Sumber: BMKG" as BMKG requires.
- Local outlets have `"localArea"` in `sources.json`: only their stories about an East Java
  area are kept. Busy outlets can have `"maxPerDay"` (the Radar papers: 12 a day).
- `scripts/build.mjs` downloads the feeds, adds new articles to the weekly archive
  (`data/archive.json`) and builds the website into `dist/`.
- `src/` holds the page design: `index.html`, `style.css`, `app.js`.
- `.github/workflows/publish.yml` runs the build every hour on GitHub and
  publishes the result on GitHub Pages.

## Build it yourself

```bash
npm install
npm run build
npm run preview
```

Then open http://localhost:8080.

Behind a proxy that Node does not pick up automatically, run the build as
`NODE_USE_ENV_PROXY=1 npm run build`.

## Kontrol (editor's controls)

**Report:** https://jatimsepekan.com/laporan/ (updated every hour, hidden from Google):
stories per area and per source, which sources failed, and every AI-written page to review.

**Controls:** edit `kontrol.json` on GitHub (pencil icon, then Commit changes). It applies at
the next hourly update.

| Setting | What it does | Example |
|---|---|---|
| `artikelAI` | AI articles from official releases on/off | `false` |
| `ringkasanHarian` | daily wrap-up on/off | `false` |
| `ringkasanSepekan` | weekly wrap-up on/off | `false` |
| `iklan` | Google AdSense code and ads.txt on/off (removes all ads) | `false` |
| `analitik` | Google Analytics (visitor statistics) on/off | `false` |
| `kataTerlarang` | hide every story whose headline contains one of these words | `["judi online", "Honda"]` |
| `tautanDihapus` | remove specific stories or pages: paste the story's link, or an AI page address from the report | `["https://jatimsepekan.com/berita/....html"]` |
| `sumberDijeda` | pause sources (names as in the footer); their stories are hidden too | `["Malang Voice"]` |

Keep the quotes, commas and square brackets exactly as in the examples.

## Site pages (Tentang Kami, Kontak, Kebijakan Privasi, Pedoman)

Each page is a Markdown file in `halaman/` with a header: `judul` (title), `alamat` (web
address: `tentang` becomes `/tentang/`) and `deskripsi` (a one-line description for Google).
Edit them on GitHub like a column; they are linked in the footer of every page.

## Wrap-up timing (cron-job.org)

GitHub often starts scheduled runs late or skips them at busy times. So two external alarms on
cron-job.org (account of the site owner, time zone Asia/Jakarta) start the workflow on time:

| Alarm | Schedule | Result |
|---|---|---|
| Jatim Sepekan 07:56 | every day 07:56 | daily wrap-up live around 08:00 WIB |
| Jatim Sepekan Jumat 16:56 | Fridays 16:56 (`56 16 * * 5`) | weekly wrap-up live around 17:00 WIB |

Each sends `POST https://api.github.com/repos/dityarysix/aggwebplan/actions/workflows/publish.yml/dispatches`
with body `{"ref":"main"}` and the headers `Authorization: Bearer <token>`,
`Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`,
`Content-Type: application/json`. The token is a fine-grained GitHub token limited to this
repository with only "Actions: Read and write". A successful call returns 204.

Wrap-ups may be written from 07:55 / Friday 16:55 WIB. GitHub's own schedule (08:03 / 17:03 WIB)
remains as a backup. If the alarms stop working, check the job history on cron-job.org (401 means
the token was deleted or expired: create a new one and update the Authorization header).

### Jelajah Jatim (tourism only)

The tab collects tourism news: stories in Indonesian with words such as *wisata, wisatawan,
pariwisata, destinasi, turis, liburan, pendaki* (see `jelajah` in `areas.json`). Place names alone
do not count, and stories with accident, crime or disaster words (`exclude`) stay out of this tab.
To hide a single story, add its link to `tautanDihapus` in `kontrol.json`.

### Front-page row: Catatan Sepekan, Ringkasan Sepekan, Ringkasan Harian

Three equal columns on Sorotan Utama (stacked on tablets and phones): the editor's latest column,
the latest weekly wrap-up and the latest daily wrap-up, each with a link to the archive. The
latest weekly and daily wrap-up always stay in the page data, even if older than a week, so a
skipped run never leaves a box empty.

## Halaman rilis otomatis tidak diindeks Google

Halaman `/berita/...` yang menceritakan ulang rilis resmi (ditulis AI) diberi `<meta name="robots" content="noindex, follow">` dan tidak dimasukkan ke `sitemap.xml`.
Google sendiri menolak mengindeks sebagian besar halaman itu karena isinya mirip rilis aslinya. Pembaca tetap bisa membukanya dari halaman depan.
Halaman yang tetap diindeks: ringkasan harian dan sepekan, Catatan Sepekan, tulisan Jelajah Jatim, dan halaman situs (Tentang, Kontak, Pedoman, Kebijakan Privasi).
Untuk mengembalikan, hapus baris `ROBOTS` di `renderStoryPage` (`scripts/build.mjs`) dan tambahkan lagi `withPages` ke daftar `urls` sitemap.

## AdSense: tulisan redaksi di halaman depan (Des 2026)

- Halaman depan memuat daftar "Tulisan Redaksi" (Catatan dan Jelajah) sebagai HTML biasa, tampil tanpa JavaScript (`renderWritings` di `scripts/build.mjs`).
- Ringkasan harian/pekanan (tulisan AI) diberi `noindex` dan tidak masuk `sitemap.xml`. Membatalkan: hapus baris `ROBOTS` di `renderDigestPage` dan tambahkan lagi `digests` ke daftar `urls`.
