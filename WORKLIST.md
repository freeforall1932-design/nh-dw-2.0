# Worklist — nh-dw-2.0

## Active Multi-Session Roadmap (Updated 2026-12-03, Branch `arena/0c808536-nh-dw-2-0`, Base `main @ 4aadb849`)

Full architectural spec & module contracts: **[LIBRARIAN_AND_MULTIROOT_PLAN.md](LIBRARIAN_AND_MULTIROOT_PLAN.md)** (builds on **[INDEXER_PLAN.md](INDEXER_PLAN.md)** Phases 1–6 merged in PR #58 / `07d2976` and Library fixes merged in PR #59 / `4aadb849`).

### Completed in 2026-12-03 Phase 12a (`Hitomi-Downloader` Recon + Prototype) & `koboldcpp` Alignment Pass
- [x] **Executed Phase 12a — `Hitomi-Downloader` Repo Research, Architecture Decision & Adapter Prototype (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §7.3):**
  1. Inspected `https://github.com/freeforall1932-design/Hitomi-Downloader` (`main @ 15ddfe53`, PR #1 merged), verified `python3 exe-reference/source_map.py --check`, and compared **Stable** (`2024-10-27`, CPython 3.8 + PyQt6, `85` `extractor.*`) vs. **Test** (`2026-11-15`, CPython 3.12 + PySide6, `89` `extractor.*`, headless `hitomi_cli` + `cli_session`, `hitomi_server.{api,events,webkeys}` + `docs.html`, `curl_cffi`, `sqlite3`, `comic_info`, `plugin_registry`/`scripts/*.hds`).
  2. Selected **Architecture A**: C# `Nhdw.Desktop.exe` WebView2 UI + `Hitomi-Downloader` Test-build sidecar (`hitomi_server.api` loopback HTTP / `hitomi_cli` `ArgumentList`) + `.hds` JSONL history hook, keeping unlicensed upstream binaries strictly isolated outside our extension bundle.
  3. Implemented and tested `NHDW_Extension_v3.0.0/src/library/hitomiBridge.ts` (`test/hitomi-bridge.test.js`) and wired **`Settings -> Backups -> Import Hitomi history`** into `library.html`, `src/library/backupIO.ts`, and `src/library/library.ts` (`test/library-ui.test.js` — `1,039` tests passing).
- [x] **Assessed `freeforall1932-design/koboldcpp` (`concedo @ 91c5c0e8` & `arena/8ce23fba-koboldcpp` PR #3 / Issue #61) & Shipped Companion Full-Metadata Export (`<root>/library/<site>.full.jsonl`) + `<site>.vecs.jsonl` Coexistence:**
  1. Verified upstream `LostRuins:concedo` sync kept all 4 custom `colab.ipynb` hooks intact and recorded Issue #61's delivered `NHDW_HANDOFF.md` contract (`Library Vision 8B` primary / `Gemma4 E4B` default / `Qwen3.5-4B` budget + co-loaded `snowflake-arctic-embed-s-Q4_0.gguf`; `<= 448px` JPEG q85, `<= 5` imgs/index, `<= 4` imgs/find, rerank windows `<= 200` titles+tags, chat `system + 10` turns, `16384` ctx for index/find vs `32768` for Task mode, `stream: true` SSE).
  2. Implemented additive `<root>/library/<site>.full.jsonl` companion catalog export (`{"_meta":{"schema":1,"kind":"full","site":"<site>","count":N}}` + per-entry `{ key, id, media_id, title, authors, genres, tags, description, status, pages, uploaded, thumb_ext, source_url, thumb_path }`) without touching `<site>.jsonl`, and excluded librarian-owned `<root>/library/<site>.vecs.jsonl` + `*.tmp` across all `library/` scans:
     - **Pure TypeScript module:** `NHDW_Extension_v3.0.0/src/library/fullCatalogExport.ts` (`isCatalogIndexFileName` parses `<site>.jsonl` and skips `*.full.jsonl`, `*.vecs.jsonl`, and `*.tmp`; `indexFormat.ts` rejects `_meta.kind` companion headers; `test/full-catalog-export.test.js`).
     - **Stage-then-promote browser store & UI button:** `src/library/libraryStore.ts` (`saveFullCatalogFile` `.tmp` → promote; `loadAllIndexes` skips `*.full.jsonl`, `*.vecs.jsonl`, and `*.tmp`; `deleteIndexFile` cleans up companion `.full.jsonl` / `.vecs.jsonl` / `.tmp`), `library.html` + `src/library/library.ts` (**`Settings -> Index import -> Export librarian .full.jsonl`** button + automatic refresh on index imports / watch refreshes when `.full.jsonl` already exists; `test/library-ui.test.js`).
     - **Node CLI triggers:** `node tools/indexer/export-full.js --library-dir <root>` (skipping `*.full.jsonl`, `*.vecs.jsonl`, and `*.tmp`) / `--in <site.jsonl[.gz]> [--cards <job.cards.jsonl>]`, plus `--full` flag on `node tools/indexer/crawl.js --finish --full` and `node tools/indexer/hitomi-crawl.js --full` (`tools/indexer/test-crawl.js`).
  3. **Optional Later (Phase 9/10 Phase-3 follow-up):** Expose a source-search helper (`query -> [{ site, id, title, thumb_url }]` across supported site adapters) when wiring remote search beside local hybrid search.

### Completed in 2026-12-03 Review, Pre-Merge Audit & Planning Pass (Merged in PR #59 / `4aadb849`)
- [x] **Fixed 8 `library.html` / `src/library/*` bugs + closed CSS budget test gap (red-first, `test/library-ui.test.js` & `test/theme-budget.test.js`):**
  1. `wireRail()` (`src/library/library.ts`): changed `"main > section[data-name]"` → `"#libraryContent > section[data-name]"` so clicking rail buttons (`Browse / Bookmarks / History / Queue / Settings`) and opening `library.html#queue` switch sections properly.
  2. `renderResults()` (`src/library/library.ts`): changed `more.hidden = refs.length > shownCount` → `more.hidden = refs.length <= shownCount` so `#showMore` hides when `<= 200` rows match and paginates when `> 200` match.
  3. `refreshWatch()` (`src/library/watchRefresh.ts`) & `refreshOneWatch()` (`src/library/library.ts`): wired browser `fetch` into Watch Refresh (defaulting `fetchImpl` to `globalThis.fetch` and setting `stopped: true` when unavailable) — previously every Watch Refresh in `library.html` immediately aborted with `"no fetch implementation available in this context"`.
  4. `renderVisited()` & `queueDownloadSelection()` (`src/library/library.ts`): fixed 3 reversed `composeGalleryKey(id, site)` calls to canonical `"<site>:<id>"` (`composeGalleryKey(entry.site, entry.id)` / `toGalleryKey(item.id, item.site)`), fixing broken History one-click Bookmark and broken Queue `"include already downloaded"` forced re-downloads.
  5. `buildBookmarkRow()` (`src/library/queueRows.ts`) & `queueRowDeps.reorder` (`src/library/library.ts`): switched select, remove (`×`), and drag-reorder IDs from bare `item.id` (which misrouted non-`nhentai` rows to `nhentai:<id>`) to composite `toGalleryKey(item.id, item.site)`.
  6. `renderChips()`, `boot()`, & `wireBackups()` (`src/library/library.ts`): reset `shownCount = WINDOW_STEP` on tag-chip toggles; replaced unescaped `location.hash` `querySelector` interpolation (threw `SyntaxError` on hashes with quotes/brackets) with dataset matching; refreshed watches, dead marks, and history immediately after backup import and on `DEAD_MARKS_STORAGE` changes.
  7. `test/theme-budget.test.js`: extended token/hex-literal style budget checks to `library.html`, `css/library.css`, and `css/queueRows.css`; rebuilt `js/library.js` and `dist/nhdw-chrome-3.15.0.zip` with all unit, smoke, and e2e suites passing.
- [x] **Cataloged useful skills across owner skill repositories (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §8):** mapped `freeforall1932-design/skills-repo` (`one-skill-code`, `one-skill-design` + `scripts/contrast-check.py`, `secure-and-harden.md`, `think-first.md`), `freeforall1932-design/skills` (`DESIGN-IT-TWICE.md`, `domain-modeling`, `code-review`, `diagnosing-bugs`), `freeforall1932-design/dionysus` (`UNIVERSAL_AGENT_CONTEXT_v4.md`, `ui-behaviour-contract.md`, `subprocess-engine.md` §6 stage-then-promote & verify-before-delete), and `freeforall1932-design/rea-fork` (Phase 12 `.exe` recon).

### Ordered Queue for Next Sessions (Phase 7 → Phase 12)

- [ ] **Phase 7 — Multi-Drive / Multi-Root Storage (`D:`, `E:`, OPFS) & Reconnect Duplicate Reconciler** (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §4)
  - Upgrade single-handle `dataRoot.ts` into `volumeManager.ts` (`LIBRARY_DB_VERSION = 4` `volumes` store + `<root>/.nhdw-volume.json` + `<root>/library/volume-ledger.json`, auto-migrating any existing `dataRoot` handle).
  - **Graceful offline behavior:** probe both `queryPermission()` and a real directory/file touch so an unplugged external drive (`E:`) cleanly marks itself `offline (skipped)` with **zero errors**, leaving `D:` 100% functional and routing new downloads/slices to `D:`.
  - **Reconnect duplicate reconciliation:** when `E:` is plugged back in, deduplicate `(site, id)` live in memory and run `volumeReconcile.ts` across archives (`.zip`/`.cbz`/`.pdf`), slice `.jsonl` indexes, and sample packs (`1-5` / `6-10` / `1-10`). Surface a non-destructive banner + drawer (`Keep on E:, delete on D:` / `Keep on D:, delete on E:` / `Move new D: items to E:`), always verifying `getFile().size > 0` on the kept drive before deleting any duplicate.

- [ ] **Phase 8 — Mihon-Style `Sources` Rail Tab, Offline Tag-Slice Indexing & Sample Page Packs** (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §2–§3)
  - Promote `Sources` from `Settings` to a top-level `#rail` section (`Browse | Chat | Sources | Bookmarks | History | Queue | Settings`) showing installed adapters, per-drive counts, and capability pills.
  - **`Build offline slice…` workflow:** index a specific tag slice (e.g. `nhentai` · `+language:english +tag:wholesome +tag:vanilla`) to a chosen drive (`D:` or `E:`) with selectable offline asset tiers:
    - `[x]` `title` + `tags` + core row metadata (always included)
    - `[x]` cover `thumbnail` (default on)
    - `[ ]` optional `sample images` with radio presets **`1-5`** (default when enabled; prefers 3–5 opening pages), **`6-10`**, and **`1-10`**, packed per gallery into single seekable `.pack` files (`<root>/samples/<site>/<shard>/<id>__<range>.pack`) to avoid thousands of tiny loose files on external USB drives.
  - **Mihon source add-on path (no JVM `.apk`/`.dex` in MV3):** port Keiyoushi `lib-multisrc` shared theme engines (`Madara`, `MangaThemesia`, `WPComics`, `FoolSlide`) as declarative TypeScript engines + `tools/indexer/import-keiyoushi-multisrc.js` JSON descriptors (harvesting via user-gesture `activeTab`, zero `<all_urls>`), plus optional Suwayomi-Server / `.tachibk` backup import bridge.

- [ ] **Phase 9 — KoboldCpp Cloudflare Tunnel Connector & Librarian `Chat` Tab** (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §1 & §5)
  - Connect `library.html` via standard browser CORS (`fetch` + `stream: true` SSE — **zero changes to `manifest.json` `host_permissions`**) to the owner's `freeforall1932-design/koboldcpp` Colab tunnel (`https://*.trycloudflare.com` or pasted `KCPP_ENDPOINT_JSON: {...}` line, supporting optional `--password` Bearer token and `bypass-tunnel-reminder: true` for LocalTunnel fallback).
  - **Model baseline:** works out of the box with Colab's default preset (`"Gemma4 E4B Uncensored (General)"` + `mmproj-BF16.gguf`, 40k ctx) AND dynamically adapts to any swapped model via `GET /api/extra/version` (`vision`, `embeddings`, `jinja`, `protected`).
  - Public-library catalog desk UI (`section[data-name="chat"]`) adhering strictly to `DESIGN_REFERENCE.md` (`css/theme.css` ≤ 15 tokens untouched) + local probabilistic soft-tag ranker (`softRank.ts`: `MUST_HAVE` bitset filter + `MUST_NOT` exclusions like `NOT full color` + IDF-weighted `SOFT_BOOST` tag hypotheses where missing a guessed tag never drops a candidate).

- [ ] **Phase 10 — Delegated `"Task"` Mode & True Multimodal Vision Search (Vision, NEVER OCR)** (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §1.4 & §5.2–§5.3)
  - **Owner constraint — True VLM Vision, NOT OCR:** OCR cannot perceive hair color, outfits, art style, or color-cover vs. monochrome-interior pages. Example target query: *"thumbnail is a kid in a sundress with white hair, colored on thumbnail only — not full color"*:
    1. Exclude/penalize `tag:full color`; soft-boost dictionary matches (`white hair`, `sundress`, etc. where present in that source's tags, without hard-filtering sources like `nhentai` that omit hair/dress tags).
    2. Run fast local `OffscreenCanvas` HSV saturation pre-check (`cover` colored `S > 0.10` + interior sample pages `2–5` monochrome `S < 0.04`).
    3. Batch candidate covers & early sample pages (`<= 448px` JPEG, 4 images/call, `stream: true`) to the Colab VLM (`Gemma4 E4B` default or other VLM with `--mmproj`) to score visual traits and persist synthetic visual tags (`vtag:white hair`, `vtag:sundress`, `vtag:color-cover-mono-pages`) into `<root>/library/visual-tags/<site>.jsonl` for instant future offline hits.
  - **Gemini-style Delegated `"Task"` Loop (`librarianTask.ts`):** TypeScript-owned `TaskBlackboard` state machine running in `library.html` (checkpointed to IndexedDB, `Pause / Steer / Stop` controls, bounded ≤2.5k-token per-step prompts, OpenAI `tools` when `jinja: true` + `json_object` fallback).

- [ ] **Phase 11 — Standalone Windows `.exe` in C# / .NET (`Nhdw.Desktop`)** (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §7.1–§7.2)
  - **Owner architecture choice:** **C# (.NET 8/9)** instead of C/C++/Qt — automatic garbage collection (`GC`), `System.Text.Json` source-gen DTO mapping, and `Microsoft.Web.WebView2` (`AddHostObjectToScript` / JSON-RPC) mounting our existing `library.html` + `js/library.js` directly inside a native Windows `.exe` with native `DriveInfo.GetDrives()` `D:`/`E:` hotplug (zero browser folder-permission prompts, zero UI rewrite from scratch).
  - Incorporates the verified sandbox lessons from `freeforall1932-design/gifscythe` (`csharp/README.md`, `docs/planning/PLANNING.md` §2, `UNIVERSAL_AGENT_CONTEXT_v4.md`): Arena sandboxes have `node` v22 / `python3` / `gcc` (Linux) and **no local `dotnet` SDK or NuGet egress**, so UI + TS bridge tests run locally via `npm test` while `dotnet test` + `dotnet publish -r win-x64 --self-contained` run on GitHub Actions `windows-latest` (staged via `NHDW_Extension_v3.0.0/ci/pending-workflows/` per repo workflow rule).

- [ ] **Phase 12b — `Hitomi-Downloader` Live Sidecar Dispatch in `Nhdw.Desktop` *(12a Research + `hitomiBridge.ts` + History Import Completed)*** (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §7.3)
  - **Completed in Phase 12a:** Static audit of `freeforall1932-design/Hitomi-Downloader` (`main @ 15ddfe53`), Architecture A selection, pure `src/library/hitomiBridge.ts` (`mapHitomiTaskKey`, `parseHitomiHistoryExport`, `hitomiTasksToHistory`, `mergeHitomiHistory`, `buildHitomiServerJobRequest`, `buildHitomiCliArgv`), and live `Settings -> Backups -> Import Hitomi history` in `library.html`.
  - **Remaining for Phase 12b (paired with Phase 11 `Nhdw.Desktop`):** Wire C# `Nhdw.Core` loopback `HttpClient` (`hitomi_server.api` + `X-Web-Key`) and `ProcessStartInfo.ArgumentList` (`hitomi_cli`), plus optional `scripts/nhdw_export.hds` template and live inspection of `hitomi_server\static\docs.html` / `help\en\cli.md` when a local `builds/test/hitomi_downloader_GUI.exe` is present on Windows.

> **Skills Reference for Phases 7–12 (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §8):** Consult `freeforall1932-design/skills-repo` (`.claude/skills/one-skill/references/{code-craft,ui-craft,responsive-access,secure-and-harden,think-first}.md` + `scripts/contrast-check.py`), `freeforall1932-design/skills` (`skills/engineering/{codebase-design/DESIGN-IT-TWICE.md,domain-modeling,code-review}`), `freeforall1932-design/dionysus` (`UNIVERSAL_AGENT_CONTEXT_v4.md`, `ui-behaviour-contract.md`, `subprocess-engine.md` §6 stage-then-promote & verify-before-delete), and `freeforall1932-design/rea-fork` (Phase 12 `.exe` recon).

---

**Owner browser priority (2026-10-27):** Chromium is the primary target for new
work, with the desktop **Load unpacked** workflow kept beginner-friendly.
Firefox development, parity, device testing and signing are deferred unless a
particular change is straightforward; they must not block a Chromium release.
Keep the existing Firefox tree rather than deleting it. If it is changed or
released later, test that build independently and describe any missing features
or known defects honestly. This direction supersedes older *future-work* claims
that both browser trees must be updated together; historical results below are
unchanged. See [NEW_DOMAIN_PLANNING.md](NEW_DOMAIN_PLANNING.md#browser-priority).

**Current scope:** The owner authorized continuing Sasangeyou chapter work and
Chromium nhentai archive hardening. Sasangeyou and DoujinDesu remain the
new-domain priorities; external video/game hosts remain on hold. The owner can
identify a desired batch option when choices vary. A same-title available batch
still has priority; separate chapter archives are the fallback only after the
relevant batch options are explicitly confirmed expired. No related series or
blocked host should be guessed. See [NEW_DOMAIN_PLANNING.md](NEW_DOMAIN_PLANNING.md).
The owner reports the nhentai website download and reader have the same original
file size; this is not an independently checked hash, quality or provenance
comparison. The native button's click flow remains unobserved.

**Owner decisions (2026-10-30, recorded):**

- **Retry: allowed.** Implemented — up to two extra attempts (400 ms, 1200 ms)
  for transient transport/timeout/5xx failures only; 429, 401/403, Cancel, a
  changed tab, an unapproved host and a stale inspection are never retried.
- **ComicInfo.xml: yes.** Implemented in CBZ output with the fields this tool
  actually knows: `Title` (chapter label), `Series` (title folder), `Number`
  (first number in the label), `PageCount`, and `Notes` only for a salvaged
  archive. No invented writer/artist/genre/summary; readers ignore it harmlessly.
- **Entry point: a separate tab** (already the case) — keeps the tool out of the
  popup/side panel.
- **The "site's own Download control" drop is nhentai-only** (second pass,
  2026-10-30). Other sites use on-site page extraction — a pseudo-batch from the
  title list, one chapter archive at a time, with no mirror or shortener
  clicking. See [SITE_DOWNLOAD_CONTROL_EFFORT.md](SITE_DOWNLOAD_CONTROL_EFFORT.md).
- **Focus order (2026-10-31, owner):** Tailspace is the active target; DoujinDesu
  and Sasangeyou are **on hold** pending a real run. Estimates and the reasoning
  behind each: [EXTENSION_PARSER_RESEARCH.md](EXTENSION_PARSER_RESEARCH.md#6-how-likely-is-each-site-now).
  Tailspace checklist: [TAILSPACE_PLAN.md](TAILSPACE_PLAN.md). Nothing was deleted
  for the hold — the MangaThemesia reader-script fallback ships because it is
  already tested and is what sasangeyou will need on resumption.
- **Mihon/Keiyoushi extension source is the evidence source, not a pivot to
  shortcut bypassing** (2026-10-31). The extensions read the site's reader/API and
  never touch a download button, `mirrored.to` or a shortener; bypassing an
  ad-link/shortener stays out of scope. Findings and the site-by-site answers:
  [EXTENSION_PARSER_RESEARCH.md](EXTENSION_PARSER_RESEARCH.md). Implemented from it:
  the MangaThemesia `ts_reader.run` base64 fallback (sasangeyou family).
- **Benchmark = logging + the extension testing itself, not a guide.** The owner
  asked for no benchmark guide: the button presses the page's own controls, runs
  the site checks and writes the log file to hand over. The owner's manual task is
  the website capture walkthrough in
  [DATA_COLLECTION_GUIDE.md](DATA_COLLECTION_GUIDE.md).
- **Firefox: Chromium-first.** On 2026-11-24 the owner asked for a one-off
  catch-up of everything postponed; done offline (Firefox 1.7.0, see
  `NHDW_Firefox_v1.0.0/FIREFOX_PARITY_PLAN.md` §13). New work stays
  Chromium-first unless the owner asks again. The Firefox tree stays.
- **Tailspace (answered):** scroll mode serves full-size files; only gallery mode
  serves `-mini` thumbnails.
- **Tailspace page-data reader (2026-11-25, owner "Yes").** Built from the facts
  in Keiyoushi's Tailspace plugin (Apache-2.0, credited) and cofob/memesave-bot
  (facts only). Each comic's page list is read from React Router `.data`, and a
  series is walked through previous/next links. The decoder is general, so any
  React Router/Remix reader with exactly one URL list also works. It went into
  both trees because it is shared code. It is offline-verified only. The owner's
  live check is in [TAILSPACE_PLAN.md](TAILSPACE_PLAN.md#chapters--live-check-only-if-the-built-in-route-fails).
- **Tailspace as a built-in site (2026-11-25, owner: "like other mature
  completed website"; Chromium 3.15.0 / Firefox 1.8.0).** Panel Download on any
  comic page, a Series column (find all parts, download selected), paste box,
  bookmarks and history, all on slug ids (`tailspace:Scale%20Train`). Errors
  explain themselves in the panel and the batch summary. Images get
  `Referer: https://tailspace.com/` through a session rule scoped to the
  extension's own requests to `pics.tailspace.com` (same mechanism as Hitomi).
  Host permissions are exactly `tailspace.com` + `pics.tailspace.com`. The
  Chapters ↗ route stays as the fallback. Offline-verified only; live check in
  [TAILSPACE_PLAN.md](TAILSPACE_PLAN.md#live-check-owner-5-minutes). Side fix
  for every site: pasted `site:id` keys were dropped by **Add**, and **Download
  now** sent them as nhentai jobs.
- **Research order for an undocumented site (2026-11-25):** existing open-source
  scrapers (`node tools/find-site-references.js <domain>`), then a site-family or
  framework fingerprint (MangaThemesia, Next.js `__NEXT_DATA__`, React Router
  `.data`), then the network log, then a manual capture as the last resort.
  Licences decide reuse. Apache/MIT/Unlicense may be re-implemented with credit.
  GPL or no licence means facts only, never code.
- **nhentai's own Download (owner's live observation, not independently
  verified):** the control is an embedded link; the resulting file is a ZIP whose
  name carries the id, title and artist (similar to what this extension builds),
  and the unpacked images are byte-for-byte the same as reader mode. The
  extension already targets `/api/v2/galleries/{id}/download?format=`; this
  report supports the *quality* assumption but does not exercise the delivery
  path or the native click flow. Recorded as evidence, not as verification.

**Audit 2026-10-30 — gaps found now, not previously recorded.** Each item below
was checked against the code, not assumed. All remain unverified against a live
site unless stated.

*Chapter tool — correctness and robustness*

- [x] **Explicit thumbnail suffix rule — done 2026-10-31**
  (`normalizeFullSizeSuffix`, `stripFullSizeSuffix`, `applyFullSizeSuffix`): a
  typed suffix such as `-mini` is removed from the file name before its
  extension, for **every** page or the chapter is refused; duplicates and
  non-HTTPS results are refused; off unless typed; the review reports how many
  URLs changed. Built for Tailspace gallery mode; nothing is inferred from a
  file name.
- [x] **Remembered reader settings per site — done 2026-10-31**
  (`siteProfiles.ts`): selector, attribute, order and suffix stored per exact
  HTTPS origin (max 50), re-validated on read, pre-filled on the next scan,
  forgettable. A profile grants no host access and never auto-approves an image
  host.

- [x] **Page lists hidden in a reader script — done 2026-10-31**
  (`readerScriptPayloads`, `readerScriptImageUrls`, `collectReaderScriptPages`):
  MangaThemesia-family chapters that ship no `<img>` elements keep the page list
  in a base64 `ts_reader.run({…})` script. The probe decodes it as text (never
  executes it), requires public HTTPS URLs, keeps the site's own order and labels
  the review accordingly. DOM images still win when present. Evidence:
  `lib-multisrc/mangathemesia` in `keiyoushi/extensions-source`; ~124 extensions
  inherit that base. Not yet confirmed on a live sasangeyou page.

- [x] **CBZ metadata — done 2026-10-30** (`buildComicInfoXml`,
  `chapterNumberFromLabel`): escaped XML, CBZ only, salvaged archives carry their
  real page count and an "Incomplete archive" note. Optional later: Writer/Artist
  once a site page actually supplies them.
- [ ] **Memory on long chapters.** Every page crosses the extension message
  channel as base64 (a 12 MiB page becomes a ~16 MiB string) and JSZip holds the
  whole chapter (limit 128 MiB) before saving. `streamingZip.ts`/OPFS already
  exist for the gallery path; reuse or chunk the chapter path and measure a
  100+ page chapter. Today a very long Tailspace/Breaking-Tail title can spike
  memory or hit the per-message cost.
- [x] **Bounded retry — done 2026-10-30** (`retryDelay`, `fetchPageWithRetry`,
  on by default in the panel): two extra attempts with 400/1200 ms waits for
  `transfer`/`timeout`/`http`/`network` only.
- [x] **Inner scroll containers — done 2026-10-30** (`pickScrollTarget`,
  `findScrollElement`): the element that actually scrolls is detected from
  measured overflow (>200 px hidden, ≥200 px visible height and width, largest
  wins — never from class names), the sweep drives it, the position is restored,
  and the probe now reports `scrolledElement` (`window` or `tag#id`) and the
  iframe count. Not yet confirmed against a live site.
- [ ] **Iframes.** Injection targets the main frame, so a reader embedded in an
  iframe is invisible. Decide whether to support `allFrames` (and how the review
  names the frame that matched).
- [x] **Tiny/placeholder images — done 2026-10-30** (`readImageSize`,
  `assertUsablePage`, `MIN_PAGE_DIMENSION = 128`): real header parsing for PNG,
  GIF, WebP (VP8X/VP8/VP8L) and JPEG (SOF walk); a page under 128 px in either
  direction, or with an unparsable header, is refused with `too-small`/`format`
  instead of being zipped. AVIF is accepted with unknown dimensions (no parser).
  The gate runs at probe fetch time **and** again before the archive is built, so
  a spacer can no longer pad a chapter.
- [ ] **Multi-server readers.** There is no "Server 1/2/3" picker; a selection
  mixing servers is refused rather than surfaced. Sites like Sasangeyou need the
  choice made explicit in the chapter tool.
- [ ] **Cooldown for the chapter tool.** Fixed 250 ms spacing between pages, no
  jitter, no backoff, no persisted cooldown across runs (the nhentai API path has
  its own, also not restart-persistent).
- [x] **Resume — done 2026-10-30** (`chapterProgress.ts`): a bounded local record
  (500 chapters per title, 100 titles, oldest evicted first) keyed by exact
  chapter URL, written only for archives the browser confirmed **complete**.
  "Skip chapters already saved" is on by default; skipped chapters stay visible in
  the review with their page counts, and *Forget saved chapters for this title*
  clears the record. Partial/salvaged archives are deliberately **not** recorded,
  so they are retried.

*Chapter tool — usability*

- [ ] **Click-to-select picker.** Requiring a hand-written CSS selector is the
  main thing keeping this from being usable as "universal". Add "pick the first
  page image" (and "pick the chapter links") using an injected overlay.
- [x] **Remember approved image hosts per origin — done 2026-10-30**
  (`hostApprovals.ts`): approvals are stored per **exact HTTPS origin** (max 30
  hosts per origin), pre-ticked on the next inspection for that same site, still
  listed individually so any one can be unticked for a run, on by default with a
  checkbox, and cleared by *Forget remembered hosts*. Trade-off accepted: after
  the first run, a site's hosts no longer need re-approval each time — which is
  exactly why the per-run list stays visible.
- [ ] **Re-bind the source tab** when it was closed/reloaded instead of a dead-end
  error (the page knows the old tab id only).
- [ ] **Entry point.** The tool opens a new tab even in side-panel mode; decide
  whether the panel should host the same page.

*Release hygiene*

- [ ] **Version bump and release notes.** `manifest.json` is still 3.14.0 and
  `package.json` 2.2.0, although a new page and two new bundles ship. Decide the
  version and note the feature as experimental.
- [x] **Licence/attribution review — done 2026-10-30.** All new runtime
  dependencies are permissive: `htmlparser2` MIT; `css-select`, `css-what`,
  `domhandler`, `domutils`, `domelementtype`, `entities`, `nth-check` BSD-2-Clause;
  `dom-serializer` MIT; `boolbase` ISC; `pako` MIT/Zlib; existing `jszip`
  MIT-or-GPL-3.0. `jsdom` (dev-only) is MIT. **Finding:** the probe bundle
  contained BSD-2/ISC code with *no* notice file, because terser only emits
  `*.LICENSE.txt` for `/*!`-marked sources. Fixed by adding and packaging
  [`THIRD_PARTY_NOTICES.txt`](NHDW_Extension_v3.0.0/THIRD_PARTY_NOTICES.txt) with
  a test that every bundled library is named and the file ships. Still open: the
  bundle growth (≈200 KB `chapters.js`, ≈160 KB `universalChapterProbe.js`) and
  whether shipping `jsdom` in devDependencies is acceptable for CI size.
- [x] **Firefox:** ported in the 2026-11-24 catch-up (1.7.0): Chapters button,
  `chapters.html`, both bundles, `activeTab`. Chapters ↗ passes the source tab id
  (no side panel). Offline e2e only; real Firefox run still open (item 58).

*Next session: evidence still needed (owner asked to defer items 1, 2, 3 and 5)*

- [ ] One loaded-reader snapshot per site (Sasangeyou ordinary chapter, Yurilab
  chapter, Tailspace **scroll** mode, DoujinDesu after scrolling).
- [ ] Per site: iframe or inner scroll container? “Server 1/2/3”? A stated page
  total (`3 / 57`)?
- [ ] DoujinDesu: `<img>` count after scrolling vs pages actually visible, and
  whether the batch link only appears past a chapter count.
- [ ] Real-browser run of the unpacked build (Chrome version, checklist output).
- [ ] **mangak.io live check (2026-11-24).** `Chapters ↗` now reads Next.js
  `__NEXT_DATA__` page lists and has an opt-in origin-only referrer for page
  images (`UNIVERSAL_CHAPTER_TOOL.md`). Still needs a run on the real site:
  1. Scan `/{slug}` after its chapter list renders.
  2. Inspect 2 or more chapters (the review should say "Next.js data").
  3. Run the benchmark with and without the referrer box.
  4. Record whether the image CDN allows CORS. If it does not, the route does
     not work without new policy.
- [ ] **Hitomi live check (2026-11-24, resolver rewrite + header rule).** Unit
  + e2e green; needs one real-browser run (reload the unpacked extension first
  — it adds `declarativeNetRequestWithHostAccess`, which has no warning):
  1. Popup on `hitomi.la/galleries/{id}.html`: title and page count must match
     the site (metadata now comes from `ltn…/galleries/{id}.js`).
  2. Download as ZIP: every page saved as `.avif`, none tiny/HTML.
  3. Repeat in raw mode (pages are fetched and checked, then saved).
  4. Queue/batch 2–3 hitomi galleries; all finish.
  5. Start a hitomi download from a NON-hitomi tab (bookmark panel on nhentai,
     or close the hitomi tab mid-queue): it must still finish. This is the
     header-rule path. If it 403s while step 2 works, the rule is not applying
     (check `chrome://extensions` errors; DevTools on the offscreen document →
     Network → a page request's Referer should read `https://hitomi.la/`).

*Dropped / replaced: use the site's own Download control*

- [x] **Dropped for nhentai only — 2026-10-30, owner decision.** nhentai keeps the
  API-key archive path; the native control is not pursued and no code was written
  for it. Reasons and the unobserved evidence:
  [SITE_DOWNLOAD_CONTROL_EFFORT.md](SITE_DOWNLOAD_CONTROL_EFFORT.md).
- [x] **Replaced for every other site by on-site page extraction** (the owner's
  instruction): a title page scan is a pseudo-batch that reads the reader pages
  for each selected chapter and builds one archive locally, with **no** mirror or
  ad-link-shortener clicking. That is the existing chapter tool, so no new mode is
  needed; the decision and the numbering caveat (clear numbering required, hashed
  names only via top-down DOM order, otherwise a refusal) are recorded in
  [SITE_DOWNLOAD_CONTROL_EFFORT.md](SITE_DOWNLOAD_CONTROL_EFFORT.md#part-b--other-sites-the-on-site-extraction-route).
- [ ] **Per-site extraction settings** still need the captures in
  [DATA_COLLECTION_GUIDE.md](DATA_COLLECTION_GUIDE.md): without them every site
  runs on the generic selector defaults.

*Diagnostics (added 2026-10-30 at the owner's request)*

- [x] **Extension log with its own file — done** (`extensionLog.ts`): every
  entry is redacted on the way in (URL query/fragment dropped, cookie/token/body
  keys dropped, base64 and `data:` payloads replaced, 300-character strings), the
  buffer is capped at 500 entries and persisted under `nhdwExtensionLog`, so it
  survives closing the tab. *Save log* writes `nhdw-log-<timestamp>.txt` through
  `chrome.downloads`.
- [x] **Benchmark button — done** (panel step 04): five read-only checks from
  whatever page the source tab is on — tab reach, chapter-link count, reader page
  images, one page image (only from an already-approved host on that site) plus
  scroll-container detection, and a storage round-trip — then saves the log and
  reports a problem count. It builds no archive, starts no download and approves
  no host. There is deliberately no guide: the log is the artifact.
- [x] **The benchmark tests the extension itself — done 2026-10-30**
  (`src/utils/uiSelfTest.ts`): it presses the page's checkboxes, selects and text
  fields as a user would, verifies each accepted the change, and restores every
  value. Buttons with side effects are only inspected for their resting disabled
  state; controls whose change would discard a review are skipped and named; a
  new read-only `ping` action proves the worker answers the page. Failures appear
  as named `FAILED` lines in the log.
- [ ] **Benchmark against real sites.** The button has only run in the bundled
  VM e2e, never in a real Chromium profile. First real run pending the owner's
  browser session.
- [ ] **Website captures.** The owner's manual extraction task is written out in
  [DATA_COLLECTION_GUIDE.md](DATA_COLLECTION_GUIDE.md) (setup, chapter-list
  capture, reader capture, six questions per reader, per-site walkthrough,
  sanitizing snippets); no capture has been made yet.

*Evidence and decisions needed from the owner* (sanitized only — see
`SITE_CAPTURE_GUIDE.md`; never media, signed URLs, cookies or raw HARs)

- [ ] One reader snapshot per site, taken from the **loaded** page (DevTools →
  copy the reader container's `outerHTML`, or the capture helper's output):
  Sasangeyou ordinary chapter, Yurilab chapter, Tailspace **scroll mode**,
  DoujinDesu chapter after scrolling.
- [ ] For each: iframe or inner scroll container? Does it show "Server 1/2/3"?
  Does the page state a page total (`3 / 57`, `57 pages`)?
- [ ] Desu: `<img>` count after scrolling versus pages you actually see, and
  whether the batch link only appears beyond a chapter count.
- [x] Tailspace: does scroll mode serve full-size files (no `-mini` suffix)?
  (Yes per the owner. It is moot now that pages come from page data.)
- [ ] Tailspace live check (built-in site, 3.15.0 / FF 1.8.0): open a
  multi-part comic, press Download, then Series → Find all parts → Download
  selected. If anything fails, send the panel's message text. Steps in
  [TAILSPACE_PLAN.md](TAILSPACE_PLAN.md#live-check-owner-5-minutes).
- [ ] Real-browser run: your Chrome version, and confirmation you can load the
  unpacked build — I can supply a checklist whose output you paste back.
- [ ] nhentai's own Download button: still unobserved. A screenshot plus the
  resulting file's name/size is enough; no cookies or signed URLs.
- [x] Decisions — answered 2026-10-30: remember hosts per site **yes**
  (implemented), automatic retry **yes** by default (implemented), `ComicInfo.xml`
  **yes** with the fields this tool knows (implemented), own tab (as built),
  Chromium-only for now. Still open: the real-browser run below.

**My next-step recommendation:** the offline queue the owner approved is done —
`ComicInfo.xml`, bounded retry, tiny-image rejection, inner-scroll containers,
remembered hosts, resume and the diagnostic log/benchmark. What is left needs a
**real browser** rather than more code: load the unpacked build, press
**Run benchmark and save log** on one ordinary chapter, then work the remaining
evidence items (iframe/scroll answers, stated page totals) with
[DATA_COLLECTION_GUIDE.md](DATA_COLLECTION_GUIDE.md). The click-to-select picker is the
last usability item and is much better after one captured reader.

**Latest Chromium progress (offline, not new-site support):**

**Deferred owner options (recorded 2026-10-30, not started):** the owner asked
to keep these three choices on file for later.

- [ ] **(A) DoujinDesu selection helper** — open the site's *own* download page for
  exactly the chosen chapters: the site batch when the selection is large (the
  owner's rough rule: more than 5–10 chapters, i.e. one combined file), otherwise
  per-chapter download pages. Both observed buttons land on a `mirrored.to` link
  directory, not a file, so the helper must stop at "here is the site's download
  page" and let the owner pick a host. No host automation, no premium/captcha
  handling, no bypass.
- [ ] **(B) Real-browser verification run** — load the unpacked Chromium build and
  exercise the chapter tool (`Chapters ↗`), one ordinary chapter page, the save
  path and one strict-completion archive. Replaces synthetic-only evidence; a
  prior `@sparticuz/chromium` attempt failed to register the extension, so this
  needs a real desktop Chromium session.
- [ ] **(C) Per-site reader tuning** — once a single live sample can be inspected,
  record the real selector, URL attribute and page-order strategy per site
  (Sasangeyou, Yurilab, Tailspace, DoujinDesu) instead of relying on generic
  defaults. Capture with `SITE_CAPTURE_GUIDE.md`; no media or signed URLs.

**New-domain download reinforcement (recorded 2026-10-30, all unverified):**

The generic collector now covers top-down readers: page 1 is simply the first
image element in DOM order, the reader's own advertised page total is compared
with what was found, and `Load all pages (top-down)` scrolls the source tab to
force lazy images into the DOM before inspection. Nothing below is live-tested.

- [ ] **Sasangeyou (`sasangeyou.net`)** — WordPress/MangaThemesia; the offline
  `ts_reader.run` candidate parser exists but is unwired. Premium chapters are
  excluded; ordinary chapters only. Open question: does its reader expose plain
  image URLs in static HTML (batch-inspectable) or only after script execution
  (one chapter at a time via *Use open chapter*)?
- [ ] **Yurilab (`yurilab.top`)** — WordPress series pages; the observed listing is
  paginated (`?t=2`), so a title scan needs every list page added. Chapter reader
  markup and page ordering are unknown.
- [x] **Tailspace (`tailspace.com`)** — gallery mode shows `?page=N` links whose
  images are `-mini` thumbnails; scroll mode lists the full-size pages in DOM
  order. *Superseded 2026-11-25:* pages come from the site's React Router data
  (full size by construction). `?page=N` is only the reader position. The DOM
  path is the fallback. Live check still open (above).
- [ ] **DoujinDesu (`doujin.desu.xxx`)** — top-down reader; page images come from
  an obfuscated API, so *static* HTML inspection will probably find nothing.
  Plan: *Use open chapter* + reader order per chapter (the browser has already
  decoded the URLs), and keep title-level batch downloads on the site's own
  `mirrored.to` pages. Open question: whether the reader lists every page in the
  DOM after a scroll sweep.
- [ ] **Sequential open-and-capture** (needed for JS-only readers such as Desu) —
  open each selected chapter in the source tab, wait for its reader, capture page
  order, save, then continue. Not implemented; today each chapter needs manual
  *Use open chapter*.


- [Universal chapter collector](UNIVERSAL_CHAPTER_TOOL.md) — Chromium-only,
  user-initiated `Chapters ↗` page: explicit chapter selection, selector-based
  discovery, data-only reader HTML parsing, per-host approval, bounded
  signature-checked pages, explicit page-order strategies (reader, page links,
  file numbers), optional clearly-marked partial chapters, one strict-completion
  archive per chapter, no wildcard hosts or auto-injection. Synthetic tests plus a bundled end-to-end VM
  run pass; **no live site, real browser or real media has been validated**, and
  it does not detect or use site-provided batches.

- [Chapter planning](NHDW_Extension_v3.0.0/src/utils/chapterPlan.ts) now accepts
  multiple batch candidates and requires an explicit choice; one expired option
  is not evidence that other choices expired. A non-executing, synthetic-only
  [candidate reader parser](NHDW_Extension_v3.0.0/src/parsing/sasangeyouReaderCandidate.ts)
  preserves selected-server references and count mismatches. Neither is wired to
  the UI/downloader, and Sasangeyou's actual DOM/`ts_reader.run` pattern,
  authorization and media transfer are unverified. DoujinDesu remains unimplemented.
- The existing opt-in **API** archive route now fails eligible Chromium jobs
  explicitly instead of silently switching to pages. Synthetic tests cover
  source isolation, missing/expired URLs, HTTPS/host/redirect restrictions,
  bounded ZIP parsing, CRCs, image signatures, unsafe/duplicate names and
  expected image counts. These checks do not prove that images decode, pages
  are the right pages, or bytes are original. Real delivery hosts are unknown;
  the temporary nhentai.net-only allowlist may reject a legitimate host.
- Chromium now respects long `Retry-After` values by returning the 429 rather
  than retrying early. The current batch defers unattempted titles and stops
  paginated work; the popup reports keyed 429s instead of fetching a fallback.
  A cross-context/restart-persistent cooldown and separately queued jobs are
  not yet guaranteed. Browser-save completion is required for this API route in
  worker/offscreen mocks; real Chrome filename, permission and completion
  behavior remain unverified.
- **Leave server archive OFF.** The safety limits reject archives over 128 MiB
  compressed, 256 MiB expanded, 64 MiB per entry or 5,000 entries; expiry is
  required and capped conservatively at seven days. Real host, redirect, CORS,
  expiry, format, save and quality behavior still need an authorized, sanitized
  real-browser test. Old installed/queued builds may retain previous behavior.
  Firefox got the same hardening in the 2026-11-24 catch-up (1.7.0); its
  option must also remain off.
- Normal page downloading still has the reproduced image-integrity defect:
  sufficiently large HTML falsely labelled `image/jpeg` can be saved as a JPEG;
  raw browser URL handoff cannot inspect bytes. Metadata conflicts and
  cross-site mirror equivalence still need broader review.
- Latest offline validation: Chromium **722 passing, 4 pending**, build, smoke,
  all VM e2e scripts and capture-helper tests passed. The added regressions cover
  merged/skip/cancellation handling and metadata/archive 429 propagation through
  both worker and offscreen VMs. A Chromium 153 headless-shell attempt could
  not register the extension, so it did **not** run real-browser tests. Firefox's
  previous run was **703 passing, 4 pending**; it was not retested for these
  Chromium-only changes. No live archive, reader-media transfer, native-button
  click, real key, or quality comparison was performed.

The [minimal sanitized capture guide](SITE_CAPTURE_GUIDE.md) remains available;
never request credentials, cookies, signed URLs, media or raw HARs. `nhentai.to`
was removed per the owner's ad report; no nhentai video feature is requested.

**Chrome folder consolidation (current session):**
`NHDW_Extension_v3.0.0/` is now the one checked-in loadable Chrome tree.
**Migration warning:** an old unpacked install at the former folder path may
get a new extension ID when reloaded here; export Bookmark/history backup from
the old installation first, import in the new, and recheck Settings/API key.
Do not remove an installed old copy until its backup is verified.
The former `NHDW_Release_v3.0.0/` was a byte-for-byte runtime copy (its
README was different) and is removed. `npm run package:chrome` generates a
runtime-only ZIP in ignored `dist/`; `npm run test:browser` targets the same
source folder. No download behavior or version change. `ASSET_PLAN.md` is the
repo-aware visual planning brief; no new visuals have been installed. CI's
asset-path trigger change is pending **owner application** in
`NHDW_Extension_v3.0.0/ci/pending-workflows/extension-tests.yml` (agent must
not edit `.github/workflows/`). Android item 58 remains open.

**2026-09-26 Android preflight (this session): device pass STILL OPEN.** No
Android device/emulator or `adb` is available here; Firefox desktop and phone
runtime behaviour, including real `downloads.search`, have NOT been observed.
Review of items 68/70 found and fixed an item-68 discrepancy: the Bookmark ✓
was derived from a stored history record even after the file had been deleted.
The worker now verifies the file on disk on open/history change; an unreachable
worker draws no ✓, and export history is not erased. The new red-first panel
phase 9e and worker phase 5f-Bookmark pass in both trees. Firefox's backup
history-import handler was also unreachable on its no-offscreen path; it is now
shared and tested in worker phase 5f-Import. An item-70 no-op observer pass
also rewrote bar/card text, feeding its own 150ms MutationObserver loop; the
red-first `e2e-list-controls` check now pins unchanged DOM text on both trees.
Android-only CSS bounds/wraps the wider Harvest bar and puts the item-68
search on its own 16px-text line at phone width (both static guards red-first,
**not visually verified**). Chrome **3.10.6** / Firefox **1.4.6**. **Do not sign yet**; see
item 42/58 below for the outstanding device evidence.

**Live, ordered. Updated 2026-09-26** (session `arena/01a0d976-nh-dw-2-0`:
**items 68 + 70 landed (owner-directed best-effort)** — the Bookmark tab gained
load management (item 68: search, state/date filters, a bounded window and the
already-downloaded marks) and listing pages gained the live-session harvest
(item 70: read what the tab rendered, keep collecting through the observer,
Stop, optional bounded auto-scroll, survive a reload). Both landed **without**
the spec pass they had been waiting on, on the owner's instruction
("implement it the best you can ... how do I test it later if there's nothing
to test"), so every assumed default a spec pass would have settled is written
down in `IMPROVEMENT_BACKLOG.md` → "Items 68 + 70 (2026-09-26)". Chrome
**3.10.5** / Firefox **1.4.5**; 616 / 649 unit tests, smoke + all offline e2e
green, FF lint unchanged (32 warnings).
**item 40 landed (the popup harness now bootstraps a listing page)** — test-only,
so no version bump: `scripts/e2e-popup.js` in both trees grew the two stubs the
item asked for (the injected `js/getGalleries.js` answer, and `executeInTab`
answering `readGalleryFromTab`'s poll from the tab's own gallery), four new
phases (11a–11d Chrome / 15a–15d Firefox) and a documented settle step for the
wash phase's ~2.8s pending tab read. Red evidence comes from mutations instead
of a red test, since the item adds coverage rather than fixing behaviour: with
`js/getGalleries.js` renamed, `separate: true` dropped, the forced
re-download id removed, or `formatOverride` reading the single-title format,
the new phases fail with precise messages (all four tried, both trees).
Chrome 601 / FF 634 unit, e2e exit 0 (+4 phases both trees), FF lint unchanged.
**item 66 landed (the Bookmark tab's per-site filter)** — one permanent
`<select>` at the list header (All sites | nhentai | hitomi | hentaiera |
imhentai | hentaienvy | hentaifox) with live counts in the option labels. It
filters the **view only** (the stored list is never rewritten), it remembers
the last choice across closes and surfaces (`chrome.storage.sync`, like
uiMode), and while a filter is on the toolbar's **Select all / Select none**
send the visible rows' **composite keys** instead of the whole-list form, so
nothing off screen is silently ticked. Chrome **3.10.4** / Firefox **1.4.4**.
**item 72 landed (cross-mirror fallback)** — a mirror-site gallery whose
own image mirrors all fail validation (throttle/challenge) continues
from a sibling site: hentaienvy by token host-swap (the imhentai↔envy
twins share the `/033/<token>/` store, so the path is identical and
only the hosts change), hentaiera by title match (separate backend —
search, normalize + score titles, ≥ 0.9 containment, page-count
check, sticky switch). Because imhentai and hentaiera search often
answer nothing unless the wording is the full title (or a tag), the
title search climbs a **wording ladder** (item 73): raw title →
normalized title → strongest tag term (the adapters now extract typed
gallery tags), each rung tried only when the previous search parses
to zero usable cards. Chains follow the owner's recorded orders
(imh→envy→era, envy→era→imh, era→envy→imh); nhentai/hentaifox/hitomi
are untouched. Reactive and request-free while the site is healthy,
so default ON with a Settings + panel opt-out (`mirrorFallback`).
Settings and the panel also carry a **Download quality** reminder
(item 74): downloads fetch the reading-mode/source images (original
resolution, original format); the sites' own download button (the
lite/lower-resolution zip copy) is deliberately not used — and the
in-page lite/source buttons (item 75) were decided against for the
same reason. Fetch-side only — queue/job/bookmark/history mechanics
unchanged; history still records only full success.
`src/utils/mirrorFallback.ts` + `getFallbackImageUrls?` adapter
hook; 34 unit tests (`test/mirror-fallback.test.js`, both trees)
and Downloader integration cases green; e2e re-pinned the raw-mode
attempt count (canonical-only stays the raw contract). Live-chain
verification on real throttled galleries is an owner-only pass.
Chrome **3.14.0** / Firefox **1.6.0**. **item 71 landed (verify-and-close + one real defect)** — the blanket "Download
all (N pages)" entry was already gone (item 61's range block), so the panel now
also *says* what took its place: a `#selectionPointer` line in the list
("ticking rows here and ticking cards on the page are the same selection; for
the listing's other pages use the range block below") and a List-mode settings
hint that names the range block instead of the retired button. Verifying §E
turned up a live identity defect: the pipeline's skip guard composed a recorded
**bare** id with the *job's* site, so a legacy (pre-3.8.0) nhentai record
masked a same-numbered gallery on another site — a card click on the five added
hosts could report "already downloaded" and never download. Fixed to read bare
ids as the default site's, with both directions pinned. Chrome **3.10.3** /
Firefox **1.4.3**. **Item 65 landed** — the panel's third tab is labelled **Bookmark** and every
tooltip/hint that called it a "Queue" follows (`listControls` card tooltip,
the settings auto-capture hint, the side-panel launcher, the Settings fallback
notice, the two bookmark tooltips); storage key `bookmarkQueue`, ids `#tabQueue`
/ `#queuePane`, message actions and the export format are unchanged, and a new
`test/tab-labels.test.js` (both trees) locks both halves. Chrome **3.10.2** /
Firefox **1.4.2**. **PR #50 review pass** — three defects found on the merged 3.10.0 work and
fixed red-first in both trees: (F1) `resolveListCardPage()`, the listing-only
guard the unit test pins, had **no production caller**, so gallery pages whose
related cards match the listing selectors got card controls + the floating bar
over the title page; (F2) `listControls.readSelection()` read `allIdsSite`
without requesting it, leaving the cross-site selection guard dead (item 59's
class); (F3) the legacy nhentai caption checkbox ran on the five added hosts.
Chrome **3.10.1** / Firefox **1.4.1**, unit 587/620, all offline e2e green,
release re-synced. **Open queue unchanged: 65 → 71 → 40**, then owner-only
42/58.)

Previous session
`arena/01a0d7b8-nh-dw-2-0`: **items 62/63/64 implemented** on top of the
previous session's red tests — real `listCards.ts` per-site selector table,
site-aware card discovery/history/bookmark identity, the listing-host
`content_scripts` block, the panel **Save offline** control (62a), the
gallery-page **Save offline** + **Select** controls (62b/64b), **Select all**
plus a bar that stays visible while cards exist (64a), and a site-scoped
`allIds` wipe via a new `allIdsSite` key. The mandatory review pass found a
second, older defect: **item 59's saved-list-format fix existed only in the
Firefox tree** — three Chrome readers never asked storage for the optional
`listFormat` key, so a saved list format was silently ignored everywhere
(`listSettings.readListSettings`, `options.ts`, `popupSettings.ts`,
`listControls.ts`). Ported to Chrome with the key-scoped fixtures and the
36-case matrix; the Chrome `list-mode.test.js` store stub was a whole-store
merge mock, which is exactly what hid it. Chrome **3.10.0 / 587 unit**, Firefox
**1.4.0 / 620 unit**, all offline e2e green both trees.

**Merged:** the whole 62/63/64 + item-59-Chrome bundle is on **main** via
**PR #50** (merge commit, both CI jobs green: *Offline suites (fixtures +
window-less VM bundles)* and *Firefox snapshot (offline suites)*). Docs were
refreshed in the same commit for the next session: `SESSION_HANDOFF.md` (state +
next-session ordering), this file, `IMPROVEMENT_BACKLOG.md` (session log + item
table), `ADAPTER_WIRING_PLAN.md` §5/§6 (site #7 now **also** needs a
`listCards.ts` row and a listing-host `content_scripts` block),
`CANDIDATE_SITES.md` §5, `CAPTURE_GUIDE.md` (capture a LISTING page too),
`MULTISITE_V4_PLAN.md` (status), and the three READMEs.

Previous session
`arena/01a0d31d-nh-dw-2-0` (2026-09-25) did the 62/63/64 recon + red-first
state; `arena/01a0cdce-nh-dw-2-0` (2026-09-24) landed 39/45/51 + its review —
items **39/45/51** landed with PR #48, the mandatory review pass fixed eight
defects in them (Firefox cancel-UI parity, cancel-mark lifecycle, cross-site
cancel identity, done-row guard, OPFS cleanup hardening, stale docs), captures
+ notes were **sanitized** on owner request (dummy titles/tags, ad blocks
stripped, website naming schemes kept; originals only in git history), and the
docs were consolidated — `SESSION_HANDOFF.md` slimmed to operating rules,
completed-work detail lives in `IMPROVEMENT_BACKLOG.md`;
`BOOKMARK_QUEUE_PLAN.md`, `NEXT_CAPTURE.md` and `SITE_CAPTURE_AUDIT.md` were
deleted as complete/superseded. (Earlier, same day) Session `arena/01a0d31d-nh-dw-2-0`: shared-writer
cleanup regression fixed (new "Done" line below) and the owner's panel-rewrite
roadmap landed as **items 60–71** — all three elaborations closed
(cart = badge + expandable; site filter = dropdown + remember last;
thumbnails = viewport-lazy + GC = distance + idle sweep); owner free-text
notes folded into 60/66/68. **Item 60 (side-panel wash) fixed** — red-first
e2e phase 9/13, both trees green.)

This is the single place to look for *what to do next*.

| Document | What it is for |
|---|---|
| **`WORKLIST.md`** (this file) | Ordered, statused list of open work. Start here. |
| **`LIBRARIAN_AND_MULTIROOT_PLAN.md`** | 2026-12-03 architecture & roadmap: KoboldCpp Vision Librarian Chat/Task, Mihon `Sources` + slice/sample indexing, multi-drive `D:`/`E:` duplicate reconciler, C# `.exe` host, and `Hitomi-Downloader` (ON HOLD). |
| **`INDEXER_PLAN.md`** | Design and completion record for the Mihon-style `library.html` dashboard (Phases 1–6 landed in PR #58). |
| **`ASSET_PLAN.md`** | Repo-aware logo/background/animation planning brief, not yet implemented. |
| **`SESSION_HANDOFF.md`** | Operating rules: current state, structural invariants, real-browser checklists, the full Do-not list. Read before touching code. |
| **`IMPROVEMENT_BACKLOG.md`** | The improvement log: full specs + session logs for every numbered item. The keeper of completed-work history. |
| **`MULTISITE_V4_PLAN.md`** | Multi-site decision record, cooldown strategies (C pending owner), bucket list. |
| **`ADAPTER_WIRING_PLAN.md`** | Per-site contract matrix + adapter interface — the reference for site #7+. |
| **`CAPTURE_GUIDE.md`** | How to capture samples for a NEW site. |
| **`CANDIDATE_SITES.md`** | Candidate analysis for site #7+ (tiers, onboarding checklist, the 2026-09-24 swap decision). The canonical URL roster is `new domain candidate`. |
| **`NEW_DOMAIN_PLANNING.md`** | Sasangeyou scoped observations, offline chapter work, deferred external mirrors and DoujinDesu, and Chromium nhentai archive progress and remaining safety gates. |

Item numbers are shared with `IMPROVEMENT_BACKLOG.md` and are never reused.

---

## Mandatory first step, every session

**Review the previous session's diff before writing new code.** Hunt for
(1) **missing logic** — a handler with no caller, a setting with no reader, a
notice promising what the code never does; (2) **misaligned code** — a guard in
one path but not its sibling, a default contradicting its own comment;
(3) **broken code** — a state read clobbering a concurrent write, an optimistic
update wiped by the next refresh. Then write a test that **fails on the
pre-fix build**. This rule has paid for itself four times (3.7.0: six defects;
2026-09-05: eight; PR #44 review; PR #48 review: eight more — including a
whole feature's UI missing from one tree).

Two cheap checks that have caught real bugs here:
- `grep -rn <exportedName> src/ scripts/ test/` — an export with one hit (its own declaration) is dead code; a message action with a handler but no sender is dead too (check BOTH trees — that was PR #48's defect 1).
- For any guard you add, grep every caller of the unguarded original and ask whether each is safe by construction or by accident.

---

## Open, in the order I would take them

**Top of the queue (2026-10-17):** item **72 landed** (cross-mirror
fallback, both trees, Chrome 3.13.0 / Firefox 1.5.0). New from the
owner's 2026-10-17 note: **73** (title-match search robustness — the
imh/era wording ladder), **74** (Settings reminder: source/high-res
pipeline vs lite/low-res zip button — copy-only), **75** (owner
decision: embedded-UI "Download lite" / "Download source" buttons —
recommendation recorded against). Then owner-only **42/58**
(real-browser + Android device passes, then signing).

**One open question for the owner (recorded, not started):** (1) **item 71's
remaining UX choice** is narrowed to whether the
range block alone is enough on a listing page or the button should also point
at the page's floating bar — the shipped pointer already names on-page
selection, so either answer is a wording change, not a rebuild.

### Owner additions 2026-10-17 — search robustness, pipeline reminder, lite/source buttons (items 73–75)

Owner brief (verbatim intent): the only fully functional search on the
mirror network is **hentaienvy** (as easy as nhentai's); **imhentai and
hentaiera sometimes return nothing** unless the query is worded like the
full title, or searched by tags instead. **All three landed 2026-10-17
(Chrome 3.14.0 / Firefox 1.6.0):**

- **73 — DONE: the wording ladder.** Search URL shapes were already
  done and capture-verified (`GET /search/?key=` on all three network
  sites; hentaifox's `/search/?q=` is out of scope — no chain). The
  title-match leg now climbs per sibling: (1) raw pretty title (the
  best single shot, per the owner's "full title" finding), (2) the
  normalized title (when a bracketed group made the raw wording land
  wrong), (3) the strongest tag term (artist > group/character > any
  non-language tag) — each rung tried only when the previous search
  parses to zero usable cards. The three mirror adapters now extract
  typed tags from their gallery pages (grounded selectors from the
  captures; language tags dropped), so rung 3 has a query. A
  Cloudflare-challenged search page still parses to zero cards and
  stays an honest failure. Red-first: 11 new tests (ladder units,
  tag parsing on real-capture markup, Downloader rung-2 and rung-3
  rescues, honest exhaustion).
- **74 — DONE: the pipeline reminder (copy-only).** A "Quality note"
  under the format control on the options page and a "Download
  quality" section in the panel Settings: downloads fetch the
  **reading-mode / source images** (original resolution, the site's
  original format); the sites' own download button (the lite /
  low-resolution zip copy) is deliberately not used. Owner's
  same-title sampling behind the wording: hitomi's zip is webp
  ~1–5% smaller than its reading-mode originals; hentaifox's zip
  deviates most (~1–2% cumulative); imhentai/hentaienvy/hentaiera
  zips are byte-identical to reader fetches.
- **75 — DECIDED AGAINST (owner pick, 2026-10-17):** no in-page
  "Download lite" / "Download source" buttons. Strategy A stays the
  only pipeline: the lite (zip-button) variant is the inferior one
  per the owner's own sampling, and zip endpoints are deliberately
  not hammered. (nhentai itself has no such buttons either — the
  "like nh" reference was the embedded-UI drawer pattern.)
- **Hitomi — downloads were broken; fixed 2026-11-24 (see below).** The
  owner's own call treats hitomi like hentaifox (unique, sometimes-
  exists, no guaranteed mirror copy), so item 72 gives it an empty
  chain — correct. Strategy A already serves hitomi's reading-mode
  originals (PNG; avif conversion possibly pending on fresh samples —
  that precaution stays an owner device-pass question in
  `MULTISITE_V4_PLAN.md` §7).

### Owner roadmap 2026-09-24 — panel rewrite, site parity, auto-fetch (items 60–71)

Owner order confirmed: **bug first, then UI fill**. Specs below are the
confirmed reading of the owner's brief; three decisions stay open and are
elaborated one topic at a time before their items start (do not implement the
open parts until the owner answers).

**Confirmed product rules (apply to every item below):**
- Auto-fetch **v1 = page-range of the live query** (pages 1…N of the URL
  currently open — search/tag/artist/home). Live-session crawl (capture that
  survives navigation / infinite scroll) is a **later phase**, not v1.
- The range picker is **batch-shaped on purpose**: it must not collide with
  on-page Select. Full-page grab already works via card Select + Select-all;
  the Download-tab filler adds *multi-page range* on top.
- Dedicated panel/site **Download** control is **smart**: primary action =
  direct download with pre-determined list-mode naming + format; secondary
  affordance (chevron / long-press / alt) = open the existing download form.
- On gallery pages the site already has its own Download control — ours must
  be **visually and verbally differentiated** (working names from owner:
  "save gallery" / "save it" / "save offline"; **label locked: "Save
  offline"** — shipped in 3.10.0 / FF 1.4.0, item 62).
- **Queue tab → renamed Bookmark tab** (storage key `bookmarkQueue` and
  message actions stay as-is — rename is UI-only; see Do-not in handoff).
  **Landed 2026-09-26 as item 65** — UI copy + tab label only.
- Bookmark list must stay **persistent across full browser restart** (already
  true) and gain **load management** for very large lists (title search;
  tag/artist/date filters — engine details in a later open topic).
- Thumbnails in the Bookmark list are **never saved to disk**; only fetched
  for display, and only when the owner opts in (behavior = open topic).
- If a feature is **impossible** on a site's architecture, record it under
  **Blocked** (bottom of this section) with the reason — never silently skip.

#### Ordered items

- [x] **60. Side-panel query-wash / view-reload bug — fixed 2026-09-24.**
  Root cause: `popup.ts` `updatePreviewAsync()` unconditionally wrote
  `message.invalidPage()` into `#action` whenever the active tab's URL had no
  site adapter — so any tab switch/navigation while the panel was open washed
  a live Download-tab view (the owner's "100-line query wipe", and it
  "followed" them onto every unsupported site). Same-URL reboots were already
  guarded by `lastBootstrappedUrl` (red-first phase 9a/9b passed on the
  pre-fix build); the wash was specifically the unsupported-origin branch.
  **Fix (both trees, shared logic):** only paint the invalid-page notice when
  `#action` is still a placeholder (`""` / `"Loading..."` / the notice
  itself). A live view (listing, gallery form, half-typed draft, progress)
  is left alone; returning to a supported URL still re-bootstraps normally.
  **Red-first:** Chrome `e2e-popup.js` phase 9a–9d and Firefox phase 13a–13d
  (Firefox harness needed `isDownloadFinished` flippable to `true` so
  bootstrap reaches `updatePreviewAsync`). Pre-fix run: phase 9c **FAIL**
  `invalidPage` replaced `DRAFT_QUERY_MARKER_100_LINES`; post-fix: both
  trees green. Owner repro notes (visible only while open; browser-close
  does not trigger; follows onto non-supported sites; persistence acceptable
  only if unavoidable) are folded into this item's description above.

- [x] **61. Download-tab auto-fetch fill (page-range v1) — after 60.**
  Fill the empty space on the panel's Download tab with a **range block**:
  detect the active listing (site adapter + live URL), show current page /
  max page, accept `1-5` style ranges (reuse paste-range parser shape from
  the bookmark box), then either **Download range now** (feeds existing
  `downloadAllPages` / per-site job path) or **Add range to Bookmark**.
  nhentai first (listing extraction already exists in `getGalleries.ts`);
  other sites land with item 63's listing parity. On pages where on-page
  Select + Select-all already give a single full page (item 64), the range
  block is the multi-page path on top — and drives item 71's demotion of
  the old blanket "Download all (N pages)" entry. Explicitly NOT infinite
  scroll in v1.

- [x] **62. Smart Download control beside Bookmark (gallery + panel) — done 2026-09-25.**
  **62a (panel):** `message.downloadInfo` renders `#buttonSaveOffline`
  ("Save offline") beside `#buttonBookmark`; `popup.ts` wires it to a direct
  `downloadAllDoujinshis` for ONE gallery using `readListSettings()`
  (format + template + master folder, always `separate: true`), with a fresh
  `readHistory()` guard that asks before re-downloading a recorded title and
  then sends `redownloadIds:[id]`; **Alt**-click focuses `#downloadFormat`
  (the existing form) instead of downloading. **62b (gallery page):**
  `content/titleBookmark.ts` inserts `nhdw-title-save` right after the
  Bookmark button (same presentational-class copy, `nhdw-title-save` added to
  `OWN_UI_CLASSES`, CSS in `css/titleBookmark.css`); primary click sends the
  same one-gallery job with the page's SITE, Alt asks the worker to open the
  panel (`siteUiOpenPanel`, now handled in the Chrome worker too). Label
  locked to **"save offline"** (never matches `DOWNLOAD_TEXT_RE`). Covered by
  `message.test.js` (markup) and `e2e-title-bookmark.js` phase 10 (per-site
  job, Alt route, history guard) in both trees.

- [x] **63. Card controls on all six sites (Select + Bookmark + Download) — done 2026-09-25.**
  Real `utils/listCards.ts` table (one row per site: `mode`, `linkSelector`,
  `linkPattern`, container/title/caption selectors, hitomi's
  `containerAncestorClass`) with `listCardTargetForSite()`, `resolveListCardPage()`
  (adapter-owned URL that is NOT a gallery page) and `cardIdFromHref()`.
  `findCards()` dispatches on `getSourceForUrl(location.href).site` and returns
  `{id, site, title, card}`, so history (`toGalleryKey(id, site)`,
  `partitionKnown(..., site)`), bookmark writes (`site` on `bookmarkAdd`,
  composite key on `bookmarkRemove`) and the download job (`site:`) are all
  site-aware. Manifest: a second `content_scripts` block covers the five
  non-nhentai listing hosts with `content.js` + `listControls.js` +
  `css/content.css`. Per-site e2e discovery phase (all six fixtures) in
  `e2e-list-controls.js`, both trees. **`getGalleries.ts` panel-listing port
  is OUT of scope for 63** (see Blocked note below).

- [x] **64. Select-all + title-page select integration — done 2026-09-25.**
  (a) `#nhdw-select-all` in `buildActionBar()` beside Clear; it selects every
  discovered card, ticks the boxes and refreshes the bar. The bar is now
  visible whenever the page HAS listing cards (`findCards().length > 0`),
  not only once something is selected — that was the item-64a red assert.
  (b) The gallery page's **Select** control (`nhdw-title-select`) writes the
  BARE id into the same `chrome.storage.local.allIds` and repaints on
  `onChanged`. The `allIds` wipe is now **site-scoped** through a new
  `allIdsSite` key (`content.ts` + `preview.ts`): a selection survives
  same-site navigation and is dropped when the user moves to another site's
  namespace — still a transient temp list, never persisted history/bookmarks.
  Invert/Clear in the panel list are unchanged.
  (a) Floating bar gains **Select all / Clear** for linear listings
  (home, search, tag, artist — every page `getGalleries` can see).
  (b) On a **single gallery page**, our Select affordance adds *this* title
  into the same `allIds` selection set used on listings, so card + panel
  agree. Invert/Clear already exist in the panel list — keep them consistent.

- [x] **65. Rename Queue tab → Bookmark tab (UI-only) — DONE 2026-09-26 (3.10.2 / FF 1.4.2).**
  Tab label, pane copy, tooltips, README/handoff user-facing strings.
  Storage key, message actions, and export format **unchanged** (handoff
  Do-not: no store rename). Firefox drawer copy follows (byte-identical
  shared files rule). Red test: `test/tab-labels.test.js` (both trees) —
  it read "Queue" in `index.html` and the old wording in four copy strings
  before the rename, and now also locks the internal names against a
  future "cleanup". Code comments keep their old wording on purpose (they
  describe the concept, and `bookmarkPanel.ts` stays byte-identical).

- [x] **66. Bookmark tab per-site filter — confirmed: dropdown select + remember last selection.**
  Elaboration 2 closed 2026-09-24 (owner chose **A** + free-text note:
  remember/restore the last chosen option even after unselect/close, so
  re-opening the panel doesn't lose the filter they were testing with —
  "store or remember on unselected option"). One compact `<select>` at the
  list header: All sites | nhentai | hitomi | hentaiera | imhentai |
  hentaienvy | hentaifox (live counts appended to option labels when cheap,
  e.g. "nhentai (800)"). Keyboard-friendly, one permanent row, trivial to
  render even at 10k+ rows — plays clean with 68's windowed list. No chip
  row, no grouped sections. Builds with 65 (rename) as one header unit.
  **Landed 2026-09-26 (3.10.4 / FF 1.4.4)** after the owner's go-ahead:
  `#nhdwBmSiteFilter` in the header, counts as option labels, a "showing X of
  Y" line (hidden for All), a self-explaining filtered-empty note, the choice
  remembered in `chrome.storage.sync.bookmarkSiteFilter` (read on every open;
  corrupt values degrade to All), and filtered Select all/none sending
  `{bookmarkSelect, ids:[visible composite keys]}`. Red-first: 5 new cases in
  `test/bookmark-queue.test.js` + phases 8a–8d in `e2e-bookmark-panel.js`
  (both trees, byte-identical).

- [x] **67. On-page cart — confirmed: badge + expandable mini-cart.**
  Elaboration 1 closed 2026-09-24 (owner chose **B**). Compact count chip
  docked next to our existing Select floating bar (same screen real estate —
  must not stack or occlude; shared positioning rules, fragile);
  click expands into the same drawer contents cin-style (count, compact
  title rows, bulk clear / open manager). Live mirror of the persistent
  bookmark store; text-first, thumbnails only if 69 opts them in for that
  view. Side panel remains the full Bookmark tab. Not floating-drawer (A)
  and not idle-fade hybrid (C).

- [x] **68. Bookmark list load management + already-downloaded marks — DONE 2026-09-26 (3.10.5 / FF 1.4.5).**
  Title search box; filter by tag / artist / date; combined queries. Target
  scale: tens of thousands of rows without jank — windowed rendering or
  equivalent required (cap raise for `MAX_BOOKMARK_ITEMS` is a separate
  owner decision, not implied). **Owner free-text note:** batch download of
  "that list" on Bookmark — with or without search/filter active — must show
  an **already-downloaded** indicator (green checkmark per title for
  simplicity, or group differently) so re-downloads are obvious before you
  run the batch. **Green check only on true success** — never mark a row
  that failed midway as done.
  **Landed 2026-09-26 (3.10.5 / FF 1.4.5), owner-directed best-effort** — no
  spec pass, so the assumed defaults are recorded in `IMPROVEMENT_BACKLOG.md`.
  The list header gained `#nhdwBmSearch` (title, id and tags; every typed word
  must match), `#nhdwBmStatusFilter` (any · not downloaded · ticked · done ·
  failed · downloading) and `#nhdwBmDateFilter` (today · last 7 days · last 30
  days · older), all composing with item 66's site select as **one view** —
  the stored list is never rewritten and the counts line stays whole-list.
  Rendering is windowed: 200 rows (`BOOKMARK_PAGE_SIZE`) plus a full-width
  **Show more (N of M)** control, so the DOM stays small at tens of thousands
  of rows; `MAX_BOOKMARK_ITEMS` was **not** raised (explicitly a separate owner
  decision). The already-downloaded mark is a green ✓ whose tooltip is the
  recorded filename, drawn from the download history by site-aware composite
  key and **never** from `item.status` — a row that merely claims "done" is not
  marked, and a row whose retry failed after an earlier success keeps its mark
  because the artifact is still on disk. A `#nhdwBmHistoryInfo` counter ("N
  already downloaded") sits beside the "showing X of Y" line, and the Download
  button's tooltip says how many of the rows on screen are already on disk
  *before* the batch runs. `bookmarkQueue.ts` learned the optional `tags[]`
  (normalized: strings only, trimmed, deduped) that the search reads. **Select
  all / Select none follow the whole query** (composite keys of every matching
  row; `{all:true}` only when nothing is filtered). Pure helpers in
  `src/utils/bookmarkFilters.ts`. The query is deliberately **not** persisted —
  a forgotten search that hides rows is a nastier surprise than retyping one —
  while the site select keeps its own remembered value.

- [x] **69. Thumbnail opt-in + GC — confirmed: viewport-lazy + garbage collection (fragile).**
  Elaboration 3 closed 2026-09-24 (owner custom). **Never persisted**
  (display-only, site CDN). Load-thumbnails for a view; rows lazy-load via
  IntersectionObserver (~30 concurrent, pause during fast scroll).
  **GC trigger: both** — distance drop while scrolling (N viewports away
  from a loaded thumb) **plus** idle-interval sweep (~15–30s) of anything
  not in viewport; **purge all** when panel closes or owner switches site
  group (dropdown 66); on **cross-site search/filter** results (owner's
  dedupe / batch-download prep flow) keep timer/distance GC active.
  Text-only remains the resting state.

- [x] **70. Live-session auto-fetch (phase 2 of 61) — DONE 2026-09-26 (3.10.5 / FF 1.4.5).**
  Port the twitter-batch-download *ideas* (shallow read of what the tab
  already rendered; MutationObserver harvest so rows aren't lost; run-token
  Stop; optional auto-scroll) onto these six sites' listing/DOM. Infinite
  scroll and "must survive reload" flows live here. Separate spec pass when
  v1 range fetch has real-browser data — **landed best-effort while that data
  is still missing** (owner's call), so the defaults above are the ones to
  re-open if the real-browser pass wants different bounds.
  **Landed 2026-09-26 (3.10.5 / FF 1.4.5), owner-directed best-effort** (the
  spec pass the item asked for is still welcome; the assumed bounds are listed
  in `IMPROVEMENT_BACKLOG.md`). The floating bar gained `#nhdw-harvest`
  (**Harvest** → **Stop harvest**), `#nhdw-harvest-scroll` ("Scroll for me",
  remembered in `chrome.storage.sync.bookmarkHarvestAutoScroll`) and
  `#nhdw-harvest-status` ("N collected", plus "· stopped", "· reached the end
  of the page", "· item limit reached", "· stopped at the scroll limit"). A run
  reads what the tab has already rendered (`findCards()`), dedupes by composite
  key in page order, ticks the cards into the same shared selection the bar
  downloads, and keeps collecting through the existing MutationObserver while
  it is live — so a card an infinite-scroll site renders after the click is not
  lost. Auto-scroll is bounded (700 ms rounds, 40 rounds, 2000 items) and stops
  itself at the page bottom; **Stop** is authoritative through a run token, and
  a stopped run never resumes. The harvest persists to
  `chrome.storage.local.listHarvest` as an **always-inactive** copy and is
  merged back into the selection on the next load — filtered to this page's
  site, by composite key, without duplicates (the merge order is the harvest's
  own, because `allIds` is the download order). Pure core in
  `src/utils/listHarvest.ts`.

- [x] **71. Panel list actions vs on-page Select — DONE 2026-09-26 (3.10.3 / FF 1.4.3).**
  On listing pages where on-page Select + Select-all exist, the panel's
  redundant "Download all (N pages)" multi-page entry is **demoted or
  replaced** by a pointer to the range block (61) + on-page selection.
  Owner intent confirmed; exact UI (hide vs collapse into range block)
  decided when 61+63 are real. Landed as: item 61 had already removed the
  blanket entry, so nothing needed demoting — the list now carries the pointer
  (`#selectionPointer`) and the List-mode hint names the range block. Red-first:
  `test/panel-list-actions.test.js` (2 red) plus 2 assertions in `e2e-popup`'s
  listing phase (`FAIL: the list must point at the shared on-page selection`).
  The same pass verified §E and found the guard-identity defect (2 more red
  tests, fixed) — see the banner and the backlog log.

- [x] **72. Cross-mirror fallback for mirror-site galleries — DONE 2026-10-17 (Chrome 3.13.0 / Firefox 1.5.0).**
  When a mirror-site gallery's own image mirrors all fail validation
  (a throttle, a challenge), the download continues from a sibling
  site. Two mechanisms, one setting (`mirrorFallback`, default ON,
  Settings + panel opt-out, reactive/passive so ON by the owner's
  default rule): **token host-swap** for imhentai↔hentaienvy (they
  share the `/033/<token>/` content store with disjoint gallery-id
  spaces — same path, other hosts, never an id lookup) and
  **title-match** for hentaiera (separate backend — search the
  sibling, normalize + score titles, require ≥ 0.9 containment,
  verify page count, then switch). Chains (owner-recorded orders):
  imh→(envy, era), envy→(era, imh), era→(envy, imh); nhentai /
  hentaifox / hitomi have none. Fetch-side/adapter-layer only —
  queue, job, bookmark and history mechanics untouched; one job is
  still one site; the composite `<site>:<id>` identity is preserved
  through a switch and history records only full success. Pure core
  in `src/utils/mirrorFallback.ts` (chains, search-URL builder,
  title normalize/score, per-site search-result parsers, match
  picker); `getFallbackImageUrls?` on the adapter contract carries
  the token-swap URLs. 23 new unit tests (`test/mirror-fallback.test.js`,
  both trees) + Downloader integration cases; e2e raw-mode attempt
  count re-pinned (canonical-only stays the raw contract — the
  sibling URLs are tried after it). Live-chain verification on real
  throttled galleries is an owner-only pass (no sandbox egress).

- [x] **73. Title-match search robustness (imh/era wording) — DONE 2026-10-17 (Chrome 3.14.0 / FF 1.6.0).**
  Search URL shapes were already done and capture-verified
  (`/search/?key=` on all three network sites). The wording
  ladder now climbs per sibling: (1) raw pretty title, (2)
  normalized title, (3) the strongest tag term (artist >
  group/character > any non-language tag) — each rung tried
  only when the previous search parses to zero usable cards.
  The three mirror adapters now extract typed tags from their
  gallery pages (imh `ul.galleries_info`, era tag buttons,
  envy `hnv-gallery-tag` links; language tags dropped), so
  rung 3 has a query. Red-first: 11 new tests (ladder units,
  tag parsing on real-capture markup, Downloader rung-2 and
  rung-3 rescues, honest exhaustion).

- [x] **74. Settings reminder — which pipeline "Download" runs
  — DONE 2026-10-17 (Chrome 3.14.0 / FF 1.6.0).** Copy-only:
  a "Quality note" under the format control on the options
  page and a "Download quality" section in the panel Settings
  — downloads fetch the reading-mode/source images (original
  resolution, original format); the sites' own download
  button (lite/low-res) is deliberately not used.

- [x] **75. Embedded-UI "Download lite" / "Download source"
  buttons — DECIDED AGAINST 2026-10-17 (owner pick).**
  Strategy A stays the only pipeline: the lite (zip-button)
  variant is inferior per the owner's own same-title
  sampling (hitomi webp ~1–5% smaller, hentaifox largest
  deviation) and zip endpoints are deliberately not
  hammered. No buttons built.

#### Blocked (record here the moment a site cannot support an item)

_(format: `item · site · architecture reason · capture reference`)_

- **63 · scope note (2026-09-25):** the panel **listing view**
  (`src/preview/getGalleries.ts` + `src/content/getGalleries.ts`) is
  nhentai-shaped and is **NOT** part of item 63. Item 63 is strictly the
  on-page card controls + the manifest listing-host `content_scripts` block.
  If a multi-site panel listing view is wanted later, that's a separate item
  (candidate 70 territory) — do not silently fold it into 63.
- **63 · hitomi (evidence secured, not blocked):** hitomi listing cards are
  JS-rendered (no markup in the homepage capture), so the hitomi row in
  `list-cards.test.js` was derived from a **live fetch** of
  `hitomi.la/search.html` (block = `.gallery-content` child, title `h1 a`,
  pretty URL `/<type>/<slug>-<id>.html`, cover `img[data-src]`) + `getGalleryId`
  (already handles these URLs). **Flag for the debug-review:** the hitomi
  card row is the only one without a captured sample — verify the block
  boundary + id parse against a real listing in a browser pass.

---

### 42/58. Real-browser + Android device passes, then signing — **owner-only, top of the queue**

The only unverifiable-here claims left. Chrome: the Bookmark-tab checklist, the
naming-guard probes (0A–0E), list-mode/formats steps and the new PR #48 items
(per-row Cancel mid-batch + retry-after-cancel, late-cancel done guard, real
OPFS streaming on a large gallery). Firefox desktop pass + Android matrix,
then `npm run sign:firefox` (AMO keys via env). **Full step-by-step checklists:
`SESSION_HANDOFF.md` → "Required real-browser verification".** `npm run
test:browser` has never run in any agent sandbox.

  **Added by items 62/63/64 (2026-09-25).** Offline harnesses cover the
  *contract* of the new controls; the real-browser pass still has to confirm:
  (1) card controls + Select all on a REAL listing of each of the five new
  sites (the hitomi row is the only one with no captured sample — verify the
  `.gallery-content` block boundary and the id parse there first);
  (2) a hentaifox/imhentai/hentaienvy/hentaiera/hitomi card **Download** really
  fetches through that site's adapter (job carries `site`); (3) the gallery
  page's **Save offline** button lands in the site's own button row and is
  visually distinct from the site's Download; (4) the panel's **Save offline**
  click (the handler itself is only reachable from a bootstrapped preview, so
  it is NOT covered offline); (5) a selection surviving same-site navigation
  and being dropped across sites (`allIdsSite`).

  **Added by items 68/70 (2026-09-26).** The Bookmark-tab checklist grows:
  type into the search box on a real 1000+-row list (typing stays responsive;
  the window stays 200 rows and **Show more** grows it), confirm the ✓ appears
  only where the file is really on disk (delete one → the mark is gone on the
  next open, while a "done" row with no history record is never marked), and
  that **Select all** under a search downloads exactly the searched rows. On a
  real listing: **Harvest** on a site with infinite scroll (cards appended
  while scrolling are collected exactly once), the **Scroll for me** box's
  remembered state, **Stop** mid-run, and a reload after a harvest (collected
  titles still ticked, nothing duplicated, the run does not restart itself).
  **On Firefox Android at ~360px**, check the Bookmark drawer's search/selects
  while the keyboard is open, and verify every wrapped floating-bar action
  (especially **Stop harvest** and **Select all**) is visible, scrollable and
  tappable without horizontal clipping; repeat on a second site and after a
  device/browser restart. Confirm `downloads.search` reports a deleted file as
  missing on Android (not just in the offline mock). Record actual device,
  Firefox version, site URL, and pass/fail for each; no observation here yet.

### 40. Popup harness does not bootstrap a listing page — DONE 2026-09-26 (test-only)

**Landed.** `scripts/e2e-popup.js` (both trees) now carries the two stubs the
item called for — the panel's `js/getGalleries.js` injection is answered by an
armed listing payload (the content script's role), and `executeInTab` answers
`readGalleryFromTab`'s `_gallery` poll from the tab's own page — plus four
phases that drive the REAL chains instead of hand-delivering messages: a
listing tab URL → bootstrap → injection → listing view (rows, count, range
block), a gallery tab URL → preview from the tab's metadata, the panel's
**Save offline** click → one list-mode job (format/template/folder from the
list-mode keys, `separate: true`, the active tabId, the queued notice), and the
already-downloaded prompt (declining sends nothing; accepting forces exactly
that id). A documented `settleStaleTabRead()` step first lets the item-60 wash
phase's pending tab read finish (~2.8s of five polls) so a late paint cannot
stomp on the assertions. Red evidence is mutation-based (see the banner): the
item adds coverage, so the proof is that breaking the production paths makes
the new phases fail with precise messages.

**Scope note (recorded, not done):** the panel's listing **Download selected**
click, the PDF-merge warning path and the similar-galleries panel are still
only covered by the content-script harnesses; the two stubs above are the
capability they need, so each is now a small follow-up rather than "a real
piece of work".

### Pending on the OWNER (nothing here is scheduled until they act)

- [ ] **⏳ Strategy C go-ahead (item 50 follow-up).** Chosen and recorded, but
      execution waits for the owner's explicit confirmation (other projects
      running). The owner's own live-testing note already leans Strategy A
      (reader-mode pages won the quality comparison; mirror zips were
      byte-identical), but C is the recorded decision path. A/B/C descriptions:
      `MULTISITE_V4_PLAN.md` §3.
- [ ] **⏳ Site #7 pick.** The 2026-09-24 owner-directed swap landed:
      `new domain candidate` on main now carries the reference roster
      (Tier 1: asmhentai, e-hentai, pururin, simply-hentai, myreadingmanga,
      nhentai.com; Tier 2 boorus), matching `CANDIDATE_SITES.md` §2/§3 1:1 —
      no double entries. The chapter-based webtoon/manhwa picks (tailspace,
      mangak.io, omegascans) swapped to the desktop archiver project. When
      the owner picks one: capture per `CAPTURE_GUIDE.md` (one sanitized HAR,
      or gallery+reader **and listing-page** HTML and 3 image URLs — the
      listing sample is required since item 63), then implement against
      `ADAPTER_WIRING_PLAN.md` §1/§3/§4/§6.
- [ ] **Cross-mirror fallback chains** from the owner's live-testing note
      (throttle-route imhentai↔hentaienvy via the shared `/033/<token>/` store
      by host swap — never by id; hentaiera→hentaienvy→imhentai and
      hentaiera-first chains by title match): deliberately deferred (owner's
      2026-09-15 call: one site at a time, no cross-mirror fallback yet).
      Recorded in `MULTISITE_V4_PLAN.md` §2.2 so it is not re-derived.

---

## Done (one line each — details in `IMPROVEMENT_BACKLOG.md` session logs)

- **Item 72 — cross-mirror fallback (2026-10-17, Chrome 3.13.0 / Firefox 1.5.0):** mirror-site galleries whose own image mirrors all fail validation continue from a sibling site — hentaienvy by token host-swap (shared `/033/` store), hentaiera by title match (≥ 0.9 containment + page-count check), chains imh→(envy|era), envy→(era|imh), era→(envy|imh); reactive, default ON, Settings/panel opt-out; `src/utils/mirrorFallback.ts` + `getFallbackImageUrls?` adapter hook; 23 unit tests both trees, e2e re-pinned; live-chain check is owner-only.
- **Theme layer — ASSET_PLAN families 2/3/4/6 (2026-10-14, 3.12.0):** one
  `css/theme.css` (15 tokens + element primitives, 4.6 KB), `style.css` value
  swaps only (39 colour literals → 3, every `#htmlDark` pair removed), seated
  browser tabs, one primary per surface, status chips, options page linked.
  `test/theme-budget.test.js` enforces the style budget and measures AA
  contrast; specimen + walls in `Preview/logo-lab/theme-*`. Options page in
  dark mode too, and the side-panel dark-mode re-bootstrap throw
  (`getElementById('htmlLight')!` on the second pass) fixed red-first
  (e2e-popup phase 12). Family 5 (`content.css`) built the same way —
  mirrored `--nhdw-*` tokens, value swaps, selected-card outline — over the
  dummy-host specimen, which also caught the never-hidden "Include already
  downloaded" row and the bar overflowing narrow windows. Pre-merge review
  found the same one-way rename in the Firefox drawer (`src/preview/
  preview.ts`) — ported the fix red-first (FF e2e-popup phase 16), Firefox
  **1.4.7**; and a tab focus ring half-covered by the active tab's fill
  (`.popupTab:focus-visible { z-index: 1 }`). Still open per the docs
  audit: Firefox theme parity, ghost-wing watermark, optional tab glyphs,
  busy state — list in the `IMPROVEMENT_BACKLOG.md` 2026-10-14 log.

- **Item 40 — the popup harness bootstraps a listing page (2026-09-26):** the
  two missing stubs (`js/getGalleries.js` injection answered, `executeInTab`
  answering the `_gallery` poll) plus phases 11a–11d / 15a–15d, which drive the
  listing bootstrap, the gallery preview from the tab, the panel's **Save
  offline** job payload and the already-downloaded prompt — the handler that
  had no offline coverage. Test-only: no version bump, no release re-sync.
  Proof is mutation-based (four mutations, both trees). Chrome 601 / FF 634
  unit, e2e exit 0 (+4 phases each), FF lint unchanged (32 warnings).

- **Item 66 — Bookmark-tab per-site filter (2026-09-26):** one permanent
  `<select>` in the list header (`#nhdwBmSiteFilter`): All sites | nhentai |
  hitomi | hentaiera | imhentai | hentaienvy | hentaifox, live counts in the
  labels, remembered in `chrome.storage.sync` and restored on every open. The
  filter is a **view** — the stored list and the `N bookmarked · N selected ·
  N done` line stay whole, with "showing X of Y" beside the select — and
  filtered Select all/none send the visible rows' **composite keys**
  (`{bookmarkSelect, ids:[…]}`) rather than `{all:true}`, so off-screen rows
  are never ticked. New helpers in `bookmarkQueue.ts` (canonical site list,
  counts, filter, tolerant normalizer, selection keys). Red-first: 5 unit
  cases + 4 harness phases; Chrome 601 / FF 634 unit, e2e green, FF lint
  unchanged (32 warnings), release re-synced. Chrome 3.10.4 / FF 1.4.4.

- **Item 71 — panel list actions vs on-page Select (2026-09-26):** the blanket
  entry was already retired by item 61, so the list now points at what replaced
  it (`#selectionPointer`: rows and cards are one selection, other pages via
  the range block) and the List-mode hint names the range block. Guard fix
  found while verifying §E: a recorded **bare** id is the default site's
  record, never the job's — before it, a legacy nhentai record could mask a
  same-numbered gallery on another site and skip the download. New coverage:
  `test/panel-list-actions.test.js`, 2 `e2e-popup` phase-10 assertions, 2
  `batch-pipeline` cases. Chrome 3.10.3 / FF 1.4.3, 596/629 unit, e2e green,
  FF lint unchanged.

- **Item 65 — Queue tab → Bookmark tab (2026-09-26):** the panel's third tab is
  labelled **Bookmark**; the card tooltip, the auto-capture hint, the
  side-panel launcher, the no-side-panel fallback notice and both bookmark
  tooltips follow. UI-only: `bookmarkQueue`, `#tabQueue` / `#queuePane`,
  message actions and the export format untouched. New
  `test/tab-labels.test.js` in both trees (red before the rename: the tab read
  "Queue" and four copy strings said "Queue"); Chrome 591 / FF 624 unit, e2e
  green both trees, FF lint unchanged. Chrome 3.10.2 / FF 1.4.2.

- **PR #50 review pass (2026-09-26):** three defects in the merged 3.10.0 work,
  each fixed under a test that failed on the pre-fix build — the listing-only
  guard is now the production path in `findCards()` (gallery/reader pages
  decorate nothing, bar hidden there); the bar's `allIdsSite` read requests the
  key (a foreign selection can no longer appear selected); the legacy nhentai
  caption checkbox is gated to nhentai. New `e2e-list-controls` phases
  (gallery page, foreign site) + an `e2e-content` hentaifox phase, both trees;
  Chrome 3.10.1 / FF 1.4.1.

- **62/63/64 — per-site card controls, Smart Download, Select all (2026-09-25,
  this session):** real `listCards.ts` per-site selector table + site-aware
  `findCards`/history/bookmark/job identity; listing-host `content_scripts`
  block for the five non-nhentai sites; **Save offline** in the panel preview
  and beside every gallery page's Bookmark (Alt = open the existing form);
  **Select all** in the floating bar with the bar visible whenever cards
  exist; gallery-page **Select** feeding the shared `allIds`, now wiped per
  site (`allIdsSite`). Chrome 587 / FF 620 unit, all offline e2e green
  (`e2e-list-controls` +27 PASS, `e2e-title-bookmark` 146 → 263 checks).

- **Item 59 ported from Firefox into Chrome (2026-09-25, review finding):**
  `listSettings.readListSettings()`, `options.ts`, `popupSettings.ts` and
  `listControls.ts` now request the optional `listFormat` key explicitly, so a
  saved list format is honoured instead of silently inheriting the single-title
  one. The Chrome unit fixture was a whole-store merge mock (it returned
  unrequested keys) — that is what hid the defect; replaced with the shared
  key-scoped `scripts/test-support/storage.js` + 36-case matrix, both trees.

- **Shared-writer cleanup regression (2026-09-24, this session):** merged-batch
  `Downloader.catch` no longer wipes the shared `StreamingZipWriter`
  (gate: `downloadName !== null`); dead `cancel()` / `JSZip` require /
  unused import removed; red-first unit + e2e phase; Chrome 521 / FF 597.

- **39/45/51 (2026-09-24, PR #48):** empty-token filename cleanup ·
  per-row Cancel of in-flight downloads · constant-memory streaming ZIP writer
  (OPFS + memory fallback). Review pass fixed 8 defects (Firefox UI parity,
  cancel-mark lifecycle, composite cancel identity, done-row guard, OPFS
  delayed-unlink + orphan sweep, channel hygiene, stale READMEs, DEFLATE
  honesty). Chrome 519 / Firefox 595 units; e2e 143/175 PASS; CI green.
- **48 (2026-09-23, PR #47):** per-site jobs — a `site:id` queue row is
  downloadable; mixed selections split one job per site; per-adapter metadata
  resolution; bare-id file names; composite history/retry keys.
- **43/44/52/41 (2026-09-23, PR #47):** panel + similar-row bookmark toggles ·
  drag-reorder (order = download order) · queue+history JSON export/import
  (union, local wins, never deletes) · `isCanonicalTemplate()` odd-separator gate.
- **Bookmark icon + gallery-page Bookmark button (2026-09-23, 3.9.0/FF 1.3.0):**
  SVG bookmark on cards; blue Bookmark button on all six sites' gallery pages.
- **Hitomi resolver rewrite (2026-11-24):** the 09-22 resolver never fetched
  `gg.js` and built an old URL layout, and the rendered gallery page carries no
  page list, so hitomi downloads could not work. Now: metadata from
  `ltn…/galleries/{id}.js` (id-checked); `gg.js` read as text (never executed),
  cached 10 min, last good copy kept on a failed refresh, refused if its shape
  changes; page URL `{a|w}{1+m(g)}.gold-usergeneratedcontent.net/{b}{g}/{hash}.{avif|webp}`
  (reproduces 4/4 captured requests) with the sibling server as fallback;
  pages fetched from the open hitomi tab without credentials (the servers send
  `ACAO: *`), worker relay re-checks the URL; raw mode fetches + validates then
  saves the bytes; ZIP is the default like the other sites. Follow-up the same
  day: a declarativeNetRequest session rule (`background/siteHeaderRules.ts`,
  permission `declarativeNetRequestWithHostAccess`, no install warning) adds
  `Referer: https://hitomi.la/` + `Origin: https://hitomi.la` to the
  extension's OWN requests to `gold-usergeneratedcontent.net` only (initiator =
  extension id; user browsing untouched; Chromium applies a rule to its own
  extension's requests and treats the extension origin as permitted), so
  hitomi works from any tab or none; the in-tab fetch now only runs in a
  hitomi.la tab; galleries with `blocked: 1` stop with "This gallery is blocked
  on Hitomi". Live check pending (Owner/live list).
- **49/50/53 (2026-09-22/23, 3.9.0/FF 1.3.0):** hitomi adapter (`gg.js`
  dynamic resolver, default raw) + mirror-network adapters (hentaiera,
  imhentai, hentaienvy) + hentaifox — all six sites shipping.
- **47 (2026-09-14, 3.8.0):** composite `(site,id)` keys everywhere; `cin.*`
  viewer-mirror paste shapes pinned.
- **59 (2026-09-21, Firefox-scoped):** saved list-format reads fixed across
  the three shared readers (explicit optional-key request, no ZIP default,
  inheritance intact; 36-case matrix).
- **Dependency maintenance (2026-09-21):** Mocha 12.0.2 both trees; web-ext
  10.6.0 + scoped addons-linter override (FF); audits 16→0 / 5→0; two honest
  upstream warnings remain (`DEPENDENCY_MAINTENANCE.md`).
- **38 (2026-09-21, Firefox-scoped):** options-page offline harness (33 tests)
  + narrow `options.ts` regression fixes.
- **56/57 (2026-09-20, FF 1.2.0):** website-embedded UI — header invoker +
  settings/queue drawer on nhentai; popup demoted to fallback (Download tab
  kept); PR #44 review fixes (source-tab context, renderer CSS, drawer
  lifecycle).
- **46/37/55/54 (2026-09-19, FF 1.0.0/1.1.0):** Android snapshot; parity
  elevation rebase (Firefox = Chrome src + audited delta); Firefox panel harness.
- **3.7.0 (2026-09-08):** bookmark queue (Queue tab, ☆ on cards, paste box,
  dock, auto-capture off-by-default); six-defect self-review.
- **3.6.0–3.6.4 (2026-09-04/05):** named failures + Retry failed; raw
  completion tracking; `[object Object]` sweeps; shared batch pipeline;
  one format decision per job; review items 28–36 closed.
- **3.5.0 (2026-09-04):** download history, verify-then-redownload, merged
  warn-first naming (`_DDMMYYYY`, `_partN`).
- **3.4.0/3.4.1 (2026-09-03/04):** list-mode parity (four formats everywhere,
  separate/batch, list template, folder wrap), side panel, in-page card
  controls; filename-guard listener lifetime (reference-counted).

---

## Harness notes that will cost you a round if you miss them

- **CI runs Node 22; the agent sandbox often runs Node 20.** Node 21+ has a
  getter-only global `navigator` — stub via `Object.defineProperty`, never
  plain assignment (this broke CI once: OPFS sink tests). **Mocha's exit code
  is its failure count** ("exit code 3" = 3 failing tests). Check-run
  annotations + jobs/steps APIs are readable from the sandbox; raw log
  downloads are not.
- **Bare `npx mocha test/x.test.js` uses a stale `build/test/`.** Only
  `npm test` runs `build:test` first — a brand-new export looks "not a
  function" purely because `tsc` never re-ran.
- **A new `test/*.test.js` must be appended to the explicit mocha list in
  `package.json`'s `test` script** (both trees), or it silently runs nothing.
- **`npm run test:e2e` is 8 scripts (Chrome) / 12 (Firefox), each with its own
  hand-rolled DOM/chrome stub.** Read the header of the one you edit — the stub
  traps in `scripts/e2e-popup.js` each cost a debugging round when written.
  Storage stubs must be key-scoped and async (a whole-store merge mock once hid
  the item-59 defect).
- **`js/` is committed, not ignored.** After any `npm run build`, run the
  generated bundles stay in the ONE loadable Chrome folder. For a clean
  distributable ZIP run `npm run package:chrome`; `test/package-chrome.test.js`
  checks the runtime-only archive and `test/manifest.test.js` rejects a second
  tracked Chrome runtime.
- **`node_modules` does not persist between sessions** — `npm install` first
  in whichever tree you touch.
- **Captures are sanitized working-tree files.** Do not resurrect original
  titles from git history into any file an agent will read (content filters
  hard-stop on them); when adding a NEW capture, sanitize it the same way
  first (dummy titles/artists/tags, strip ad blocks, keep website naming
  schemes) — the pattern lives in the 2026-09-24 backlog log.
