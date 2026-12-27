# Architecture and message flow

Status: **guide** (describes the code as of December 2026). Chrome is the
reference tree (`NHDW_Extension_v3.0.0/`); Firefox (`NHDW_Firefox_v1.0.0/`)
mirrors most of it. Where the two differ, the file lists both.

## Components

| Component | Where | Role |
| --- | --- | --- |
| Content scripts | `src/content/` | Run on site pages: title-page bookmark buttons, list controls, universal chapter probe (opt-in). Send requests; hold no download state. |
| Service worker (background) | `src/background/background.ts` | Message router, job markers, queue and history owner, DNR header rules (`siteHeaderRules.ts`), CDN image-server list (`cdnConfigService.ts`), downloads API calls. The only context that writes `chrome.storage`. |
| Offscreen document | `src/offscreen/offscreen.ts` | Hidden extension page created with `chrome.offscreen.createDocument`. Runs the actual pipeline: fetches pages, builds ZIP/CBZ/PDF (`utils/batchPipeline.ts`, `background/Downloader.ts`, `utils/streamingZip.ts`), creates the blob URLs the browser downloads. Has no `chrome.storage`. |
| Popup / preview | `src/preview/` | Toolbar popup and the gallery preview page. Start jobs, show progress, show CDN permission status. |
| Options | `src/options/` | Settings, name template, Translator API key (kept in `storage.local` only). |
| Library page (Chrome) | `src/library/` (`library.ts`, `webUiApi.ts`, `backupIO.ts`, …) | Local library of downloaded galleries and optional connection to a local Web UI. Talks to that Web UI over HTTP with timeouts (`webUiApi.ts`). |

Firefox has the same core layout (`src/background/`, `src/offscreen/`,
`src/utils/`, `src/preview/`) but no library page (`src/library/` exists only in
Chrome). `NHDW_Firefox_v1.0.0/PORTING_AUDIT.md` lists the remaining differences.

## Message protocol

Extension messages go through `chrome.runtime.sendMessage`. Every request has an
`action` field (service-worker handler: `background.ts`, `chrome.runtime.onMessage`).
Offscreen-originated messages also carry `from: "offscreen"`.

| Action | From → to | Purpose |
| --- | --- | --- |
| `downloadDoujinshi`, `downloadAllPages`, `downloadAllDoujinshis` | popup/preview → worker → offscreen | Start a gallery or batch job. |
| `updateProgress`, `getProgress`, `batchSummary` | offscreen → worker → popup | Progress and final summary. |
| `cancelGallery`, `cancelDownload`, `pause`, `resume`, `clearQueue` | popup/library → worker → offscreen | Control a running job. |
| `jobFinished`, `offscreenIdle` | offscreen → worker | Job lifecycle; the worker writes history and tears the document down when idle. |
| `recordDownloadName` | offscreen → worker | Tells the worker which filename it intends, so the naming guard (`background/downloadNaming.ts`) can attribute the browser download. |
| `saveDownload`, `downloadError` | offscreen / chapters → worker | Hand over finished archives and report failures. |
| `fetchInTab`, `fetchUrlInTab` | worker → content tab | Fetch a page or image in the tab's context when a site needs the tab's session (`background/tabImageFetch.ts`). |
| `getCdnStatus` | preview → worker | Image servers the popup shows, and origins still needing the optional grant. |
| `visitedRecord`, `siteUiOpenPanel` | content → worker | Record a visit; open the panel from a site button. |
| `libraryWatchAutoRefresh` | library → worker | Scheduled refresh of watched listings. |

The list is not exhaustive. To find the handler for an action, search the
string in `src/background/background.ts`.

## Rules that follow from the design

- **Service-worker state is disposable.** MV3 workers can be stopped at any
  time. Durable state goes to `chrome.storage` (`local`/`sync`) or
  `chrome.storage.session`. Job markers let the popup report an interrupted run.
- **Offscreen is a pipeline, not a store.** It reports finished IDs and names;
  the worker writes history. Keep it free of `chrome.storage` calls.
- **Image hosts are permission-gated.** Image servers come from a remote list
  with a built-in fallback. `permittedImageServers()` keeps only hosts the
  extension is allowed to fetch; `getCdnStatus()` reports that same list.
- **Downloads are verified, not assumed.** A raw page counts as saved only when
  `chrome.downloads` reports it complete (`utils/downloadControl.ts`).
- **Shared code lives once.** `shared/src/**` is the source of truth; each tree
  carries a byte-identical copy (`tools/sync-shared.js`). See
  `docs/plans/TREE_DEDUPLICATION_PLAN.md`.

## Build and bundles

- `npm run build` (webpack) writes the bundles under `js/`. The bundles are
  **committed**, and CI fails if a rebuild changes them (`git diff --exit-code -- js`).
- `npm run build:test` compiles `test/`'s sources into `build/test/`
  (`tsconfig.test.json` lists what is compiled for tests).
- `src/` is not shipped; packaging copies `js/`, manifest and assets only.

## Where to read more

- `DOCS_INDEX.md`: the full list of documents and their status.
- `CONTRIBUTING.md`: how to change the code safely.
- `NHDW_Extension_v3.0.0/README.md`, `NHDW_Firefox_v1.0.0/README.md`: per-tree
  build and test details.
- `NHDW_Firefox_v1.0.0/PORTING_AUDIT.md`, `FIREFOX_PARITY_PLAN.md`: what differs
  between the two trees, and why.
