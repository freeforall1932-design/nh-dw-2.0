<div align="center">

# 📚 NHentai Downloader

**Batch-download full-size doujinshi archives — straight from your browser.**

`ZIP` · `CBZ` · `PDF` · `Raw pages` · persistent queue · download memory

![Version](https://img.shields.io/badge/version-3.15.0-blue)
![Firefox](https://img.shields.io/badge/Firefox-1.8.0-orange)
![Manifest](https://img.shields.io/badge/Manifest-V3-brightgreen)
![Browser](https://img.shields.io/badge/Chromium-109%2B-yellow)
![License](https://img.shields.io/badge/license-MIT-green)

*Unpacked install — no Web Store, no external servers, everything happens locally in your browser.*

</div>

---

## 🌐 Sites

| Site | Status | Notes |
| :--- | :---: | :--- |
| **nhentai.net** | ✅ Shipped | Full support: single titles, listings, search / tag / artist pages, queue, history. |
| `cin.*` viewer links | ✅ Shipped | The paste box accepts any mirror or domain of the viewer site (`cin.lat`, `cin.mom`, `cin.monster`, `cin.wiki`, `cin.wtf`, `cin.red`, …) — URL shapes (`/v/<id>`, `?id=…`) are matched rather than fixed hosts, so newly rotating TLDs work automatically. |
| **hentaiera.to** (`.com`, `.site`) | ✅ Shipped | Full support: gallery & reader pages, `application/ld+json` ImageGallery parsing, numeric media addressing, `/galleries/<media>/<n>.<ext>` image fetches. |
| **imhentai.xxx** (`.org`, `.net`) | ✅ Shipped | Full support: gallery HTML parsing, unpadded `/033/<token>/<n>.<ext>` CDN image mirror downloads. |
| **hentaienvy.com** | ✅ Shipped | Full support: Tailwind BEM parsing, `#readerPagesJson` reader metadata, shared `/033/<token>/` content store. |
| **hentaifox.com** | ✅ Shipped | Full support: gallery page metadata, `g_th` type code mapping, `/004/` and `/005/` numeric media directories. |
| **hitomi.la** | ✅ Shipped | Full support: `galleries/<id>.js` galleryinfo metadata, dynamic hash path & subdomain math (`gg.js`), direct CDN image fetching (`gold-usergeneratedcontent.net`), default format `raw` to prevent tab RAM exhaustion. |
| **tailspace.com** | 🧪 Built in, not live-checked | Panel **Download** on any comic page (`/c/<name>`), a **Series** column that finds every linked part and downloads the ticked ones (one file per part), paste box, bookmarks, history. Reads the site's own React Router page data (`.data`, turbo-stream); images from `pics.tailspace.com` with the site's own Referer on the extension's requests only. No listing mode and no on-page buttons. Errors are shown in the panel in words. See [docs/plans/TAILSPACE_PLAN.md](docs/plans/TAILSPACE_PLAN.md). |

The multi-site plan — decision record, cooldown analysis, per-site facts — lives in [`docs/plans/MULTISITE_V4_PLAN.md`](docs/plans/MULTISITE_V4_PLAN.md).

## ✨ Features

- 🗂️ **Four output formats** — `ZIP`, `CBZ`, `PDF`, or raw numbered pages (`001.jpg`…) in a titled folder under one master folder.
- 🖱️ **Works in the page — on all six sites** — every gallery card gets its own **Download** button, **Select** box and bookmark icon, and the floating bar batches your selection (*Select all* included). No popup round-trips needed.
- 🎯 **Bookmark search & re-download marks** — the Queue manager (Library → Queue) has a **search box** (title / id / tag, all words must match) plus **state**, **date added** and **site** filters that stack; the list renders a **200-row window with Show more**, so huge queues stay smooth. Rows the **download history** records carry a **green ✓** (tooltip: the saved file name) and an "N already downloaded" counter, so a re-download is obvious **before** you run the batch — and only a real file earns the mark. The panel stays the compact **now** view: what is downloading or failed right now, with per-row Cancel / retry.

- 🧲 **Live harvest on listings** — one **Harvest** click in the floating bar collects every card the page has already rendered and keeps collecting as the site appends more (each card once), with an optional remembered **Scroll for me** that stops at the page's end, a **Stop harvest** that always wins, and a collected list that survives a reload without duplicating.

- ⚡ **Smart Download** — the panel preview and every gallery page carry a **Save offline** control that downloads straight away with your list-mode format, template and folder; hold **Alt** (or use the panel form) to review name/format first. On gallery pages it sits beside our blue **Bookmark**, visually and verbally distinct from the site's own Download button.
- 🚀 **Large-gallery safe** — archives are handed to Chrome through an MV3 *offscreen document*, and a constant-memory **streaming ZIP writer** streams pages straight to disk (OPFS), so even 1 GB-class galleries never pile up in RAM.
- ⭐ **Bookmark queue across 6 sites** — click the bookmark icon on any card, or the blue **Bookmark** button on a gallery page (next to the site's own Favorite/Download buttons, all six supported sites), and the title waits in the **Queue** tab with its cover and page count. Survives closing the browser and restarting the PC. Collapses to a taskbar-style dock.
- ⏹️ **Per-row cancel (Item 45)** — stop one in-flight gallery from its Queue row; the rest of the batch carries on, and the cancelled title can be retried straight away.
- 🔀 **Per-site job dispatching (Item 48)** — mixed queues containing titles from different websites automatically split into discrete jobs per site. Each job fetches from its own site's CDN with clean bare-ID naming (`001.jpg`, `Title [123456].zip`) and composite keys (`site:id`) in history and retry queues.
- ↕️ **Drag-and-drop queue reordering (Item 44)** — grab handles in the Library's Queue manager let you manually reorder the bookmark queue to set your exact download order (drop on a row to move the dragged title there).
- 💾 **Export / Import backups (Item 52)** — Library → Settings → Backups exports the queue, the download history, the watches, the visited log and the dead marks into a single clean JSON backup (`nh-downloader-transfer`). Import merges with union policy (local wins, never deletes); older builds simply ignore the library section.
- 📋 **Paste anything** — bare IDs, `site:id` composite keys, Tailspace comic links and `tailspace:<name>` keys, `nhentai.net/g/…` links, any `cin.*` mirror link (e.g. `cin.lat`, `cin.red`), mirror network links (`hentaiera`, `imhentai`, `hentaienvy`, `hentaifox`, `hitomi`), `?id=…` bulk strings, ranges like `366220-366224`, mixed freely. Bookmark them or download straight away.
- 🧠 **Remembers what you downloaded** — re-running the same search skips finished galleries, shows a ✓ badge with the saved file name, and offers per-gallery *Download anyway*. *Verify-then-redownload*: a deleted file is fetched again; a cancelled or partial download is never recorded.
- 🪟 **Dockable side panel** — the toolbar button opens a resizable side panel (popup still available in Settings).
- 📚 **Library tab (new)** — a full-tab dashboard opened with the panel's **Library ↗** button: a Mihon-style rail with **Browse / Translate / Bookmarks / History / Queue / Settings**. Browse filters an **offline index** by tag chips (instant AND-filtering, grid ⇄ list, sort, 200-row window) with zero site requests, then **sends the selection to the queue in 500-item batches** — size preview before, added/duplicates split after, mixed sources split per site by the existing dispatcher. History records every gallery page you open (visited log in extension IndexedDB, ✓ download marks, confirmed clear). **Watches** — saved tag combinations with a one-click refresh that walks each tag's newest listings on the documented API, stops at what the index already knows, merges only new titles and marks them NEW in Browse until seen. A choosable **data root** (Settings → Data root) keeps indexes and the thumbnail cache in a real folder on any drive — it survives extension-folder changes that wipe browser-internal storage — and backups (Item 52) now carry watches and the visited log too. Covers come from a **choosable thumbnail source**: cached-first (default — instant covers from an LRU-capped local cache in a data folder or OPFS fallback that keep working offline, live fallback) or live-only; the cache rides the existing CDN-host grant and without it covers still load live. A title whose download got the site's own gone-answer (all pages 404 and the mirror chain exhausted) is flagged **dead on source** in Browse with a one-click **mirror search** — bookkeeping only, nothing is ever deleted. A **↔ site** chip links the same title across imported indexes (offline, matched by exact normalized title). Finished ZIP/CBZ/PDF archives can optionally be written straight into the **data root** (Settings toggle; the browser download path always stays as fallback). The panel itself is slimmed to the **now** surface — progress, per-row cancel/retry and a small paste box — with an "Open the full queue" hand-over. Watch **auto-refresh** is opt-in (hourly nudge; the walk always runs in a real tab and never via a bare alarm). Indexes can be updated by **delta files** that merge instead of replace ([docs/plans/INDEXER_PLAN.md](docs/plans/INDEXER_PLAN.md)).
- 🗃️ **Offline index (new)** — import a library index file (`.jsonl` or gzipped) in Library → Settings and Browse runs on it; the index lives in the primary writable data folder or OPFS fallback, never the small chrome.storage. Build one with the polite `tools/indexer/` walker over nhentai's **documented API v2** — resumable, keyless or keyed, throttle- and challenge-aware, never a bypass — or map hitomi's per-gallery metadata with `hitomi-crawl.js`, and update an existing index with `delta.js` merge files ([tools/indexer/README.md](tools/indexer/README.md)).
- 🌐 **Manual translation + Librarian (Chromium)** — Library → Translate lets you search the separate Librarian slot, select exact series keys, or explicitly upload local images/PDFs to the Translator slot. Jobs show progress and per-file results (`.txt`, `.json`, optional rendered outputs); downloads use the Translator token only. Library → Settings keeps separate URL/token slots (usually 5005 for Librarian, 5002 for Translator), tests them on demand, and rejects wrong-slot URLs before search or upload. No files are sent automatically and no host permissions are added. The merged backend supports nested thumbnail keys and spaces; older servers retain a fallback. The current `/api/file` route still does not decode spaces/Unicode in output filenames, so explicit uploads are renamed to ASCII-safe stems and library-series downloads surface an actionable error when needed. See the [KoboldCpp Translator API contract](https://github.com/freeforall1932-design/koboldcpp/blob/concedo/manga-translator/README.md).
- 💽 **Multi-drive Library storage (Chromium)** — Library → Settings → Data roots / drives registers folders on D:, E: or another drive. The primary writable folder receives new indexes/archives; an unplugged primary falls back to the next online writable folder. Offline drives stay registered, indexes union in memory without duplicate cards, and reconnects offer a review-only duplicate drawer. Deletion is explicit and verifies the surviving copy first; index snapshots with different content are not treated as duplicates. The browser folder picker is still required; no native drive access or host permissions are added.
- 🛡️ **Cloudflare-aware** — metadata and pages are fetched through your open gallery tab's session first. Not a bypass: a challenge page has no images, so complete it and retry.
- 🔁 **Retry that knows what failed** — every failure names the gallery and reason; **Retry failed** re-downloads exactly those titles with the same settings.
- 🦊 **Firefox tree** — a separate existing build with an in-page drawer ([Firefox README](NHDW_Firefox_v1.0.0/README.md)). New development is Chromium-first. On 2026-11-24 the owner asked for a catch-up, so Firefox **1.7.0** carries everything Chromium had then (Hitomi fix, **Chapters ↗** tool, theme, archive hardening), and Firefox **1.8.0** adds the built-in Tailspace site together with Chromium 3.15.0.

## 📦 Installation

On desktop Chrome, Brave or Edge:

1. Open `chrome://extensions/` (Brave: `brave://extensions/`; Edge: `edge://extensions/`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the **`NHDW_Extension_v3.0.0` folder** containing `manifest.json`, not the ZIP or its parent folder.
4. Pin 📚 **NHentai Downloader** from the puzzle-piece menu. Keep the selected folder in place.

Chromium is the primary development target. Firefox can load an unpacked add-on
**temporarily** through `about:debugging`, but it is removed on restart; a
persistent installation in standard Firefox requires a Mozilla-signed package.
The Firefox build is Chromium-first; it is at parity with Chromium 3.15.0 as of 2026-11-25 (1.8.0).
[Mozilla's temporary-install guide](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)
explains the distinction.

> **Existing unpacked installs:** Switching from the old
> `NHDW_Release_v3.0.0/` path to `NHDW_Extension_v3.0.0/` may give Chrome a
> **different extension ID**. Before removing the old installed extension,
> open its Bookmark tab and **Export backup**, then Load unpacked from the new
> folder and **Import backup**. The backup contains bookmarks and download
> history, **not** all preferences or the API key; check Settings and re-enter
> the key if needed. Keep the old installation until the imported list is
> verified. If the old directory is already gone locally, temporarily restore
> it at its **original absolute path** to perform the export; merely loading
> the new path does not recover the old local storage.
>
> The side panel dock needs Chrome 116+; older builds fall back to the popup automatically.

## 🎮 Usage

### Single title
Open a gallery page → click the extension icon → edit the save name if you like → **Download**.

### Listing pages (search / tag / artist / homepage)
- Hover a card → **Download** grabs just that title with the list-mode settings.
- Tick **Select** on several cards → the floating bar shows `N selected · M already downloaded · K will download` → pick format → **Download**.
- Or do the same from the side panel, which lists every gallery on the page and can walk all result pages.

### The Bookmark tab
- **Bookmark** any card from its icon, any gallery page from its blue **Bookmark** button, or paste ids/links into the box and **Add to queue** / **Download now**.
- Tick rows → **Download N selected** → one file per title, in list order, named by the list-mode template.
- **Auto-capture** (Settings, off by default) bookmarks every card as you scroll.
- Rows report `bookmarked → downloading → done` (with the saved file name) `→ failed` (with the reason + retry); a downloading row shows **Cancel**, which stops just that title and lets the rest of the batch continue.

> **Merging different titles into one PDF** always asks first — a merged PDF is a tankoubon and can't be taken apart afterwards. *Switch to separate files* is the default answer.

### Where files land
Archives: `Downloads/NHDW/[Title].zip` (master folder configurable). Raw: `Downloads/NHDW/[Title]/001.jpg …`. List downloads are named from a per-gallery metadata template — never from the page URL.

## ⚙️ Settings highlights

| Setting | Default | What it does |
| :--- | :--- | :--- |
| Format (list mode) | ZIP | ZIP / CBZ / PDF / Raw, stored separately from the single-title format. |
| Output | Separate files | One file per title, or one merged archive for everything. |
| Master folder | On | Wrap downloads in `Downloads/NHDW/`. |
| Name template | `{pretty}` | Tokens like `{pretty}`, `{id}` — resolved from each gallery's own metadata. |
| Verify downloaded files exist | On | A recorded gallery is only skipped while its file is still on disk. |
| Mirror fallback | On | A mirror-site gallery whose own image mirrors all fail (throttle/challenge) continues from a sibling site: hentaienvy shares imhentai's content store (same token, other hosts), hentaiera copies are matched by title. Runs only after the site's own mirrors failed — a healthy download makes no extra requests. |
| Auto-capture | Off | Bookmark every card as you scroll. |
| Toolbar click opens | Side panel | Switch back to the classic popup. |

## ❓ Troubleshooting

| Issue | Fix |
| :--- | :--- |
| **"Service worker registration failed"** | Load the `NHDW_Extension_v3.0.0` folder itself, not a subfolder. Check the extensions console (F12). |
| **Popup says "not on nhentai.net"** | The active tab must be on `nhentai.net` when you open it. |
| **403 / Cloudflare errors** | Open the gallery page itself, complete the challenge, retry. This is not a bypass. |
| **Empty ZIP / failed pages** | Keep the gallery tab open and retry; disable ad-blockers for the site. |
| **Files land in Downloads root as `1.jpg` / UUID names** | Another extension (download manager, antivirus, cloud-drive) is winning Chrome's filename decision — disable it for the download. |
| **Re-running a search re-downloads everything** | Fixed in 3.5.0 — finished galleries are skipped (✓ badge, *Download anyway* link). Pre-3.5.0 downloads aren't remembered. |
| **Raw mode labelled "(testing)"** | Raw is stable day-to-day (interrupted pages are retried and failed galleries never recorded), but folder creation isn't confirmed on every platform. |

## ⚠️ Known limitations

- **Experimental universal chapter collector** — the Chromium panel's **Chapters ↗** tab opens a user-driven tool that saves one open chapter or a selected set of title chapters as ordered CBZ/ZIP archives. It works only where you supply a working CSS selector, only on normal public HTTPS pages, and only after you approve each image host. It adds no wildcard host access and is not live-validated; see [docs/plans/UNIVERSAL_CHAPTER_TOOL.md](docs/plans/UNIVERSAL_CHAPTER_TOOL.md). It also reads page lists from Next.js `__NEXT_DATA__` (mangak.io) and from React Router `.data` (Tailspace: a whole series from any part, no selector needed; see [docs/plans/TAILSPACE_PLAN.md](docs/plans/TAILSPACE_PLAN.md)).
- **Keep opt-in server archive mode off for now** — Chromium and Firefox 1.7.0 share the synthetic archive validation, 429 and browser-completion safeguards, but real hosts, browser behavior, contents and quality are unverified. Old installed or queued jobs may still use earlier code; cancel or review them and reload the updated build. The website's own Download button is separate and its flow has not been observed. See [the safety plan](docs/plans/NEW_DOMAIN_PLANNING.md#important-existing-issuesfix-before-relying-on-the-option).
- **Page integrity is not guaranteed** — ordinary page downloads can accept sufficiently large HTML falsely labelled as an image; raw browser handoff cannot inspect its bytes. Do not treat a saved filename alone as proof of a valid image.
- **Download history is local** — it lives in this browser profile, starts empty, and never syncs via browser cloud accounts. Use **Export / Import backup** in the Bookmark tab to migrate history between machines.
- **Firefox follows Chromium in catch-ups** — `NHDW_Firefox_v1.0.0` 1.7.0 matches Chromium as of 2026-11-24 apart from its audited delta ([parity plan §2](NHDW_Firefox_v1.0.0/FIREFOX_PARITY_PLAN.md)); later Chromium work may not be ported. Desktop/Android verification and signing remain pending for any future Firefox release (item 58); offline checks do not establish live parity.
- **A second extension can win filename fights** — Chrome gives the last-installed extension the final say on names.

## 🗺️ Roadmap — multi-site v4

One extension, several sites, one shared history. The full plan lives in [`docs/plans/MULTISITE_V4_PLAN.md`](docs/plans/MULTISITE_V4_PLAN.md) and [`docs/plans/ADAPTER_WIRING_PLAN.md`](docs/plans/ADAPTER_WIRING_PLAN.md):

- [x] **Composite `(site, id)` keys (Item 47)** — landed in 3.8.0; all stores collision-proof across sites.
- [x] **Multi-site adapters (Items 49, 50, 53)** — landed in 3.9.0 / FF 1.3.0 for `hentaiera`, `imhentai`, `hentaienvy`, `hentaifox`, and `hitomi`.
- [x] **Site-aware universal paste box & per-site job splitting (Item 48)** — landed in 3.9.0 / FF 1.3.0.
- [x] **History & queue export / import JSON (Item 52)** — landed in 3.9.0 / FF 1.3.0.
- [x] **Streaming ZIP writer (Item 51)** — landed in 3.9.0 / FF 1.3.0: OPFS-backed constant-memory archives (memory sink fallback where OPFS is absent).
- [x] **Card controls on all six sites (Item 63)** — landed in 3.10.0 / FF 1.4.0: per-site listing-card selectors, site-aware history skip and composite bookmark identity on every listing page.
- [x] **Smart Download control beside Bookmark (Item 62)** — landed in 3.10.0 / FF 1.4.0: **Save offline** in the panel preview and on every supported gallery page (Alt opens the existing form).
- [x] **Select all + title-page select (Item 64)** — landed in 3.10.0 / FF 1.4.0: the floating bar selects a whole page, and a gallery page's **Select** writes into the same shared selection the cards use.
- [ ] **Chromium real-browser verification (Item 42)**. Firefox device verification and signing (Item 58) are deferred unless that build is pursued; they are not a Chromium release gate.

The old `NHDW_Release_v3.0.0/` checked-in copy was identical to the Chrome
runtime files (except its README) and has been removed. **There is no second
Chrome folder to sync.** For a distributable ZIP run `npm run package:chrome`
from the Chrome tree and unzip its `dist/nhdw-chrome-<version>.zip` before
using **Load unpacked**. The ZIP excludes source, tests and `node_modules`.
For planned icons/backgrounds/animation and repo context see
[`docs/plans/ASSET_PLAN.md`](docs/plans/ASSET_PLAN.md); nothing in that plan is installed yet.

## 🧪 Development

```
NHDW_Extension_v3.0.0/   Chrome source AND loadable unpacked folder; js/ contains built bundles
NHDW_Firefox_v1.0.0/     Separate Firefox desktop/Android build (see its README)
```

Use a maintained Node 22/24 LTS installation. The tooling requires
`^20.19.0 || ^22.13.0 || >=24.0.0`; verification used Node 22.22.3, with clean
installs under npm 10.9.8 and 12.0.2.

```bash
cd NHDW_Extension_v3.0.0
npm ci
npm run build     # webpack -> committed js/ in the same loadable folder
npm run package:chrome  # optional: rebuild + runtime-only ZIP in ignored dist/
npm test          # 1107 passing unit tests (Chrome)
npm run test:smoke
npm run test:e2e   # offline e2e suites against the built bundles
npm audit
```

For Firefox:
```bash
cd NHDW_Firefox_v1.0.0
npm ci
npm run build     # webpack -> js/
npm test          # 921 passing unit tests (Firefox)
npm run test:smoke
npm run test:e2e
```

Dependency maintenance (2026-09-21): both maintained projects audit at **0
reported vulnerabilities**; Chrome installs without deprecation warnings.
Firefox's latest Mozilla validator still has **two upstream deprecation
warnings**; they are not suppressed or confused with runtime dependencies.
See [`DEPENDENCY_MAINTENANCE.md`](DEPENDENCY_MAINTENANCE.md) for versions,
remaining warnings, the scoped validator override, and npm/funding guidance.

Item 59's list-format fix now lives in BOTH trees (it shipped Firefox-only on
2026-09-21 and was ported to Chrome on 2026-09-25): every reader asks storage
for the optional `listFormat` key, so a saved ZIP/CBZ/PDF/raw wins while an
unset or invalid value inherits the single-title choice without writing
defaults back. A 36-case matrix covers the real reader, the built
popup/panel Settings and the in-page card + bar controls in both trees.

Internal documents: [`DOCS_INDEX.md`](DOCS_INDEX.md) (where everything lives) · [`WORKLIST.md`](WORKLIST.md) (what's next) · [`docs/plans/`](docs/plans/) (active plans) · [`docs/guides/DATA_COLLECTION_GUIDE.md`](docs/guides/DATA_COLLECTION_GUIDE.md) (the manual website-capture task, step by step) · [`docs/archive/`](docs/archive/) (historical handoffs, backlog and research).

## 📝 Version history

| Version | Highlights |
| :--- | :--- |
| **3.15.0** (Firefox **1.8.0**) | **Tailspace as a built-in site** (owner request, 2026-11-25): open a comic, press Download. Slug-based ids (`tailspace:Scale%20Train`), page data from the site's own `.data` route or the comic page's streamed HTML, a **Series** column (find all parts, download selected, one file per part), paste/bookmark/history support with tab-free title and cover fill-in, a Referer-only header rule for `pics.tailspace.com`, and plain-language errors in the panel and the batch summary. Host permissions: exactly `tailspace.com` and `pics.tailspace.com`. Also fixed for every site: pasted `site:id` keys (e.g. `hitomi:123`) were silently dropped by **Add**, and **Download now** sent every pasted key as an nhentai job. Offline suites only; not checked against the live site. |
| Firefox **1.7.0** (Chrome tree unchanged at 3.14.0) | Firefox catch-up (owner request, 2026-11-24): everything Chromium gained after the 2026-10-20 sync — Hitomi resolver fix, universal **Chapters ↗** tool (mangak `__NEXT_DATA__`, MangaThemesia fallback, Tailspace profiles), benchmark log, archive/retry hardening, the theme tokens, items 68/70/71. Firefox-specific: DNR rules match the `moz-extension://` host (shared `extensionInitiatorHost`), Chapters ↗ opens a tab bound to the source tab, the website drawer gets a token mirror. Offline suites only; no real Firefox/Android check or signing. |
| **3.14.0** (Firefox **1.6.0**) | Items 73–74: the mirror-fallback title search now climbs a wording ladder — raw title → normalized title → strongest tag term (the adapters extract typed gallery tags for this; the owner's live note: imhentai/hentaiera search often answer nothing unless the wording is the full title or a tag), each rung tried only when the previous search comes back empty. Settings and the panel now carry a "Download quality" reminder: downloads fetch the reading-mode source images (original resolution, original format); the sites' own download button (lite/lower-resolution) is deliberately not used. Item 75 (in-page lite/source buttons) was decided against. |
| **3.13.0** (Firefox **1.5.0**) | Item 72 — cross-mirror fallback: a mirror-site gallery whose own image mirrors all fail validation continues from a sibling site. hentaienvy serves imhentai's images by token host-swap (the twins share the `/033/<token>/` store, so only the hosts change); hentaiera copies are found by title (search, ≥ 0.9 title containment, page-count check, then a sticky switch). Chains follow the site graph: imhentai→(envy, era), envy→(era, imh), era→(envy, imh). Reactive only — no sibling requests while the gallery's own mirrors work — and off by opt-out in Settings and the panel (`Mirror fallback`). Fetch-side only: queue, jobs, bookmarks and history behave exactly as before, and history still records only full success. 23 new unit tests per tree; live-chain verification on a real throttled gallery is a device-pass item. |
| **3.12.0** | The theme layer (`docs/plans/ASSET_PLAN.md` families 2–6 under the style budget): one `css/theme.css` with 15 tokens and element primitives, `style.css`/`content.css` value swaps only, the seated browser tab strip, one pink primary per surface, status chips, a soft modal, the options page in the same look in light **and** dark. Found and fixed on the way: the side panel threw on its second dark-mode bootstrap (one-way `#htmlLight → #htmlDark` rename) and stopped following the tab — fixed in Chrome and ported to Firefox **1.4.7**; the injected "Include already downloaded" row never hid on hosts without a `[hidden]` rule; the floating bar overflowed narrow windows. `test/theme-budget.test.js` locks the budget and measures AA contrast. |
| **3.10.4 – 3.11.5** | Bookmark-tab per-site filter (item 66), bookmark search / state / date query with a 200-row window and the history-sourced green ✓ (68), live-session auto-fetch "Scroll for me" (70), and the logo-lab icon work — tryout toolbar-icon candidates with a classic-icon fallback. Details per step in `docs/archive/IMPROVEMENT_BACKLOG.md`. |
| **3.10.3** | Item 71: the panel's list says out loud what replaced the retired "Download all (N pages)" button — ticking a row and ticking a card on the page are one selection, and the range block covers the listing's other pages; the List-mode hint names the range block too. Behind that, the pipeline's skip guard now reads a recorded bare id as the **default site's** record instead of this job's site, so a legacy nhentai record can no longer mask a same-numbered gallery on another site (a real skip-the-download bug on the five added hosts for history from before 3.8.0). |
| **3.10.2** | Item 65: the panel's third tab is labelled **Bookmark** and every tooltip/hint that called it a "Queue" follows (storage key `bookmarkQueue`, `#tabQueue` id, message actions and the export format are unchanged on purpose); Firefox 1.4.2 carries the same rename. Ships in **PR #51** together with the **3.10.1** review fixes below. |
| **3.10.1** | Review pass on the 3.10.0 work: listing card controls honour the tested listing-only guard (`resolveListCardPage`), so a gallery page's related-gallery cards are never decorated and the floating bar stays hidden there; the bar's `allIdsSite` read asks storage for the key, so another site's selection can no longer appear selected; the legacy nhentai caption checkbox is gated to nhentai instead of also firing on the five added hosts. |
| **3.10.0** | Card controls on all six sites (item 63): per-site listing-card selector table, site-aware history skip and composite bookmark identity; Smart **Save offline** control in the panel preview and beside the gallery-page Bookmark (62), Alt = open the existing form; **Select all** in the floating bar and a gallery-page **Select** feeding the shared selection (64); the boolean side of the floating bar stays visible while cards exist; item 59's saved-list-format fix ported from Firefox into Chrome. Merged to
main in **PR #50** (2026-09-25). |
| **3.9.0** | Per-site jobs & multi-site download pipeline (item 48): non-nhentai rows downloadable across 6 sites (nhentai, hentaiera, imhentai, hentaienvy, hentaifox, hitomi); real bookmark SVG icon on cards (was ☆); blue **Bookmark** button on every gallery page of all six sites; panel & similar bookmark toggles (43); drag-and-drop queue reordering (44); queue + history export/import JSON (52); template odd-separator gate (41); empty-token filename cleanup (39); per-row Cancel of an in-flight download (45); constant-memory streaming ZIP writer via OPFS (51). |
| **3.8.0** | Composite `(site, id)` keys — multi-site groundwork; viewer-mirror (`cin.*`) paste support pinned by tests. |
| **3.7.0** | Bookmark queue: ☆ on cards, persistent Queue tab, paste box, dock, auto-capture. |
| **3.6.x** | Failure tracking by name + *Retry failed*, error-message hardening, one format decision per job. |
| **3.5.0** | Download history: verify-then-redownload, ✓ badges, zero API calls for skipped galleries. |
| **3.4.x** | List-mode parity (ZIP/CBZ/PDF/raw everywhere), side panel, in-page card controls. |

Full history: session logs in [`docs/archive/IMPROVEMENT_BACKLOG.md`](docs/archive/IMPROVEMENT_BACKLOG.md).

## ⚖️ License & responsible use

MIT — see [LICENSE](LICENSE). For personal archival of content you have the right to keep. Be polite to the sites you download from: the extension paces its requests, never bypasses rate limits or paywalls, and removes nothing from any server.

<div align="center">

*Built as a Chrome MV3 extension — no native app, no accounts, no telemetry.*

</div>
