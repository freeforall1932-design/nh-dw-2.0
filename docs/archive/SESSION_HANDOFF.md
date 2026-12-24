# Current Session Handoff — nh-dw-2.0

## Latest State (2026-12-03, Branch `arena/0c808536-nh-dw-2-0`, Base `main @ 4aadb849`)

**Status:** PR #59 merged (`main @ 4aadb849`) + **Phase 12a (`Hitomi-Downloader` research & `hitomiBridge.ts` + `Import Hitomi history`)** + **Librarian Companion Full-Metadata Export (`<root>/library/<site>.full.jsonl` via `fullCatalogExport.ts`, `Settings -> Export librarian .full.jsonl`, and `tools/indexer/export-full.js`) completed and verified green (`1,045` tests passing)**.

### 1. What Shipped on `arena/0c808536-nh-dw-2-0` (Post-PR #59)
- **Phase 12a — Unheld & Executed `Hitomi-Downloader` Research + Adapter Seam (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §7.3):**
  - Inspected `https://github.com/freeforall1932-design/Hitomi-Downloader` (`main @ 15ddfe53`, PR #1 merged; `python3 exe-reference/source_map.py --check` passed) across `src/extractor/*.py` (72 modules), `exe-reference/{README,DOWNLOAD-FLOW,READABLE}.md`, `SHA256SUMS`, `stable-payload.tsv`, and `test-payload.tsv`.
  - Verified that the `2026-11-15` **Test** build (CPython 3.12 + PySide6, `89` `extractor.*` modules) adds a headless CLI (`hitomi_cli.main` → `cli_session.Session.run_task` → `hitomi_downloader.download_hitomi`) and an expanded HTTP/event server (`hitomi_server.{api,events,webkeys}` + `hitomi_server/static/docs.html`) plus `curl_cffi` and `comic_info`.
  - Chose **Architecture A** (C# `Nhdw.Desktop.exe` WebView2 UI + `Hitomi-Downloader` Test-build sidecar via loopback `hitomi_server.api` / `hitomi_cli` `ArgumentList` + `.hds` JSONL history hook).
  - Shipped `NHDW_Extension_v3.0.0/src/library/hitomiBridge.ts` (`test/hitomi-bridge.test.js`) and wired **`Settings -> Backups -> Import Hitomi history`** into `library.html`, `src/library/backupIO.ts`, and `src/library/library.ts` (`test/library-ui.test.js`).
- **Shipped Companion Full-Metadata Export (`<root>/library/<site>.full.jsonl`) & `<site>.vecs.jsonl` Coexistence (Issue #61 / `koboldcpp` PR #3):**
  - Built `NHDW_Extension_v3.0.0/src/library/fullCatalogExport.ts` + `src/library/libraryStore.ts` (`saveFullCatalogFile` stage-then-promote `.tmp` → final; `isCatalogIndexFileName` in `loadAllIndexes()` parses `<site>.jsonl` and skips `<site>.full.jsonl`, librarian-owned `<site>.vecs.jsonl`, and `*.tmp`; `deleteIndexFile` cleans up companion `.full.jsonl` / `.vecs.jsonl` / `.tmp`), live UI trigger **`Settings -> Index import -> Export librarian .full.jsonl`** (`library.html`, `src/library/library.ts` + auto-refresh on index import / watch refresh), and Node CLI **`tools/indexer/export-full.js`** (`--library-dir <root>` / `--in <site.jsonl[.gz]> [--cards <job.cards.jsonl>]`, plus `crawl.js --finish --full` & `hitomi-crawl.js --full`).
  - Verified against `koboldcpp`'s `library-app/NHDW_HANDOFF.md` (Issue #61) and `librarian.py` (`key === "<site>:<id>"`, `thumb_path === "thumbs/<sha256(cover_url)>"`, exact `_meta: { schema: 1, kind: "full", site, count }`, and `indexFormat.ts` `_meta.kind` guard).

### 1b. Previously Shipped in PR #59 (`main @ 4aadb849`, Verified Green Offline)
- **Fixed 8 `library.html` / `src/library/*` bugs + extended CSS budget gate (red-first via `test/library-ui.test.js` & `test/theme-budget.test.js`):**
  1. `wireRail()` (`src/library/library.ts`): `"main > section[data-name]"` → `"#libraryContent > section[data-name]"` (restores rail button clicks + `library.html#queue` direct landing).
  2. `renderResults()` (`src/library/library.ts`): `more.hidden = refs.length > shownCount` → `more.hidden = refs.length <= shownCount`.
  3. `refreshWatch()` (`src/library/watchRefresh.ts`) & `refreshOneWatch()` (`src/library/library.ts`): wired browser `fetch` into Watch Refresh (`globalThis.fetch` fallback + `stopped: true` when unavailable) — previously every Watch Refresh in `library.html` failed immediately with `"no fetch implementation available in this context"`.
  4. `renderVisited()` & `queueDownloadSelection()` (`src/library/library.ts`): fixed 3 reversed `composeGalleryKey(id, site)` calls that emitted `"<id>:<site>"`, fixing History one-click Bookmark and Queue `"include already downloaded"` forced re-downloads.
  5. `buildBookmarkRow()` (`src/library/queueRows.ts`) & `queueRowDeps.reorder` (`src/library/library.ts`): replaced bare `item.id` with composite `toGalleryKey(item.id, item.site)` for row select, remove (`×`), and drag-reorder across non-`nhentai` sites.
  6. `renderChips()`, `boot()`, & `wireBackups()` (`src/library/library.ts`): reset `shownCount = WINDOW_STEP` on tag-chip click; replaced unescaped `location.hash` `querySelector` string interpolation with safe dataset lookup; reloaded watches, dead marks, and history marks immediately after backup import and on `DEAD_MARKS_STORAGE` updates.
  7. `test/theme-budget.test.js`: extended style-budget hex-literal & stylesheet-order assertions to `library.html`, `css/library.css`, and `css/queueRows.css`.
- **Authored Phases 7–12 Plan & Skills Intake (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §1–§8):** includes KoboldCpp Colab Vision-not-OCR design, Mihon `Sources` + `.pack` sample slices (`1-5`/`6-10`/`1-10`), multi-drive `D:`/`E:` offline skip + reconnect duplicate reconciler, C# WebView2 `.exe` architecture, `Hitomi-Downloader` repo research instructions, and owner skill-repo mapping (`skills-repo`, `skills`, `dionysus`, `rea-fork`).
- **Rebuilt & Verified:** `npm run build` (updated committed `js/library.js`), `npm test` (1,032 passing), `npm run test:smoke`, `npm run test:e2e`, and `npm run package:chrome` all exit `0`.

### 2. Standing Owner Constraints & Architecture Decisions for Next Sessions
1. **KoboldCpp Colab Backend (`freeforall1932-design/koboldcpp`, `concedo @ 91c5c0e8`):**
   - Uses Colab's **default model** (`"Gemma4 E4B Uncensored (General)"` + `mmproj-BF16.gguf`, `40960` ctx) out of the box alongside `"Library Vision 8B (Library)"` (`Qwen3-VL-8B-Instruct-abliterated-v2.Q6_K.gguf` + `mmproj-Q8_0.gguf`, `32768` ctx), while dynamically supporting any other model selected by the owner (`GET /api/extra/version` → `vision`, `embeddings`, `jinja`, `protected`).
   - **Zero `manifest.json` host-permission changes & no duplicate MV3 extension in `koboldcpp`:** `koboldcpp.py` (`L9712-L9719`) natively sends `Access-Control-Allow-Origin: <Origin>`, so `library.html` connects to `https://*.trycloudflare.com` via standard CORS `fetch` + `stream: true` SSE without violating `test/manifest.test.js`. `nh-dw-2.0` owns the MV3 extension + UI; `koboldcpp` owns the Colab server + headless `library-app/librarian.py` `.jsonl` sidecar generator.
   - **Delivered Colab-agent contract (Issue #61 / `koboldcpp` PR #3):** `CoLoadEmbeddings=True` (`snowflake-arctic-embed-s-Q4_0.gguf`), readiness poller on `127.0.0.1:5001/api/extra/version`, masked `ApiPassword` Bearer auth + `--jinja`, `<= 448px` JPEG q85 context budget (`<= 5` imgs/index, `<= 4` imgs/find, `<= 200` rerank windows, chat `system + 10` turns, `16384` ctx recommended for index/find vs `32768` for Task mode), `<root>/library/visual-tags/<site>.jsonl` VLM sidecars, and `<root>/library/<site>.vecs.jsonl` text-vector cache.
2. **True Multimodal Vision — NEVER OCR (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §1.4 & §5.2):**
   - **Explicit owner rule:** Use VLM **Vision** (`--mmproj`), **not OCR**. The model must perceive visual traits such as *"thumbnail is a kid in a sundress with white hair, colored on thumbnail only — not full color"*:
     - Infer negative tag `MUST_NOT: tag:full color` + soft-boost matching source tags (`white hair`, `sundress`, etc. when present in that source's tag dictionary, never as a hard filter since sites like `nhentai` omit hair/outfit tags).
     - Run fast local `OffscreenCanvas` HSV saturation pre-check (`cover` colored + interior sample pages `2–5` monochrome) before VLM calls.
     - Verify via Colab VLM (`<= 448px` JPEG batches of 4, `stream: true`) and persist discovered visual traits (`vtag:white hair`, `vtag:sundress`, `vtag:color-cover-mono-pages`) into `<root>/library/visual-tags/<site>.jsonl` so future offline searches hit immediately.
   - **Gemini-style Delegated `"Task"` Loop (`librarianTask.ts`):** TypeScript owns the `TaskBlackboard` state machine inside `library.html` (checkpointed to IndexedDB, ≤2.5k-token single-step prompts, OpenAI `tools` when `jinja: true` + `json_object` fallback).
3. **Offline Tag-Slice Indexing & Asset Tiers (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §3):**
   - Index targeted slices (e.g. `wholesome + vanilla + english`) to a chosen drive with selectable tiers: `title` + `tags` (always), `thumbnail` (optional, default on), and `sample images` (optional, radio presets **`1-5`** [default, prefers 3–5 opening pages], **`6-10`**, **`1-10`**) stored as single per-gallery seekable `.pack` files (`<root>/samples/<site>/<shard>/<id>__<range>.pack`) to prevent USB NTFS/exFAT tiny-file lag.
4. **Multi-Drive Storage (`D:`, `E:`, OPFS) & Reconnect Duplicate Reconciler (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §4):**
   - Unplugging `E:` must leave `D:` 100% functional with zero errors (`E:` probed via both `queryPermission` and a directory touch, marked `offline / skipped`).
   - Reconnecting `E:` deduplicates `(site, id)` in memory immediately and diffs `<D:>/library/volume-ledger.json` vs `<E:>/library/volume-ledger.json` across archives, slices, and sample packs—warning the user and offering safe user-confirmed cleanup (`Keep on E:, delete on D:` / `Keep on D:, delete on E:`, verifying `getFile().size > 0` before any deletion).
5. **Mihon-Style `Sources` Management (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §2):**
   - Direct Android `.apk`/`.dex` Mihon extensions cannot execute in MV3; instead, port Keiyoushi `lib-multisrc` theme engines (`Madara`, `MangaThemesia`, `WPComics`, `FoolSlide`) in TypeScript + JSON descriptors harvested via user-gesture `activeTab`, with an optional Suwayomi-Server / `.tachibk` bridge.
6. **Standalone Windows `.exe` in C# (`gifscythe` Sandbox Playbook) & `Hitomi-Downloader` (`Phase 12a Shipped`):**
   - **Sandbox environment truth (verified 2026-12-03, matching `freeforall1932-design/gifscythe` `csharp/README.md` & `UNIVERSAL_AGENT_CONTEXT_v4.md`):** Sandbox has `node v22.22.3`, `python3 3.11.2`, `gcc 12.2.0` (Linux), and **no `dotnet` SDK, `mingw-w64`, `wine`, or NuGet network egress**. Per `gifscythe`'s lessons (`build_qt6_local.sh` vs `csharp-spike`), avoid C/C++/Qt manual memory & 15-minute source builds; use **C# (.NET 8/9) + WebView2 (`Nhdw.Desktop`)** with automatic GC, `System.Text.Json` source-gen, `AddHostObjectToScript` mounting `library.html` directly, native `DriveInfo.GetDrives()` `D:`/`E:` hotplug, local `npm test` verification in sandbox, and `dotnet publish -r win-x64 --self-contained` on GitHub Actions `windows-latest` (workflow staged in `NHDW_Extension_v3.0.0/ci/pending-workflows/`, never `.github/workflows/**`).
   - **`Hitomi-Downloader` (`https://github.com/freeforall1932-design/Hitomi-Downloader`, `main @ 15ddfe53`) — Phase 12a Completed, Phase 12b Paired with Phase 11:** Architecture A chosen (C# `Nhdw.Desktop` + Test-build `hitomi_server.api` / `hitomi_cli` sidecar + `.hds` JSONL history hook); `src/library/hitomiBridge.ts` and `Settings -> Backups -> Import Hitomi history` are live and unit/UI-tested. Phase 12b wires live C# loopback/process execution inside `Nhdw.Desktop`.
7. **Owner Skill Repositories Mapped to Build Plan (`LIBRARIAN_AND_MULTIROOT_PLAN.md` §8):**
   - `freeforall1932-design/skills-repo` (`.claude/skills/one-skill/`): `code-craft.md` (deep-module seam TDD), `ui-craft.md` + `responsive-access.md` + `scripts/contrast-check.py` (anti-slop UI + WCAG AA checks), `secure-and-harden.md` (boundary sanitization + offline-vs-live proof honesty), `think-first.md` (additive sidecars).
   - `freeforall1932-design/skills`: `DESIGN-IT-TWICE.md`, `domain-modeling`, `diagnosing-bugs`, `code-review`.
   - `freeforall1932-design/dionysus`: `UNIVERSAL_AGENT_CONTEXT_v4.md` + `ui-behaviour-contract.md` (sandbox/CI honesty + UI state inventory) and `subprocess-engine.md` §6 (stage-then-promote `.tmp` writes, verify-before-delete on `D:`/`E:` duplicates, `ArgumentList` sidecar spawning).
   - `freeforall1932-design/rea-fork`: binary/PyInstaller/RPC/DB recon workflow for Phase 12 (`Hitomi-Downloader`).

### 3. Next Session Pickup Order
1. Run mandatory review check on `git log -1 -p` / working tree (`npm ci && npm test` in `NHDW_Extension_v3.0.0/`).
2. Execute the next chosen slice from `WORKLIST.md` (`Phase 7: Multi-Volume Storage & Reconciler` → `Phase 8: Sources Tab & Slice/Sample Pack Indexer` → `Phase 9: KoboldCpp Client & Chat` → `Phase 10: VLM Task Loop` → `Phase 11 + 12b: C# WebView2 Desktop .exe + Hitomi-Downloader Live Sidecar`).

---

**Previous state (2026-11-25, branch `arena/2943994c-nh-dw-2-0`, not yet a PR):**
commits on top of `main` (`41b1e68`), all green offline: Chrome **3.15.0**
`npm test` **875 passing / 4 pending**, `npm run build`, smoke 7, e2e **206
PASS**; Firefox **1.8.0** `npm test` **908 / 4**, build, smoke 7, `test:e2e`
exit 0 (**249 PASS**, + 1 documented full-panel SKIP), options 35/0, embedded
toolbar 11/0, web-ext lint 0 errors / 40 warnings (the 7 new ones are the
popup's usual escaped-innerHTML rendering in the Tailspace panel). Still no live
site or real browser was used.

- **Tailspace as a built-in site (owner: "like other mature completed
  website", 2026-11-25), both trees.** A `SiteAdapter` like hitomi's:
  - `src/utils/tailspaceIds.ts`: the id is the slug as ONE
    `encodeURIComponent` segment (canonical, no `:`/whitespace, so composite
    keys and the paste split hold); `isGalleryIdForSite` in `siteKeys.ts` accepts
    it for `tailspace` only.
  - `src/utils/turboStream.ts`: the decoder moved out of `routeData.ts`
    (re-exported there) plus `routerStreamFromHtml` for the SSR
    `streamController.enqueue("...")` chunks.
  - `src/parsing/tailspaceData.ts`: comic → legacy gallery record
    (`media_id` = numeric comic id, page `hash` = token, `+ ".jpeg"` when the
    server's extension is jpeg), whole-list validation, `explainTailspaceFailure`
    (every null has a sentence), `tailspacePageCountNote`, `walkTailspaceSeries`
    (injected loader, both directions, cap 200, loop-safe, reports the first
    unreadable part).
  - `src/sources/tailspaceSource.ts`: metadata URL
    `/c/<id>.data?_routes=routes%2Fpages%2Fcomic%2FComicPage`, HTML fallback,
    image URL builder with strict path regex, `fetchImagesThroughTab` +
    `getTabSiteHost "tailspace.com"`, `defaultFormat "cbz"`, image request
    context Referer-only.
  - `GallerySource.explainExtractFailure` (optional) is used by the popup
    (`message.siteReadError`) and the batch pipeline.
  - `siteHeaderRules.ts`: an empty `origin` sets Referer only. Rule 2 =
    `pics.tailspace.com`.
  - Popup: comic pages → normal Download view + page-count notice + **Series**
    column replacing Similar (`seriesIntro/Loading/List`, 300 ms pace, Download
    selected → `downloadAllDoujinshis` with resolved metadata, `separate`,
    `redownloadIds` for re-ticked recorded parts); other Tailspace pages →
    `siteOpenComic`; any failure → `siteReadError` in words.
  - Bookmarks: paste parsing for links and `tailspace:` keys, cover
    `thumbnail-2x.webp`, per-site filter entry, `TITLE_BOOKMARK_PANEL_ONLY`
    (no on-page button), tab-free enrichment in `bookmarkService.enrichBookmarks`
    (300 ms pace, the answer must be the asked comic).
  - Manifest: exactly `https://tailspace.com/*` + `https://pics.tailspace.com/*`.
    Firefox `preview.ts` asks for them in the host-grant notice only on a
    tailspace.com tab. The Firefox Full panel stays nhentai-only by design.
  - Fixed for every site: `addBookmarks` now splits pasted composite keys (they
    were silently dropped), and the paste box's **Download now** sends one job
    per site.
  - `Downloader.#imageFetchFailureMessage` has Tailspace-specific advice
    (403/503 → open the comic tab and press Download there; 404 → reload).
  - Tests: `test/tailspace.test.js` (30, both trees; fixtures
    `comic-101.html`, `comic-104.data`, `comic-missing.data` added to
    `generate.js`), `e2e-popup.js` phase 14 (Chrome) / 19 (Firefox popup),
    `e2e-worker.js` phase 0 checks both header rules,
    `e2e-bookmark-panel.js` filter list. `tsconfig.test.json` now also compiles
    `src/background/bookmarkService.ts`.
  - Open: the live check in `TAILSPACE_PLAN.md` (`.data` reachability,
    `pics.tailspace.com` CORS/referrer, logged-in comics).

- **Tailspace page-data reader (owner "Yes", 2026-11-25), both trees.**
  `src/utils/routeData.ts` (shared, byte-identical) contains a bounded,
  prototype-free turbo-stream v2 decoder for React Router 7/Remix `.data`, a
  generic finder (exactly one URL list, or nothing), and the Tailspace recipe:
  `/c/<slug>.data?_routes=routes/pages/comic/ComicPage` → `comic.pages[]`
  tokens → `pics.tailspace.com/comics/<id>/<token>.<fileType|jpg>`. Its stated
  total (`numberOfPages`) is cross-checked, and the series is walked through
  `previousComic`/`nextComic` (oldest first, cap 200). The probe tries the
  recipe before the selector and falls back to the old reader paths. After a
  scan, the Chapters page *suggests* the referrer opt-in and never ticks it.
  - Facts come from Keiyoushi `src/en/tailspace` (Apache-2.0, merged
    2026-11-01) and cofob/memesave-bot (no licence stated, facts only).
    Credited in both `THIRD_PARTY_NOTICES.txt` and the file header. No code
    copied.
  - The Keiyoushi plugin cannot run here: it is Kotlin for the Mihon Android app.
  - Fixtures are synthetic and come from the real turbo-stream 2.4.1 encoder.
    `test/fixtures/tailspace/generate.js` reproduces them byte for byte.
  - Tests: `test/route-data.test.js` (17), `scripts/e2e-route-data.js` (5,
    in `test:e2e`), plus a generic React Router case in `e2e-universal.js`.
  - Open: the live check in `TAILSPACE_PLAN.md`, covering `.data` reachability
    and `pics.tailspace.com` CORS/referrer.
- **`tools/find-site-references.js <domain>`** (root, plain Node + `gh`): two
  GitHub code searches, results grouped by repo, with each hit labelled reuse
  or facts-only by licence. Offline test: `node tools/test-find-site-references.js`.
  Run it before asking the owner for a capture.

- **Firefox catch-up (owner: "Do a catch up on Firefox all update that's been
  postponed on Firefox part").** Everything Chrome gained after the 2026-10-20
  sync (`5834582`) is now in `NHDW_Firefox_v1.0.0` via three-way merge: Hitomi
  fix, Chapters ↗ / mangak / MangaThemesia / Tailspace profiles, benchmark log,
  archive/retry hardening, theme tokens, items 68/70/71. Firefox-only choices
  (details in `FIREFOX_PARITY_PLAN.md` §2 + §13):
  - DNR initiator: Firefox matches extension requests by the
    `moz-extension://<uuid>` host, so shared `siteHeaderRules.ts` now uses
    `extensionInitiatorHost()` in BOTH trees (Chrome gets its id, unchanged
    behaviour; new Chrome unit test). Manifest + `activeTab`,
    `declarativeNetRequestWithHostAccess`; host list equals Chrome's.
  - Chapters ↗ opens `chapters.html?tab=<source tab>` (no side panel).
  - Theme: `panelRenderers.css` opens with a `#nhdwSiteUi` token mirror
    (theme.css is never injected into websites); `content.css` = Chrome bytes +
    a `FIREFOX-ONLY DELTA` drawer block; options applies Dark mode itself;
    `test/theme-budget.test.js` ported with those two exemptions.
  - Not ported: Chrome's logo-lab toolbar-icon tryout.
  - Firefox e2e harness kept its own stubs (UUID `getURL`, single
    `localStore`, `tabs.create` capture); never copy Chrome's scripts over.
  - Open: real Firefox desktop + Android pass, signing (58), a visual look at
    the token theme in the drawer/options.

- **Items 68/70/71 review changes (owner-approved, Chrome AND Firefox — the
  shared files are byte-identical in both):**
  - *Harvest end-of-page bug (item 70):* auto-scroll used to stop on the FIRST
    bottom hit, while an infinite-scroll site was still loading its next
    batch. Now `noteHarvestProgress` counts rounds at the bottom with no new
    cards and the run ends only after `HARVEST_END_IDLE_ROUNDS = 3` (~2 s);
    the status line says "waiting for the page to load more…" meanwhile.
    `HARVEST_MAX_ROUNDS` 40 → 120. Old stored states read `idleRounds` 0.
  - *Harvest merge order:* already-ticked keys stay first, harvest follows.
  - *Bookmark search (item 68):* a digits-only term matches the exact id or a
    whole number in title/tags (`250` ≠ id 12503); word terms unchanged.
  - *"done" filter → "Downloaded ✓":* follows download history (the green
    check), via the new optional `historyKeys` arg of `queryBookmarks`. The
    counts line ("N done") still counts row status — deliberately unchanged.
  - *Item 71 pointer:* numbered listings name the range block; endless
    listings name Harvest on the page.
  - Roll-back: `git revert` that commit; no storage migration is needed
    either way (new fields are optional, old readers ignore them).

- **mangak.io (`09b0136`)** — handled by the generic `Chapters ↗` tool, no
  site adapter: page lists are read from Next.js `__NEXT_DATA__`
  (`initialChapter.images`), stale data in a client-navigated tab is refused,
  and a per-site opt-in sends the browser's `strict-origin` referrer for page
  images (default stays `no-referrer`). Spec: `UNIVERSAL_CHAPTER_TOOL.md`
  "Next.js sites" + "Opt-in referrer". Open: does mangak's image CDN send CORS
  and need the referrer (WORKLIST Owner/live list).
- **doujin.io — dropped by the owner** ("delete that website candidate and
  anything related to it"). It is DRM-protected (WASM decryption + canvas);
  capturing it would be circumvention. Do not re-propose it.
- **Hitomi downloads were broken and are fixed (`8052921`, `ac1b16e`).** The
  09-22 resolver never fetched `gg.js`, built a retired URL layout, and the
  rendered gallery page has no page list (it returned a fake id/0-page record).
  Now:
  - metadata from `ltn.gold-usergeneratedcontent.net/galleries/{id}.js`,
    id-checked, in the batch pipeline and the popup;
  - `gg.js` parsed as text and never executed (`parseHitomiGg` refuses a
    changed shape), cached 10 min, last good copy kept on a failed refresh;
    page URL `https://{a|w}{1+m(g)}.gold-usergeneratedcontent.net/{b}{g}/{hash}.{avif|webp}`,
    `g = parseInt(h[-1] + h[-3:-1], 16)`; reproduces 4/4 captured requests;
    sibling server as fallback;
  - a declarativeNetRequest **session rule** (`background/siteHeaderRules.ts`,
    permission `declarativeNetRequestWithHostAccess`, no install warning) adds
    `Referer: https://hitomi.la/` + `Origin: https://hitomi.la` to the
    extension's OWN requests to that domain only (initiator = extension id),
    so hitomi works from any tab or none, like the other five sites;
  - the in-tab image fetch runs only in a hitomi.la tab, without credentials
    (the servers send `ACAO: *`); the worker relay re-checks every URL;
  - raw mode fetches + validates, then saves the bytes; `blocked: 1`
    galleries stop with "This gallery is blocked on Hitomi".
  Live checklist: WORKLIST "Hitomi live check". Firefox still has the OLD,
  broken hitomi resolver (no backport was made — see Next).
- **Next:** (1) the owner's real-browser runs — Hitomi checklist, mangak.io
  check, and the older 42/58 list below; (2) decide whether to open a PR for
  this branch; (3) a deliberate Firefox release would need the Hitomi fix
  ported (`NHDW_Firefox_v1.0.0/src/sources/hitomi*.ts` still use
  `fullPathFromHash`/`subdomainFromHash`); (4) Tailspace / DoujinDesu /
  Sasangeyou still wait on captures (`DATA_COLLECTION_GUIDE.md`).

**Previous state (2026-10-30, branch `arena/e012b75a-nh-dw-2-0`):** the owner's
approved queue is implemented and green offline. Chromium's last full run:
**778 passing / 4 pending** (`npm test`, now including
`test/chapter-support.test.js`), `npm run build`, `npm run test:smoke` and the
whole e2e suite (**196 PASS**, 0 FAIL) including both chapter harnesses
(`e2e-universal.js`, `e2e-chapter-relay.js`). No live
site and no real browser were used; that is the next step, not more code.

What landed in this pass, on top of retry + `ComicInfo.xml`:

- **Tiny/placeholder rejection.** `readImageSize` parses real headers (PNG, GIF,
  WebP VP8X/VP8/VP8L, JPEG SOF walk) and `assertUsablePage` refuses a page under
  `MIN_PAGE_DIMENSION = 128` px or with an unparsable header (`too-small` /
  `format`). Checked at fetch time **and** again before zipping, so an archive can
  no longer be padded with spacers. AVIF has no parser and is accepted with
  unknown dimensions.
- **Inner scroll containers.** `pickScrollTarget` chooses the element with
  >200 px hidden overflow and ≥200 px visible height/width (largest wins, never
  from class names); the probe drives it, restores the position, and reports
  `scrolledElement` plus the iframe count.
- **Remembered hosts** (`src/utils/hostApprovals.ts`) per exact HTTPS origin, max
  30 hosts, pre-ticked but still individually listed, on by default, cleared by
  *Forget remembered hosts*.
- **Resume** (`src/utils/chapterProgress.ts`): bounded saved-chapter records
  (500/title, 100 titles), written only for browser-confirmed **complete**
  archives; *Skip chapters already saved* is on by default and skipped chapters
  stay visible with their counts. Salvaged archives are intentionally not
  recorded, so they are retried.
- **Logger** (`src/utils/extensionLog.ts`): redaction on the way in (URL query and
  fragment dropped, cookie/token/body keys dropped, base64 and `data:` payloads
  replaced), 500-entry cap in `chrome.storage.local` under `nhdwExtensionLog`,
  exportable as `nhdw-log-<timestamp>.txt`.
- **Benchmark** (panel step 04): five read-only checks from whatever page the
  source tab is on — tab reach, chapter-link count, reader page images, one page
  image *only from an already-approved host* plus scroll-container detection, and
  a storage round-trip — then saves the log. It builds no archive, starts no
  download and approves no host.
- **The benchmark also tests the extension itself** (`src/utils/uiSelfTest.ts`):
  it presses the page's own checkboxes, selects and text fields the way a user
  would, confirms each accepted the change, and puts every value back. Buttons
  with a side effect are only inspected, controls that would discard a review on
  screen are skipped and named in the log, and the worker round-trip is proven
  with a new read-only `ping` action. A broken control is now a named `FAILED`
  line instead of something to discover by hand.
- **"Use the site's own Download control" is dropped** by owner decision; the
  effort is archived in
  [SITE_DOWNLOAD_CONTROL_EFFORT.md](SITE_DOWNLOAD_CONTROL_EFFORT.md). The
  API-key archive path stays the supported route and stays off by default until
  delivery is verified.
- **Focus switched (owner, 2026-10-31): Tailspace first.** DoujinDesu and
  Sasangeyou are on hold — see the likelihood table in
  [EXTENSION_PARSER_RESEARCH.md](EXTENSION_PARSER_RESEARCH.md#6-how-likely-is-each-site-now)
  (~60–70 % tailspace, ~75 % sasangeyou ordinary chapters, ~35–45 % desu whole
  title) and the Tailspace checklist in [TAILSPACE_PLAN.md](TAILSPACE_PLAN.md).
  Added for it: an **explicit thumbnail suffix rule** (`-mini` → full size, all
  pages or refuse) and **remembered reader settings per site** (`siteProfiles.ts`,
  max 50 origins, re-validated on read, no host access granted). Nothing was
  removed for the hold.
- **Extension-source research (2026-10-31)**: [EXTENSION_PARSER_RESEARCH.md](EXTENSION_PARSER_RESEARCH.md)
  answers the owner's "should we pivot to bypassing the ad-link?" question — no;
  the Mihon/Keiyoushi extensions read the reader/API and never touch a download
  button or shortener, so their parsers are the evidence source. From it: sasangeyou
  is MangaThemesia (`div#readerarea img`, else a base64 `ts_reader.run({…})` script
  → implemented as a fallback), doujindesu uses an encrypted reader API (hour-key
  `Decryptor`, deliberately **not** reimplemented; DOM reading only), tailspace has
  no extension (still needs a capture).
- **The capture guide is the owner's manual task**:
  [DATA_COLLECTION_GUIDE.md](DATA_COLLECTION_GUIDE.md) — setup, chapter-list
  capture, reader capture, the six questions per reader, per-site walkthrough
  (sasangeyou.net first, then tailspace.com `/c/Scale%20Train`, doujin.desu.xxx
  `/manga/irodori-kazoku` and `/manga/stop-smoking`, mirrored.to directories), and
  exactly what to send back. No capture exists yet; Yurilab has no tailored steps.
  The benchmark log is delivered by pressing one button; there is no guide to
  read first.
- **No separate benchmark guide** (owner: "instead of guide just focus on
  logging it"). The page's own step-04 text explains what it does; everything it
  learns goes into the log file.

**Docs shape:** `BENCHMARK_GUIDE.md` and `OUTER_HTML_GUIDE.md` were removed (the
owner asked for no benchmark guide and for one real capture walkthrough).
[DATA_COLLECTION_GUIDE.md](DATA_COLLECTION_GUIDE.md) is now the single manual
task; `SITE_DOWNLOAD_CONTROL_EFFORT.md` records the nhentai-only drop and the
on-site extraction route for every other site.

**Still unverified / limits:** nothing in this pass was exercised against a live
site or a real Chromium profile. The `Chapters ↗` page, its self-test and the
benchmark have only run in the bundled VM e2e. Cross-origin images still need CORS;
JS-only readers still need *Use open chapter* one chapter at a time; there is
still no server picker and no iframe support; the archive server mode is off; the
native nhentai Download button remains unobserved. Firefox has none of this and
must not be claimed to.

**Historical handoff below:** Earlier session status, test counts and priorities
are archival; the latest state above and the actual current Git branch take precedence.

**Updated:** 2026-10-17 (session `arena/96e2ebce-nh-dw-2-0`, item 72
cross-mirror fallback). Chrome **3.13.0**, Firefox **1.5.0** — both
trees fully green (Chrome 647 unit / 182 e2e / 7 smoke; Firefox 673
unit / 221 e2e / 7 smoke), docs synced, ready to commit. A
mirror-site gallery whose own image mirrors all fail validation now
continues from a sibling site: **hentaienvy by token host-swap**
(the imhentai↔envy twins share the `/033/<token>/` store — same path,
other hosts) and **hentaiera by title match** (search, ≥ 0.9 title
containment, page-count check, sticky source switch). Chains per the
owner's recorded orders: imh→(envy, era), envy→(era, imh),
era→(envy, imh); nhentai/hentaifox/hitomi unaffected. Reactive and
request-free while healthy ⇒ default ON, opt-out in Settings and the
panel (`mirrorFallback`). Core: `src/utils/mirrorFallback.ts` (new,
pure); adapters grow an optional `getFallbackImageUrls?` hook; the
Downloader walks own-mirrors → sibling-store URLs (archive mode) or
canonical → sibling URLs (raw mode) → memoized once-per-gallery
title-match switch → honest failure naming the fallback. Queue, job,
bookmark and history mechanics untouched; history still records only
full success. Full spec + red evidence + the two stale-build traps:
`IMPROVEMENT_BACKLOG.md` session log 2026-10-17; chain table and
integration cases pinned by `test/mirror-fallback.test.js` (23 tests,
both trees). Live-chain verification on a real throttled gallery is
owner-only (no sandbox egress). Previous entry below — owner question
"is there a way to make the UI artistic but not bloated", answered by shipping
`ASSET_PLAN.md` families **2/3/4/6** under the style budget law: ONE new file
`css/theme.css` (4.6 KB, **15 tokens** — surface/surface-2, ink/ink-2, line,
wash, accent/accent-ink/accent-wash, ok/warn/bad, radius-sm/md, ease — plus
element primitives only: system type, the bottom tint-shift backdrop, tonal
buttons, native-looking fields, focus ring, thin scrollbars, `color-scheme`
+ `accent-color` so form controls theme for free). `css/style.css` got
**value swaps only**: same selectors, 39 colour literals → 3, 171 → 132 rules
(every `#htmlDark` override pair is gone — dark mode re-values the tokens on
`#htmlDark`). Visible result: the **seated browser tab** (strip in the chrome
colour, active tab fused with the pane, 2px accent top line, dividers vanish
beside it), pink reserved for the ONE primary per surface (everything else
tonal/ghost), status **chips**, soft modal, dashed empty state, and the
options page picks up the same look by linking the file (no markup change).
Mechanics worth knowing: component rules set `background-color`, the shared
hover/pressed primitives layer a translucent `background-image` — one rule
styles every button's hover; `--accent` is the fill, `--accent-ink` the same
pink as text/border/ring shaded for AA in both themes (`#e31b53` text on the
dark surface is 3:1 — never use it). Guard: `test/theme-budget.test.js`
(≤15 tokens, ≤6 KB, no url/import/font/keyframes, no class selectors in the
theme, no literals in style.css, link order, in the runtime ZIP). Review
artefacts: `Preview/logo-lab/theme-specimen.html` (static dummy markup of
every pane, `?view=…&theme=…`), `theme-wall.html`, and the before/after walls
`theme-wall-before.png` / `theme-wall-after.png` / `theme-compare.png`.
**Dark mode (same session, owner request):** the options page now wears the
theme in dark too (`<html id="htmlLight">`, `options.ts` flips the root id
from the stored `darkMode` on load and live on its own checkbox) — and
wiring it exposed a live defect: `preview.ts` applied dark mode with a
one-way `getElementById('htmlLight')!.id = 'htmlDark'` inside
`bootstrapForActiveTab`, which the side panel runs again on every tab
change, so with dark mode ON the second pass threw and the panel stopped
following the tab (the harness's auto-creating `getElementById` stub hid
it). Now `document.documentElement.id` is set from the preference on every
bootstrap and on `storage.onChanged`; red-first proof is `e2e-popup.js`
phase 12. Contrast is **measured**, not eyeballed, in the budget test (light
`--warn` moved to `#a35100` for 4.5:1 on `--surface-2`). **Family 5 (same
session, before the PR):** `css/content.css` mirrors the dark token set as
`--nhdw-*` on `.nhdw-card` + `.nhdw-action-bar` (theme.css is not injected
into hosts), value swaps on the existing rules — chrome-coloured bar with a
hairline, one pink primary, tonal buttons with the wash hover, `Ready` in
`--nhdw-ok`, translucent chrome card pills — plus the plan's selected-card
treatment (full-opacity strip + 2px inset accent outline). The dummy-host
specimen (`Preview/logo-lab/content-specimen.html`, `content-wall*.png`)
found two defects, fixed there: the "Include already downloaded" row's
`display: inline-flex` defeated the `hidden` attribute (never hid on hosts
without a `[hidden]` rule), and the bar overflowed both edges on narrow
windows (now wraps: `width: max-content` + `max-width: calc(100vw - 32px)`).
The budget test locks the mirror, the namespace and the `[hidden]` rule.
`titleBookmark.css` deliberately untouched (owner-chosen colours). **Still
open per the MD audit** (`IMPROVEMENT_BACKLOG.md` 2026-10-14 log): Firefox
(`panelRenderers.css`), the ghost-wing watermark (no approved vector), the
optional 16px tab glyphs / Bookmark-tab count, and a busy state (no
`aria-busy` hook in the code). Verified: 624 unit + MV3 smoke + e2e exit 0
(+ phase 12), `package:chrome` ZIP rebuilt.
**Review pass before the merge (owner: "review the code for any missing
logic, misaligned code and any broken code before updating md files and
merge pr"):** Chrome tree clean — every stylesheet parses (css-tree), the
only duplicate selector (`.nhdwBmHeader`) predates this branch, TS/HTML/
manifest/package diffs are consistent, and a rebuild reproduces the committed
`js/` bundles byte for byte. Two real findings, both fixed here: (1) the
**Firefox tree carried the same one-way `#htmlLight → #htmlDark` rename** in
its `src/preview/preview.ts` bootstrap, so the Firefox drawer threw on every
re-bootstrap with dark mode on — ported the Chrome fix (`applyDarkMode` on
every bootstrap + `storage.onChanged`), red-first as FF `e2e-popup.js`
**phase 16** (fails on the 1.4.6 bundle with `Cannot set properties of null
(setting 'id')`), Firefox bumped to **1.4.7**; the theme itself is still NOT
shared (parity rule). (2) The popup tab's keyboard focus ring sits 2px
outside the tab and the tabs are adjacent positioned boxes, so the active
tab's fill painted over one side of a neighbour's ring — `.popupTab:focus-
visible { z-index: 1 }` (paint order only; the specimen takes `&focus=<id>`
to show any ring). A false alarm worth recording: a fresh `npm run build`
first looked like the committed `js/options.js` lacked the dark-mode wiring —
the sandbox had reset local git to `main` while keeping the working tree;
`git fetch` + `git reset origin/<branch>` showed the pushed bundles were
current. Always compare against `origin/<branch>` before calling a bundle
stale. Final numbers: Chrome 624 unit + smoke + e2e (12 phases) + ZIP
392 381 B; Firefox 650 unit + full e2e list (popup to phase 16, both modes) +
`web-ext lint` 0 errors / 32 warnings (unchanged).

**Previous entry — 2026-09-26 (session `arena/01a0dd1a-nh-dw-2-0`, logo-lab).** Chrome
**3.11.5**, Firefox **1.4.5** (untouched — visual work lands there only after
the parity pass). Late same-day additions (owner notes): every tryout raster
in `assets/icons/` is background-free **and keeps its interior coloring** —
the v6 over-correction (blanket-keying interior whites in place on the
compressed 128px copies) is fully reverted: fox-tail inner white, wing-bone
lattice, mimic feathers, hitomi eye-ring are all back, re-derived from the
uncompressed 1024px renders in `Preview/logo-lab/site-sigils/`; only trapped
background blocks (e.g. the crow's mist block) are keyed, from the originals
via pure-white fuzz. **Pre-edit states preserved on disk:**
`Preview/logo-lab/alt-states/v5-whites-preserved-from-compressed/` and
`v6-whites-keyed/` (13 sigils each). QA composites on `#202a34` **and**
`#f5f5f5` + 16px row → `sigil-wall-v7.png`. The worker + settings preview
both fall back to the classic icon if a stored candidate's PNG is pruned
from the released zip or unpacked folder. Two **crow master candidates**
(owner concept: the raven that dissolves into black mist — the creature no
single site owns; one variant's mist regathers into the red download arrow)
are in the switcher **and ride beside the real extension icon** at
`NHDW_Extension_v3.0.0/Icon-crow-mist.png` /
`Icon-crow-mist-arrow.png` (shipped in the ZIP via `package-chrome.js`
`CORE`; the package-test allowlist regex was widened to match) — the owner
compares by renaming one to `Icon.png`, no rebuild. **v8 owner corrections
(3.11.1):** plain `sigil-hitomi` de-horned at the uncompressed source (horn
law — hitomi is hornless; the halo twin was already hornless, twins now
structurally identical except the halo), and the shared grey inactive
re-toned from bright silver into the classic inactive band
(`#686868`–`#ABABAB`, luminance-only remap, alpha untouched; the arrow is
kept — its tip merges into the background in the 1024px original, so this
asset derives from the approved v5-era raster and the eventual vector
remaster must draw the arrow explicitly). Pre-edit copies preserved in
`alt-states/` (`site-sigils-originals/`, `v7-pre-horn-grey-fix/`). **v9
(3.11.2):** plain hitomi's head is a true round dome now; the halo is an
angel's **gold ring with a transparent hole** (the white pill is gone) —
eye-ring still protected; grey inactive **reverted to the silver iteration**
(the v8 band retone read "corrupted"); NEW candidates:
`sigil-nh-blackwing-a3-grey.png` (all-grey inactive variant from a3,
natural-luminance desaturation, not wired) and
`sigil-nh-blackwing-a-balloon.png` (owner balloon sketch: blackwing-A black
interior bucket-filled with blue `#1c3cf0`, dark skin line + red arrow
untouched, switcher `blackwing-a-balloon` → 15 options, 18 assets). **v10 (3.11.3):** owner
picked the **a3-grey as THE shared inactive** — all 14 non-classic theme
greys in `background.ts` now point at it (classic keeps `/Icon-grey.png`;
silver file kept as the legacy alternate); and the balloon got its
**subtitle-stroke black lining** (mask-erode rim, disk 12 ≈ 1.5px at 128 —
blue fill, black line, red arrow untouched; pre-lined copies preserved).
**v11 (3.11.4):** the balloon's **red arrow got its own inner black
stroke** (same erode-rim recipe on the red mask — subtitle lining inside
and out), and both crow masters gained **grey twins**
(`sigil-crow-mist-grey.png`, `sigil-crow-mist-arrow-grey.png`,
natural-luminance desaturation, wired as the crow themes' inactive, plus
root compare copies `Icon-crow-…-grey.png` in the package CORE) → 15
options, 20 assets. **v12 (3.11.5):** third crow line `crow-mist-redeye` —
**the eye is the state marker**: arrow-red on supported sites
(`sigil-crow-mist-redeye.png`), balloon-blue on unsupported tabs
(`sigil-crow-mist-redeye-grey.png`, body grey / eye never greyed);
two-block pixel eye probed from the uncompressed render; plain crow-mist
pair preserved untouched → family of 3 lines + 3 grey twins, 16 options,
22 assets, root compare copies for every crow line. Posture: classic stays
default and permanent fallback. This session ran **PR #53**: the multi-site logo system
("site sigils": one downward-arrow DNA, six site worlds — NH black demon
wings + red arrow per owner directive; diving-fox arrow for hentaifox with
heart twin-tail variant; hitomi keeps its chunky wings + eye-ring and gains
the owner-requested halo, hornless; imhentai = mismatched bat/feather mimic
wings; hentaiera = restored chalice-arrow, single center horn; hentaienvy =
hunched, stubby side horns), a Settings → **"Toolbar icon"** tryout switcher
(14 live candidates, `chrome.storage.sync` `toolbarIcon`, classic default,
grey inactive on unsupported tabs), and the planning/docs set:
`ASSET_PLAN.md` (one-shot build for all six visual families — backdrop,
tabs, buttons, injected bar, status — native/light direction + style budget:
one `css/theme.css`, ≤15 tokens, value swaps only), `DESIGN_REFERENCE.md`
(technique pool + logo workflow + every owner correction codified), and
`NHDW_Extension_v3.0.0/Preview/logo-lab/ICONS_CATALOG.md` (what's inside the
tryout folder + add/delete recipe; lives in Preview/ because the runtime- ZIP
allowlist in `test/package-chrome.test.js` rejects doc files under `assets/`). Review walls v1–v12 (dark+light rows, root-icon crow comparison, alt-states backups) with magnified 16px rows in
`Preview/logo-lab/`. Nothing replaces `Icon.png`/`Icon-grey.png` yet — the
winner is hand-vectorized with transparency first, per plan. Verified before
handoff: webpack build clean, 617 unit tests + MV3 smoke pass,
`package:chrome` ZIP rebuilt (nhdw-chrome-3.11.5.zip, 389083 bytes: 22 icon assets + 6 root crow compares, 0 doc/Preview files).

**Next session:** owner picks icon winners in the switcher (per-site grey
variants + vectorization after), then families 2–6 from `ASSET_PLAN.md`
(backdrop → tabs → buttons → injected bar → status) honoring the style
budget; optional per-tab `chrome.action.setIcon` site-switching is a
separate approved change; Firefox gets the visual system only with the
item-58 parity work.

**Previous entry — 2026-09-26 (session `arena/01a0d976-nh-dw-2-0`).** Chrome
**3.10.5**, Firefox **1.4.5**. This session ran the mandatory review pass on the merged
3.10.0 work (PR #50) and found **three defects**, each fixed under a test that
failed on the pre-fix build: **F1** the tested listing-only guard
(`resolveListCardPage()`) had no production caller, so gallery pages whose
related-gallery cards match the listing selectors were decorated and the
floating bar appeared over title pages; **F2** `listControls.readSelection()`
read `allIdsSite` without requesting it, leaving the cross-site selection guard
dead (item 59's class); **F3** the legacy nhentai caption checkbox ran on the
five added hosts. It then landed **item 65**: the panel's third tab is labelled
**Bookmark** (and every tooltip/hint that called it a "Queue" follows) with the
storage key, element ids, message actions and export format deliberately
unchanged — locked by a new `test/tab-labels.test.js` in both trees. It then
landed **item 71**: the panel list points at what replaced the retired
"Download all (N pages)" button (`#selectionPointer` — rows and cards are one
selection; other pages via the range block), the List-mode hint stops naming
the retired button, and the skip guard's identity defect behind backlog §E is
fixed (a recorded **bare** id is the default site's record, never the job's, so
a legacy nhentai record can no longer mask a same-numbered gallery on another
site). It then landed **item 66**: the Bookmark tab has a permanent per-site
filter `<select>` (`#nhdwBmSiteFilter` — All sites | nhentai | hitomi |
hentaiera | imhentai | hentaienvy | hentaifox, live counts in the labels,
choice remembered in `chrome.storage.sync`). It filters the **view** only (the
stored list and the counts line never change — a "showing X of Y" line appears
beside the select), and while a filter is on, **Select all / Select none** send
the visible rows' composite keys instead of `{all:true}`. Finally it landed
**items 68 + 70 on the owner's explicit instruction** to implement both
best-effort rather than keep waiting for a spec pass: the Bookmark tab gained
title/id/tag search, state and date filters, a 200-row window with **Show
more**, and the **already-downloaded ✓** the owner asked for (drawn from the
download history — never from a row's own "done" claim); listing pages gained
the **harvest** (read what the tab rendered, keep collecting through the
observer, run-token Stop, optional bounded "Scroll for me", persisted
always-inactive state merged back after a reload). Both landed on recorded
**assumed defaults** — the spec pass is still welcome, and every default is a
small local decision listed in `IMPROVEMENT_BACKLOG.md` → "Items 68 + 70".
Full detail: the 2026-09-26 logs in `IMPROVEMENT_BACKLOG.md`. Read the
**"Next session"** section before starting new work.

**The 3.10.0 work is on main.** The previous session's branch landed as
**PR #50** (merge commit; CI green on both jobs: *Offline suites (fixtures +
window-less VM bundles)* and *Firefox snapshot (offline suites)*). This session
starts from that merge and carries the review fixes (**3.10.1 / 1.4.1**),
item 65 (**3.10.2 / 1.4.2**), item 71 (**3.10.3 / 1.4.3**), item 66
(**3.10.4 / 1.4.4**) and items 68 + 70 (**3.10.5 / 1.4.5**) — patch bumps on
purpose: the loadable bytes changed after 3.10.0 merged. The docs under
"Document map" describe the merged 3.10.0 state plus this branch's fixes, the
rename and the item-71 work.

**This file was deliberately slimmed on 2026-09-24.** It used to carry every
session's full narrative (192 KB). It now carries only what a fresh session
needs to operate: current state, the durable rules the shipped code depends on,
the verification checklists, and the Do-not list. Per-version history lives in
`IMPROVEMENT_BACKLOG.md` (session logs) and in git; the old long-form handoff
is recoverable from git history (commit `62697a2` and earlier).

## Document map

| Document | Role |
|---|---|
| **`WORKLIST.md`** | The live, ordered list of open work. Start here. |
| **`SESSION_HANDOFF.md`** (this file) | Operating rules: state, invariants, checklists, Do-nots. |
| **`LIBRARIAN_AND_MULTIROOT_PLAN.md`** | 2026-12-03 architecture & roadmap: KoboldCpp VLM Vision Chat/Task, Mihon `Sources` + slice/sample indexing, multi-drive `D:`/`E:` duplicate reconciler, C# `.exe` host (`gifscythe` playbook), and `Hitomi-Downloader` (`ON HOLD`). |
| **`INDEXER_PLAN.md`** | Design and completion record for the Mihon-style `library.html` dashboard (Phases 1–6 landed in PR #58). |
| **`IMPROVEMENT_BACKLOG.md`** | The improvement log: full specs + session logs for every numbered item, oldest first. The keeper of completed-work detail. |
| **`MULTISITE_V4_PLAN.md`** | Multi-site decision record, cooldown strategies (C still pending owner go), bucket list. |
| **`ADAPTER_WIRING_PLAN.md`** | The per-site contract matrix + adapter interface — the reference for adding site #7+. |
| **`CAPTURE_GUIDE.md`** | How to capture samples for a NEW site (method + handover). |
| **`CANDIDATE_SITES.md`** | Candidate analysis + onboarding checklist for site #7+; the canonical URL roster is `new domain candidate` on main (2026-09-24 swap: webtoon/manhwa picks moved to the desktop archiver). |
| **`DEPENDENCY_MAINTENANCE.md`** | Tooling versions, the scoped validator override, recheck procedure. |
| **`FOLDER_NAMING_STUDY.md`** | Why the filename guard exists (Chromium bug 579563) and its known limits. |
| **`NHDW_Extension_v3.0.0/ci/README.md`** | The workflows-are-manual-commit rule + the pending-workflows mirror. |

Deleted 2026-09-24 as complete/superseded (recoverable from git history; see
the backlog's archive note): `BOOKMARK_QUEUE_PLAN.md`, `NEXT_CAPTURE.md`,
`SITE_CAPTURE_AUDIT.md`.

## Current state

**Chrome tree consolidation (current session):**
`NHDW_Extension_v3.0.0/` now IS the unpacked loadable Chrome folder; the
checked-in `NHDW_Release_v3.0.0/` was redundant and is removed. Builds update
its committed `js/`; `npm run package:chrome` rebuilds and generates an ignored
runtime-only ZIP. **Existing old-path installs may change extension ID:**
export Bookmark/history backup from the old installed folder before switching,
import in the new one, and recheck settings/API key (not in backup).
`ASSET_PLAN.md` describes proposed visual assets and preview checks;
no art or animation has shipped. Firefox remains a separate build; Android
verification and signing are still pending. CI workflow path change for new
icons/assets waits for owner application (see `ci/pending-workflows/`).

**2026-09-26 Android preflight:** Android item 58 remains **unverified** (no
device/emulator/adb in this workspace). Chrome 3.10.6 / Firefox 1.4.6 address
a red-first item-68 mark mismatch: history alone was shown as "on disk" even
when a file had been deleted; now the worker verifies disk presence for the
Bookmark view, without deleting history. Firefox's fallback worker now handles
historyImport as well. The item-70 observer no longer rewrites unchanged
bar/card text on every mutation (red-first no-op observer phase). A phone-only
CSS guards bound/wrap the item-70 floating bar and size the item-68 search for
a 360px keyboard/viewport (static tests only; real 360px observation still
required).
See `WORKLIST.md` item 42/58 for the 68/70 device matrix. **Do not sign based
on these offline checks.**

- **Chrome 3.10.6 / Firefox 1.4.6** (3.10.0/1.4.0 = PR #50; 3.10.1/1.4.1 = this
  branch's 2026-09-26 review fixes; 3.10.2/1.4.2 = item 65, the Bookmark-tab
  rename; 3.10.3/1.4.3 = item 71, the shared-selection pointer + the skip-guard
  identity fix; 3.10.4/1.4.4 = item 66, the Bookmark tab's per-site filter;
  3.10.5/1.4.5 = items 68 + 70, the list's search/window/downloaded marks and
  the listing harvest — both on **recorded assumed defaults**, per the owner's
  "implement it the best you can" instruction),
  six sites shipped end to end: nhentai,
  hentaiera, imhentai, hentaienvy, hentaifox, hitomi (+ `cin.*` paste shapes).
  Card controls (Select + Bookmark + Download) and the floating bar now run on
  all six listing shapes; every gallery page and the panel preview carry a
  **Save offline** control; the bar offers **Select all**.
- **PR #48** (branch `arena/01a0cdce-nh-dw-2-0` → main) carries items 39
  (empty-token filename cleanup), 45 (per-row cancel) and 51 (streaming ZIP
  writer via OPFS), plus this session's review pass that found and fixed eight
  defects in them (summary below; full table in `IMPROVEMENT_BACKLOG.md`'s
  2026-09-24 review log).
- **Suites (after item 40; item 40 is test-only, so counts match the item-66
  run: earlier runs were review fixes 587/620, item 65 591/624, item 71
  596/629, item 66 601/634):** Chrome **601 unit / 4 pending**, smoke 7, e2e
  exit 0 (263 checks for `e2e-title-bookmark`, +4 phases in `e2e-popup`, all
  other e2e green). Firefox
  **634 unit / 4 pending**, smoke 7, e2e exit 0,
  lint **0 errors / 0 notices / 32 warnings** (26 pre-existing
  `UNSAFE_VAR_ASSIGNMENT`, 3 `UNSUPPORTED_API` sidePanel/offscreen, 1
  `DANGEROUS_EVAL`, plus 1 new `UNSAFE_VAR_ASSIGNMENT` from the legacy
  checkbox `innerHTML` — same class as the panel's), package
  `nhentai_downloader-1.4.1.zip`. CI green on both jobs; **PR #50 merged to
  main**. Re-run 2026-09-26 after the review fixes: same unit counts, smoke and
  e2e exit 0, FF lint unchanged (32 warnings). **Re-run after items 68 + 70:**
  Chrome **616 unit / 4 pending**, FF **649 unit / 4 pending**, smoke + all
  offline e2e exit 0 in both trees (177 / 216 PASS lines: +7 item-68 phases in
  `e2e-bookmark-panel.js`, +3 item-70 phases in `e2e-list-controls.js`),
  `npx tsc --noEmit` clean in both trees, FF lint unchanged (0 errors /
  0 notices / 32 warnings), release folder re-synced, versions
  **3.10.5 / 1.4.5**.
- **Items 68 + 70 landed (2026-09-26, this branch) — owner-directed
  best-effort.** Item 68: `#nhdwBmSearch` (title, id, tags — every typed word
  must match), `#nhdwBmStatusFilter` and `#nhdwBmDateFilter` compose with item
  66's site select into one view (`src/utils/bookmarkFilters.ts`), the list
  renders a 200-row window plus **Show more (N of M)**, and the
  already-downloaded mark is a green ✓ taken from the **download history**
  (site-aware composite key, recorded filename in the tooltip) — never from
  `item.status`, so "done" without a record is unmarked and a failed retry
  keeps a mark earned earlier. `#nhdwBmHistoryInfo` counts what is already on
  disk for the current view and the Download button's tooltip says it before
  the batch runs; Select all/none follow the whole query (composite keys,
  `{all:true}` only unfiltered); `bookmarkQueue.ts` gained the optional
  normalized `tags[]`. The query is deliberately not persisted.
  Item 70: `#nhdw-harvest` / `#nhdw-harvest-status` / `#nhdw-harvest-scroll`
  in the floating bar, a pure core in `src/utils/listHarvest.ts` (run token,
  dedupe by composite key in page order, 2000-item and 40-round caps, the
  status wording, `mergeHarvestIntoSelection` + `selectionKeyMatchesSite`),
  observer collection of cards the site renders later (once each), bounded
  auto-scroll that stops at the page bottom, and a persisted
  **always-inactive** `chrome.storage.local.listHarvest` merged back into the
  next page's selection. `MAX_BOOKMARK_ITEMS` was **not** raised (separate
  owner decision, as item 68 says). Chrome 3.10.5 / FF 1.4.5.
- **Item 40 landed (2026-09-26, this branch):** the last offline-feasible
  backlog item, and the reason the panel's **Save offline** click handler had no
  offline coverage. Both trees' `scripts/e2e-popup.js` gained the two stubs the
  item named — the injected `js/getGalleries.js` answered by an armed listing
  payload, and `executeInTab` answering `readGalleryFromTab`'s `_gallery` poll
  from the tab's own page — plus four phases that drive the real chains instead
  of hand-delivered messages: listing tab URL → rendered listing (rows, count,
  range block), gallery tab URL → preview from the tab's metadata, **Save
  offline** → one list-mode job (list-mode format/template/folder, `separate:
  true`, the active tabId, the queued notice), and the already-downloaded prompt
  (declining sends nothing; accepting forces exactly that id). The phase opens
  with a documented `settleStaleTabRead()` step because the item-60 wash phase
  leaves a metadata chain polling the tab for ~2.8s (measured) and its late
  paint would otherwise land on the assertions. **Test-only**: no version bump,
  no release re-sync, so the proof is mutation-based — renaming the injected
  script, dropping `separate: true`, dropping the forced re-download id, or
  reading the single-title format for `formatOverride` each fails a new phase
  with a precise message (all four tried, across both trees). Chrome 601 / FF
  634 unit, e2e exit 0 (+4 phases each), FF lint unchanged (32 warnings).
- **Item 66 landed (2026-09-26, this branch):** the Bookmark tab's per-site
  filter — a permanent header `<select>` (`#nhdwBmSiteFilter`) over the six
  canonical sites plus All sites, labels carrying live counts, the choice
  remembered in `chrome.storage.sync.bookmarkSiteFilter` (read on every open;
  the popup, the side panel and Firefox's embedded drawer therefore agree, and
  a corrupt/missing value reads as All sites). The filter is a **view**: the
  stored list is never rewritten; the `N bookmarked · N selected · N done`
  line stays whole and a "showing X of Y" line appears beside the select; a
  site with no rows explains itself. With a filter on, **Select all / Select
  none** send `{action:"bookmarkSelect", ids:[…]}` (the visible rows'
  composite keys — a bare id would read as the default site) instead of
  `{all:true}`, so off-screen rows are never touched. Pure helpers live in
  `utils/bookmarkQueue.ts` (`SITE_FILTER_ALL`, `bookmarkFilterSites`,
  `bookmarkSiteCounts`, `filterBookmarksBySite`, `normalizeBookmarkSiteFilter`,
  `bookmarkSelectionKeys`). Chrome 3.10.4 / FF 1.4.4.
- **Item 71 landed (2026-09-26, this branch):** verify-and-close first — the
  blanket "Download all (N pages)" entry was already gone (item 61's range
  block is the only multi-page path; `#buttonAll` = "Download range now"), so
  the work was to make the panel *say* it: `#selectionPointer` in the list
  ("ticking rows here and ticking cards on the page are the same selection …")
  and a List-mode hint that names the range block. Verifying §E found a **live
  identity defect**: the pipeline's skip guard built its `alreadySet` with
  `toGalleryKey(id, jobSite)`, so a recorded **bare** id (legacy pre-3.8.0
  history — bare ids mean nhentai, as the code's own comment said) was read as
  the *job's* site and masked a same-numbered gallery on another site: a card
  click on the five added hosts could report "already downloaded" and never
  download. Fixed to `toGalleryKey(id)` for that list only (the
  `redownloadIds`/force list legitimately IS site-relative and keeps composing
  with the job site). Chrome 3.10.3 / FF 1.4.3.
- **Item 65 landed (2026-09-26, this branch):** the panel's third tab is
  labelled **Bookmark**. Copy that followed: the card tooltip
  (`listControls.ts`), the auto-capture hint + the side-panel launcher + the
  no-side-panel fallback notice (`popupSettings.ts`), and the two bookmark
  tooltips (`bookmarkQueue.ts`, `titleBookmark.ts`). Deliberately unchanged:
  the `bookmarkQueue` key, `#tabQueue` / `#queuePane` ids, `nhdwBm*` classes,
  `bookmarkGet` / `bookmarkImport` actions, the export format. New
  `test/tab-labels.test.js` in both trees locks both halves and was **red**
  before the change (tab read "Queue"; four copy strings said "Queue").
  Chrome 3.10.2 / FF 1.4.2.
- **Review pass (2026-09-26, this branch):** three defects in the merged 3.10.0
  work, fixed red-first in both trees — `findCards()` now resolves the page
  through `resolveListCardPage()` (gallery/reader pages decorate nothing and
  the bar stays hidden there); `listControls.readSelection()` requests
  `allIdsSite` explicitly, so a foreign site's selection is never read;
  `content.ts` gates the legacy nhentai caption checkbox to `pageSite ===
  "nhentai"`. New e2e coverage: `e2e-list-controls` gallery-page +
  foreign-site phases, `e2e-content` hentaifox phase. Details:
  `IMPROVEMENT_BACKLOG.md` session log 2026-09-26.
- **Shipped on this branch (2026-09-25):** items **62/63/64**, implemented in
  **both** trees behind the previous session's red tests (all 8 per-tree unit
  reds + the 3 `e2e-list-controls` flips are green). `src/utils/listCards.ts`
  is now the real per-site table (no stub left). Plus the item-59 port below.
- **Review finding closed (2026-09-25):** item 59 ("saved list format wins,
  unset inherits") had landed **Firefox-only** on 2026-09-21. Three Chrome
  readers — `utils/listSettings.ts` `readListSettings()`, `options/options.ts`
  and `preview/popupSettings.ts` — plus Chrome's `content/listControls.ts`
  never asked storage for the optional `listFormat` key, so a saved list format
  was ignored everywhere in Chrome (the panel advertised ZIP while list
  downloads used CBZ, etc.). Chrome's `test/list-mode.test.js` used a
  **whole-store merge stub** (`Object.assign({}, defaults, store)`) that
  returns unrequested keys, which is precisely why the defect stayed hidden.
  Fixed in all four readers; the key-scoped `scripts/test-support/storage.js`
  helper, the 36-case `list-format-cases.js` matrix and the item-59 e2e phase
  are now in both trees.
- **Captures sanitized 2026-09-24** (owner request): gallery titles, artists,
  tags and CJK text in `5 website page source`, `captures/*` text files and the
  hitomi HAR were replaced with `DUMMY_*`/`[CJK]`/`[FILTERED]` tokens and ad
  blocks stripped; website naming schemes (domains, URL shapes, media paths,
  card markup) were kept, so the captures remain usable adapter references.
  The unsanitized originals stay in git history — do not `git show` the old
  capture commits in an agent session (their content trips content filters).
- **Open (owner-only):** items **42/58** — real-browser pass for the Queue +
  real OPFS/cancel observation, Firefox desktop + Android device pass, then
  `npm run sign:firefox`. Item **40** (popup-harness listing bootstrap) is the
  remaining offline-feasible backlog item. Strategy C (reading-vs-zip
  comparison) still waits for the owner's explicit go.

## Repository and branch

- Checkout layout (two maintained extension folders + archives):
  - `NHDW_Extension_v3.0.0/` — Chrome source AND loadable unpacked root (TypeScript, tests, e2e harnesses, runtime manifest/HTML/CSS/icons). `js/` is **committed**, not ignored. Generated release ZIPs go in ignored `dist/`.
  - `NHDW_Firefox_v1.0.0/` — Firefox desktop + Android build = Chrome `src/` + an audited delta (`FIREFOX_PARITY_PLAN.md` §2 is the allowlist).
  - `NHDW_Source_v3.0.0/`, `old deprecated source code/` — inactive historical archives; do not "fix" or update them.
- **Only use the current session branch** (`git branch --show-current`); never
  push another branch. Historic handoff text may name older branches — ignore.
- **After every Chrome build:** the built `js/` lives next to its ONE manifest;
  no file copying/sync step. Test the source with `npm test`, smoke and offline
  e2e. `npm run package:chrome` rebuilds and produces a runtime-only ZIP;
  `test/package-chrome.test.js` checks its contents, and `test/manifest.test.js`
  guards against reintroducing a second checked-in Chrome tree.
- **Firefox re-sync rule:** copy the Chrome tree and re-apply the audited
  delta; `diff -rq src` must show only the allowlisted files. Firefox's
  `background.ts` is **not** the Chrome file — patch it surgically.
- `node_modules` is **not** persisted between agent sessions — `npm install`
  before build/test in each folder (else `webpack: not found`).
- **CI runs Node 22; agent sandboxes often run Node 20.** Node 21+ has a
  getter-only global `navigator` — stub it with `Object.defineProperty`, never
  plain assignment. Mocha's exit code is its failure count ("exit code 3" =
  3 failing tests). Check-run **annotations** + jobs/steps APIs are readable
  from the sandbox; raw log downloads are not.

## Latest work (2026-09-23/26) — one paragraph per pass

- **Item 72 — cross-mirror fallback (2026-10-17, this branch, Chrome 3.13.0 / Firefox 1.5.0):**
  mirror-site galleries whose own image mirrors all fail validation
  continue from a sibling site — token host-swap for the
  imhentai↔hentaienvy shared `/033/` store, title-match (≥ 0.9
  containment + `num_pages` check + sticky switch) for hentaiera;
  owner-recorded chain orders; default ON with a Settings/panel
  opt-out; fetch-side only. Both trees green; the Firefox port is six
  byte-identical shared files plus surgical patches to `background.ts`,
  `options.ts`, `options.html`, `popupSettings.ts` (FF's
  `bookmarkService.ts`/`siteUi.ts`/`embeddedUi.ts` deltas preserved).
  Two traps recorded for the next session: bare `npx mocha` runs a
  stale `build/test/`, and `npm run test:e2e` runs the stale **webpack**
  bundle `js/background.js` — an e2e failure after a source edit is
  usually `npm run build` missing, not a logic bug. Also: raw mode's
  one-download-per-attempt contract is pinned by e2e phase 3
  (18 attempts for a 3-page gallery) — sibling URLs are appended
  AFTER the canonical, and the site's own numbered mirrors stay
  archive-mode-only. Details: `IMPROVEMENT_BACKLOG.md` session log
  2026-10-17.
- **Items 68 + 70 — best-effort, owner-directed (2026-09-26, this branch):**
  the owner's call was to implement both rather than wait for the spec pass
  they were parked behind ("how do i test it later if theres nothing to test"),
  so the assumed defaults are recorded instead of assumed silently. Item 68 was
  built test-first: `test/bookmark-filters.test.js` (10 cases: query
  normalization, the AND-over-title/id/tags semantics, the five date buckets,
  summary arithmetic where a ticked-and-recorded row is not "download now",
  history-sourced marks, chunk/next-chunk) plus `test/list-harvest.test.js`
  (5 cases: run token, dedupe, caps, summary wording, the merge order and the
  site filter). Both were red as `MODULE_NOT_FOUND` before the modules existed,
  and the harness phases were red before the wiring
  (`FAIL: the list needs a search box (item 68)`, `the floating bar must offer
  a harvest control (item 70)`) — then green in both trees with the sources
  kept byte-identical. Two mutations prove the new phases bite: marking from
  `item.status === "done"` fails phase 9a, and dropping the observer's
  `collectHarvest()` fails the item-70 late-card phase. Chrome 616 / FF 649
  unit, smoke + e2e exit 0 both trees, FF lint unchanged, release re-synced,
  Chrome 3.10.5 / FF 1.4.5.
- **Item 71 — panel list actions vs on-page Select (2026-09-26, this branch):**
  red-first: `test/panel-list-actions.test.js` (2 red — no pointer element, and
  the List-mode hint still promised "Download all") plus two `e2e-popup` phase
  10 assertions (`FAIL: the list must point at the shared on-page selection`
  against the pre-fix bundle). Then the §E verification: the guard composed
  recorded bare ids with the job site; two new `batch-pipeline` cases were red
  on the pre-fix build (`a bare default-site record must not skip a hitomi
  gallery`, `a bare (nhentai) record must not skip a hitomi gallery`) and green
  after the one-line fix. Chrome 596 / FF 629 unit, smoke + e2e green both
  trees (263 checks), FF lint unchanged (32 warnings), release re-synced,
  Chrome 3.10.3 / FF 1.4.3.
- **Item 65 — Queue tab → Bookmark tab (2026-09-26, this branch):** a UI-only
  rename, done red-first. `test/tab-labels.test.js` asserts `#tabQueue` reads
  "Bookmark", that no user-facing string still says "Queue tab"/"Queue panel",
  that the replacements are actually present, and that the internals a future
  cleanup might be tempted to rename (the `bookmarkQueue` storage key, the
  `#tabQueue` / `#queuePane` ids) stay put. Red before the change (3 failing),
  green after; Chrome 591 / FF 624 unit, smoke + e2e green both trees,
  FF lint unchanged. Chrome 3.10.2 / FF 1.4.2, release folder re-synced.
- **PR #50 review pass (2026-09-26, this branch):** three defects, fixed
  red-first in both trees. (F1) `utils/listCards.ts`'s `resolveListCardPage()` —
  the listing-only guard `test/list-cards.test.js` pins — had **no production
  caller**: `findCards()` went straight to `getSourceForUrl()` +
  `listCardTargetForSite()`, so a gallery page's related-gallery cards
  (hentaiera capture: 10 × `div.thumb > a.inner_thumb.img_box`; hitomi:
  `#related-content.gallery-content` with `h1.lillie > a`) were decorated and
  the floating bar (Select all) showed over title pages. `findCards()` now
  resolves through the guard. (F2) `listControls.readSelection()` read
  `elems.allIdsSite` from a `get({allIds: []})` — which never returns it — so
  `storedSite` fell back to the current page and the cross-site guard was dead
  (item 59's class); the read now requests the key. (F3) `content.ts`'s legacy
  nhentai caption checkbox — injected on the five added hosts by item 63's
  manifest block — is gated to `pageSite === "nhentai"`. Chrome 587 / FF 620
  unit, both e2e suites green, FF lint unchanged (32 warnings), release folder
  re-synced, versions bumped to Chrome **3.10.1** / Firefox **1.4.1**.

- **Merge + doc refresh (2026-09-25, end of session):** PR #50 → main as
  a merge commit (CI green on both jobs). Every doc that carries next-session
  state was refreshed in the same commit: this file (MERGED banner, corrected
  suite counts, next-session ordering), `WORKLIST.md` (merge banner, stale
  "merge PR #48" owner bullet removed, 71 → 65 → 40 queue), the backlog
  session log + item table, `ADAPTER_WIRING_PLAN.md` §5/§6 (site #7 needs a
  `listCards.ts` row and a listing-host `content_scripts` block),
  `CANDIDATE_SITES.md` §5, `CAPTURE_GUIDE.md` (capture the LISTING page too),
  `MULTISITE_V4_PLAN.md` status, and the three READMEs.
- **3.9.0 first pass:** the card ☆ became a real SVG bookmark icon; every
  gallery page on all six sites got a blue **Bookmark** button next to the
  site's own buttons (`src/content/titleBookmark.ts` + the declarative table in
  `src/utils/titleBookmark.ts`; sizing copies the anchor's presentational
  classes, never its behavior hooks).
- **Second pass (43/44/52/41):** panel bookmark toggles (preview `#buttonBookmark`
  + similar-row `input.similarBookmark`, rendered **outside** each row's
  `<label>`); drag-reorder (`moveBookmark`, array order = download order);
  queue+history JSON export/import (`queueTransfer.ts`; union, local wins,
  never deletes); `isCanonicalTemplate()` gate so odd separators keep the
  manual template field.
- **Third pass (item 48):** per-site jobs — a mixed queue selection splits into
  one `downloadAllDoujinshis` per site (`BatchJobOptions.site`, `plan.bySite`);
  `resolveGalleryMetadata(key, {site})` routes through the site's adapter;
  composite keys for history/failure/retry identity while titles, the `{id}`
  token and `cleanName()` use the **bare** id; a fully-skipped group sends no
  job; `retryJobKey` includes the site.
- **Items 39/45/51 (PR #48):** `cleanEmptyDelimiters()` at the end of
  `getDownloadName()` (collapses dangling ` - `/_/,/| separators and empty
  brackets left by empty tokens); per-row **Cancel** of an in-flight download
  (`cancelGallery(id, site)` across panel → worker → offscreen → pipeline →
  `Downloader.abort()`); streaming ZIP writer (`src/utils/streamingZip.ts` —
  `StreamingZipWriter`, `OpfsZipSink` with delayed unlink + orphan sweep,
  `MemoryZipSink` fallback, STORE-only production archives, JSZip-compatible
  `file()`/`generateAsync()` surface with documented-ignored generate-level
  compression options).
- **PR #48 review pass (mandatory review-before-building):** eight defects
  found by reviewing the PR's own output, each pinned by a red-first test —
  (1) item 45's UI never reached Firefox (handlers with zero senders); (2)
  cancel marks were never consumed (retries failed instantly forever); (3)
  bare-id cancel identity poisoned across sites; (4) a late cancel demoted
  `done` rows; (5) OPFS temp files were unlinked instantly after the
  un-awaited anchor save + orphans leaked; (6) stray `return true` after a
  synchronous reply; (7) READMEs contradicted their own PR; (8) the silently
  ignored DEFLATE request is now documented instead of pretended. Full table
  with evidence: `IMPROVEMENT_BACKLOG.md`, session log 2026-09-24.
- **Items 62/63/64 implemented (2026-09-25, session `arena/01a0d7b8`):** the
  previous session's red tests are green in both trees. `utils/listCards.ts` is
  the real per-site selector table; `findCards()` returns a site with every
  card, so history, bookmark identity and the job payload are site-aware; the
  manifest gained the five-host listing `content_scripts` block; the panel
  preview and every gallery page carry **Save offline** (Alt = open the
  existing form); the floating bar gained **Select all** and stays visible
  while cards exist; the gallery page's **Select** feeds the shared `allIds`,
  now stamped with `allIdsSite` and wiped per site. New coverage:
  `e2e-list-controls` per-site discovery + Select all, `e2e-title-bookmark`
  phase 10 (per-site Smart Download, Alt route, history guard, Select,
  cross-site wipe) — 146 → 263 checks.
- **Review pass (2026-09-25): item 59 was Firefox-only.** Chrome never asked
  storage for the optional `listFormat` key in `readListSettings()`,
  `options.ts`, `popupSettings.ts` or `listControls.ts`, so a saved list format
  was silently ignored while the UI advertised the inherited one. The Chrome
  unit fixture returned the whole store merged over defaults, which is exactly
  what hid it; it now uses the shared key-scoped
  `scripts/test-support/storage.js` (both trees) and the 36-case matrix runs
  against the real reader and the built card/bar controls.
- **Items 62/63/64 recon + red-first (2026-09-25, previous session):** full recon
  of the panel Download-tab header (62a), the site gallery-page Smart Download
  (62b), the six-site card-selector table (63), and Select-all + title-page
  select (64); hitomi listing markup fetched live (`search.html` +
  `galleryblock.js` + `getGalleryId`). Red tests written and verified in both
  trees: **8 red unit tests per tree** (`manifest` listing-hosts block,
  `partitionKnown` explicit-site arg, `message` "Save offline" control,
  `batch-pipeline` bare-force-id × job-site composition, and 4 `list-cards`
  contract tests against a compiling NOT-IMPLEMENTED stub) plus
  `e2e-list-controls` multi-site fixtures + a `location` in the sandbox + 3
  assertion flips, red at the item-64a "bar visible while cards exist" assert.
  Nothing implemented yet — see the "Next session" section.

## Next session — what is left after 62/63/64 (merged on main, PR #50)

**Mandatory first step, unchanged: review the previous session's diff before
writing code** (`WORKLIST.md` "Mandatory first step"). The 2026-09-25 review
pass is the proof it pays: it found that item 59's list-format fix shipped
**Firefox-only** and that the Chrome fixture that should have caught it was a
whole-store merge stub; the 2026-09-26 pass found three more (the dead
listing-only guard, the unrequested `allIdsSite`, the nhentai legacy checkbox
on the five added hosts).

**Items 62/63/64 are DONE** (both trees, all previously-red tests green), the
2026-09-26 review pass closed its three follow-up defects, and **items 65 and
71** have landed. What is left, in the order I would take it:

0. **One open question first — item 71's UX choice.** Item 71 shipped the
   "range block + on-page Select" reading; if the owner wants the range block
   *alone*, that is a wording change to `#selectionPointer`, not a rebuild.
   (Item 66 needed a go-ahead too; the owner granted it and it landed as
   3.10.4 / 1.4.4.)
1. **Item 40 is DONE** (test-only, both trees): `scripts/e2e-popup.js` now
   bootstraps a listing page and reaches the panel **Save offline** *click
   handler* (62a) — job payload, queued notice and the already-downloaded
   prompt are pinned offline. Recorded scope note: the panel's listing
   **Download selected** click, the PDF-merge warning path and the
   similar-galleries panel are still content-script-harness-only, each now a
   small follow-up on top of the same stubs.
2. **Items 68 / 70 are DONE best-effort** (3.10.5 / 1.4.5) — the spec pass both
   asked for never happened, so the next session's cheapest high-value move is
   to *review the assumed defaults* with the owner (they are listed in
   `IMPROVEMENT_BACKLOG.md` → "Items 68 + 70"): the 200-row window, the search
   haystack (title + id + tags, all terms must match), the five date buckets,
   the status list, the history-sourced mark, and the harvest's 2000-item /
   40-round bounds with an off-by-default "Scroll for me". Each is a local
   change. The live checks these items added to the 42/58 pass are listed in
   `WORKLIST.md` under that heading.
3. **Items 42/58** — real-browser pass. New checks added by 62/63/64 are
   listed in `WORKLIST.md` under the 42/58 heading (per-site card controls on
   real listings, the hitomi block-boundary evidence flag, the gallery-page
   button's placement, `allIdsSite` behaviour); item 40 moved the panel
   Save-offline *click* off this list.

**Locked design decisions (kept from the 62/63/64 recon — do not re-litigate):**
1. **62a (panel header):** primary "Save offline" = direct single-gallery
   download with list-mode format/template (`readListSettings`), history guard
   ON (fresh `readHistory` + `toGalleryKey(id, source.site)` → confirm →
   `redownloadIds:[id]`), always `separate: true`; secondary (Alt) = focus
   `#downloadFormat` to open the existing form. Label **"Save offline"** (must
   NOT match `DOWNLOAD_TEXT_RE`, which starts with "download").
2. **62b (site gallery page):** the second control after Bookmark
   (`nhdw-title-save`), wired with a per-attribute guard so a re-run cannot
   double-inject; `nhdw-title-save`/`nhdw-title-select` are in
   `OWN_UI_CLASSES`; rules in `css/titleBookmark.css`. Primary = the same
   `downloadAllDoujinshis` message with `site:`; secondary asks the worker to
   open the panel (`siteUiOpenPanel` — handled in BOTH trees now: the Firefox
   worker opens a panel tab, the Chrome worker calls `chrome.sidePanel.open`
   because a content script has no `chrome.sidePanel`). Do NOT port
   `PANEL_SOURCE_TAB_KEY` to Chrome.
3. **63 (card selectors):** `utils/listCards.ts` is the per-site table;
   `findCards()` dispatches on `getSourceForUrl(location.href).site` and
   returns a site with every card, so history (`partitionKnown(..., site)`,
   `toGalleryKey(id, site)`), bookmark writes (`site` + composite key) and the
   job payload (`site:`) are site-aware everywhere. The manifest carries a
   second `content_scripts` block for the five non-nhentai listing hosts.
   **`getGalleries.ts` (panel listing view) is OUT of scope for 63.**
4. **64a (Select all):** `#nhdw-select-all` beside Clear; the bar is visible
   whenever the page HAS listing cards.
5. **64b (title-page select):** the gallery page writes the BARE id into the
   same `chrome.storage.local.allIds`, stamped with a new **`allIdsSite`**
   key, and the wipe is site-scoped (never a persistent temp list).

**63 card-selector table (shipped — mirrors `src/utils/listCards.ts`):**

| site | mode | container | cover / link | title | id source |
|---|---|---|---|---|---|
| nhentai | link | (link's parent) | `a[href*="/g/"]` | `.caption` (inside the link) | `/g/(\d+)/` |
| hentaifox | card | `.thumb` | `a[href*="/gallery/"]` | `.caption` | `/gallery/(\d+)/` |
| imhentai | card | `.thumb` | `a[href*="/gallery/"]` | `.caption` | `/gallery/(\d+)/` |
| hentaiera | card | `.thumb` | `a.inner_thumb.img_box` | `.gallery_title` | `/gallery/(\d+)/` |
| hentaienvy | card | `article.hnv-gallery-card` | `.hnv-gallery-card__cover` | `.hnv-gallery-card__title` | `/gallery/(\d+)/` |
| hitomi | content | block inside `.gallery-content` | `h1 a` | `h1` | trailing number in `/<type>/<slug>-<id>.html` |

## Structural invariants (what the shipped code depends on — do not re-derive)

**Formats & naming**
- Four formats (`zip|cbz|pdf|raw`); legacy `"folder"` maps to `pdf` everywhere;
  `src/utils/downloadFormats.ts` is the single definition (registry, output
  mode, PDF-merge condition). `resolveJobFormat(override, stored)` is the ONE
  place a job's format is decided; `resolveListFormat()` the one place the
  list format is resolved. `listFormat` must never have a concrete
  `chrome.storage.get` default (unset = inherit the single-title format) but
  every reader must request the key explicitly (object-form gets only return
  keys named in defaults).
- **`allIds` is a transient selection, namespaced by `allIdsSite`** (3.10.0).
  The cards, the panel and a gallery page's **Select** all write BARE gallery
  ids into `chrome.storage.local.allIds`; `content.ts` and `preview.ts` wipe it
  only when the site namespace changes (`allIdsSite` != the current page's
  adapter site), so a selection survives same-site navigation and is dropped
  when the user moves to another site. It must never be persisted as history,
  bookmarks or any other durable store. **Every reader must ask storage for
  `allIdsSite`** — the bar reader (`listControls.readSelection`) once did not,
  which left the cross-site guard dead until the 2026-09-26 review fixed it.
- `effectiveSeparate = downloadSeparately || format === "raw"`; raw can never
  merge. `archiveLayout`: `flat` (single-title: pages at the archive root,
  `<clean title>.zip`) vs `nested` (shared batch archive: one folder per
  gallery). Entry names are built by `Downloader.#archiveEntryName`
  (`path + "/" + file` when nested) — the writer's `folder()` is decorative.
- Master folders: `rawMasterFolder` (default `NHDW`) and `archiveMasterFolder`,
  both driven by the one `listMasterFolder` UI switch in list mode; `""` = no
  wrap; `replaceSpaces` never rewrites a user-typed folder name.
- `sanitizeArtifactFilename` runs inside `#saveArtifact` for every artifact;
  history records store the SANITIZED name (`artifactRecordFilename`) so
  verify-before-skip can match disk.
- Name templates: checkbox UI builds canonical `"{a} - {b}"` order;
  `isCanonicalTemplate()` gates the checkboxes (odd separators/custom orders
  keep the manual field); `getDownloadName()` ends with
  `cleanEmptyDelimiters()` (item 39); `cleanName()` after. List template
  `listDownloadName` defaults to the `@inherit` sentinel.
- Merged artifact naming: `_DDMMYYYY` (`batchNameDate`, `applyBatchDate` never
  double-stamps), collisions grow `_part2…_part10` then Chrome `uniquify`;
  warn-first on an existing merged file (`{result:"existing"}` ↔
  `existingConfirmed`), multi-page merges keep the part number before the
  ` (lastPage)` marker.

**Download pipeline & lifecycle**
- MV3 split: the worker relays jobs to the **offscreen document**, which owns
  fetch/ZIP/PDF and uses **only `chrome.runtime`** — never storage/downloads/
  scripting/permissions there. The worker owns storage, `chrome.downloads`,
  scripting and permissions. The worker-fallback path (no `chrome.offscreen`,
  i.e. Firefox) wraps the SAME core.
- `src/utils/batchPipeline.ts` is the one shared batch core (`runBatchDownload`,
  `runPagedBatchDownload`, `resolveGalleryMetadata`, `buildRetryJob`); hosts
  inject all IO. Do not fork it.
- `chrome.downloads.download()`'s callback means "item created", **never**
  "file saved". Completion is awaited through `downloadControl.ts`
  (`startTrackedDownload` / `awaitDownloadCompletion`; offscreen relay in
  `AWAIT_DOWNLOAD_SLICE_MS` = 45 s slices — one message channel must never stay
  open near the MV3 5-minute limit; 4-minute cap then cancel).
- Raw mode: pages go through the download manager with `rawMaxConcurrent`
  (1–10, default 3), an interrupted page is retried, a gallery with a missing
  page is FAILED (never recorded).
- Blob artifacts save via the offscreen anchor (`saveArtifactSmart`) — NOT
  awaited; that is why the streaming writer's OPFS unlink is delayed (60 s) and
  why `revokeObjectUrlDelayMs` exists. The worker fallback uses JSZip +
  object-URL (document context) / base64 (service worker).
- Streaming ZIP (item 51): offscreen ZIP/CBZ assembly is
  `StreamingZipWriter` — OPFS when available (`navigator.storage.getDirectory()`),
  `MemoryZipSink` otherwise; peak RAM O(one page); production archives are
  STORE (image payloads are pre-compressed; the Downloader's generateAsync
  DEFLATE request is documented-ignored). `cleanup()` is called by the
  Downloader after a successful final save AND in its catch **only when
  `downloadName !== null`** (this instance owns the writer: the merged-batch
  final save, or a separate-mode gallery with its own writer). Intermediate
  merged galleries share one writer with `downloadName === null` and must
  never clean it up — a mid-batch failure/cancel used to wipe pages already
  collected and corrupt the final archive (fixed 2026-09-24, session
  `arena/01a0d31d-nh-dw-2-0`). `StreamingZipWriter.cleanup()` also awaits
  the write chain before releasing the sink.
- Session-only pause/resume — no durable restart resume; do not claim it.
- The source gallery tab must stay open (may be backgrounded) until its job
  completes; tab-context fetches prefer its Cloudflare-cleared session.
  Tab-first fetching stays; this is not a Cloudflare bypass and must never be
  described as one.

**Identity, history, failures**
- `src/utils/siteKeys.ts` is the one identity contract: composite
  `"<site>:<id>"` keys, default site `nhentai`, `toGalleryKey()` passes
  composites through (safe on both sides of every comparison). Legacy bare rows
  migrate transparently on next write. Never compare a bare id against a store
  directly; never key a file name off a composite key.
- Download history (`chrome.storage.local`): recorded ONLY on full success
  (separate mode per gallery; merged only when the whole job is clean);
  verify-before-skip (`verifyDownloadedFiles`, default ON, worker-side
  `downloadVerify.ts`, never imported by offscreen): a record only skips while
  `chrome.downloads.search` confirms the file exists; merged mode NEVER skips
  (warn-first instead). Skipped ids cost zero API calls; `partitionKnown`
  returns the original candidate strings.
- Failures: every failure names gallery + reason (`failedGalleries.ts`,
  session-persistent); **Retry failed** re-sends exactly those titles with the
  job's own settings, as separate files, past the history guard; `retryJobKey`
  includes the site. Batch metadata that resolves to non-gallery JSON fails ONE
  gallery (`requireGallery`), never the whole batch. User-facing errors are
  message-first everywhere (`errorMessage()`; never `String(plainObject)` —
  the `[object Object]` class of bugs).
- Per-row cancel (item 45 + review): cancel identity is the composite key on
  both sides; pipeline cancel marks are CONSUMED (batch loop on skip; handlers
  on direct enforcement; offscreen also when idle); `markBookmarksFailed` never
  demotes a `done` row. Worker-fallback limitation (accepted): a QUEUED
  single-title job cannot be cancelled there (no queue visibility).

**Bookmark queue (3.7.0+)**
- Two lists that must stay separate: the bookmark queue = **intent**
  (`chrome.storage.local["bookmarkQueue"]`, `{v:1, items, collapsed}`, survives
  restart) vs the offscreen job queue = **work in flight** (memory-only).
  Bookmark rows FEED `downloadAllDoujinshis`; they never replace the pipeline.
- The worker is the single writer; every mutation is a `bookmark*` message.
  `reconcileBookmarksAfterRestart` runs once per worker lifetime
  (`downloading`→`saved`; `done` re-checked against history; `failed` keeps its
  reason; order/selection/thumbnails/dock untouched).
- The Bookmark tab always downloads `separate: true`; format/master folder/
  template come from the list-mode settings (one source, no disagreement).
- Rows carry `site`; row identity is the composite key; the drag handle
  (`span.nhdwBmDrag`) is the only draggable element; array order = download
  order; a downloading row shows Cancel instead of Download.
- Paste box: bare ids, `site:id`, all six sites' URL shapes, every `cin.*`
  mirror (shapes not hosts), `?id=` bulk, `a-b` ranges; caps 200/range,
  500/paste, 2000 rows; unreadable tokens return in `rejected`.
- Import/export (`queueTransfer.ts`): union merge, local wins, imported rows
  appended, **nothing ever deleted**; queue via `bookmarkImport`, history via
  `historyImport` → `writeHistory()` (serialized write chain).
- `getActiveNhentaiTabId()` is mandatory for any tab lookup outside the
  preview flow (the Bookmark tab can be open on any website); enrichment reports
  `{resolved, skipped}` honestly.

**Multi-site (3.8.0/3.9.0)**
- One job carries ONE site; per-site adapters (`src/sources/*`) own metadata
  extraction, image URL generation, host/path allowlists (`cdnConfig` is
  per-adapter) and paste-box shapes; the core pipeline has no site-specific
  logic. hitomi: `gg.js` read at runtime as text (never executed), cached
  10 min, refused if its shape changes (`hitomiResolver.ts`) — never hardcode
  its servers or path prefix; metadata only from `galleries/{id}.js`. The
  adapter's `defaultFormat` field is not read anywhere (the user's format
  setting decides); it says `zip` like the other sites since 2026-11-24 — the
  old `raw` value never had an effect. Large archives rely on the streaming
  ZIP writer (item 51).
- Site header rules (`siteHeaderRules.ts`): an adapter's
  `getImageRequestContext()` becomes a session rule scoped to this extension's
  own requests (`initiatorDomains: [runtime.id]`) and that adapter's domains.
- Image fetches for Cloudflare-fronted sites go through the open tab
  (`tabImageFetch` pattern) so the browser sends its own Referer/cookies.
- Unpadded numbers in CDN fetch URLs, 3-digit zero-padded names on disk.

**UI surfaces**
- One document (`index.html`) renders popup AND side panel; `uiMode` default
  `sidepanel` (Chrome 116+, feature-detected; `action.setPopup("")` must be
  cleared for the panel behavior to apply). Tabs: Download | Queue | Settings.
  `preview.ts` re-bootstraps on tab activation/navigation; `.nhdwPanel` drops
  the fixed width. There is no "am I the side panel" API — the docked-launcher
  visibility keys off the `nhdwPanel` class (setting-driven proxy).
- Settings panes NEVER write on render — only explicit `change` handlers
  write; first paint uses `renderNamePreview(false)` / `renderTemplatePreview`.
- In-page controls: `listControls.ts` (per-card Download/Select/Bookmark +
  floating bar; idempotent `data-nhdw-controls` marker + debounced
  MutationObserver; selection shared via `chrome.storage.local.allIds`);
  `titleBookmark.ts` (gallery-page Bookmark button, all six sites, declarative
  anchor/selector table, no-ops when nothing matches, never on listing/reader
  pages).
- Firefox-only embedded UI (items 56/57): `siteUi.ts` header invoker + drawer
  on nhentai (anchored ONLY on `.navbar`), reusing `renderSettings` +
  `renderBookmarks`; `shipsSiteUi()` is the inert path in the Chrome tree — do
  not activate it there without a deliberate Chrome release. Desktop/mobile
  separation: mobile behavior only behind
  `(max-width:640px) and (pointer:coarse)`; never restructure shared DOM for
  mobile; Firefox queue-row CSS lives in `css/panelRenderers.css` under
  `:where(#queuePane, #nhdwSiteUiQueue)` (Chrome's `style.css` is unscoped).
- API key: optional, user-pasted, verified via third-party-safe
  `GET /api/v2/user`; `chrome.storage.local` only (never sync, never rendered
  back, never on CDN URLs); first-run gate with two explicit exits
  (`apiKeyGate`); an invalid key can never break a download (keyed routes fall
  through); one-shot server archives (`POST /api/v2/galleries/<id>/download`)
  are opt-in, keyed, ZIP/CBZ-only, single-gallery-only, fallback-on-any-failure.

**Filename guard (3.3.1/3.4.1 — see `FOLDER_NAMING_STUDY.md`)**
- Chromium bug 579563: any other extension's `onDeterminingFilename` listener
  makes Chrome ignore our `filename`. The guard is reference-counted: attached
  only while our own filenames are pending, detached on EVERY drain path
  (consumed, complete, interrupted/cancelled, failed creation, 30-min TTL,
  600-entry FIFO); idle worker = not in the naming chain. Foreign items get a
  bare `suggest()`; `suggest()` exactly once per event; never
  `suggest({filename:""})`. Session mirror `{v:2, pending, idToUrl, order}` in
  `chrome.storage.session`; re-attach after worker restart only with
  outstanding work. Firefox: no-op (event does not exist).

## Required real-browser verification (items 42/58 — owner-only)

Nothing here has EVER run in an agent sandbox; every real-browser claim in
this repo is an expectation until observed. Reload unpacked
`NHDW_Extension_v3.0.0` (Chrome 116+) / temporary-load the Firefox package.

**Naming guard (do FIRST — needs a second downloader extension installed):**
- 0A. With NHDW idle, another extension's download must not produce the
  "failed to name… another extension determined…" blame naming NHDW.
- 0B/0C. Worker console: `chrome.downloads.onDeterminingFilename.hasListeners()`
  is `false` idle, `true` mid-job (raw AND blob paths), `false` after
  completion/cancel-from-shelf.
- 0D. With the competitor installed: raw pages still land in
  `NHDW/<Title>/001.jpg`, ZIP keeps `<Title>.zip` (not blob-UUID). Known
  limit: a manager installed AFTER NHDW that actively suggests names still
  wins (Chrome's last-installed rule) — document, do not chase.
- 0E. Kill the worker mid-download: remaining files keep proper names
  (session-mirror re-attach). Accepted gap: one mis-named file possible inside
  the few-ms restart race (open question 1).

**List mode / formats:** separate files named from each gallery's own metadata
(ZIP/CBZ/PDF); merged = one archive; PDF-merge modal (default **Switch to
separate files**, "don't warn again" scoped to pdf+batch+multi only, count
warning fires FIRST on multi-page); folder wrap on/off for archives AND raw;
list template overrides single-title only; raw list mode = one folder per
title, merge disabled; side panel opens/resizes/follows tabs, Settings →
Popup switches back, Chrome <114 falls back silently; in-page card controls
survive infinite scroll and two-way selection sync with the panel, toggle-off
restores the legacy checkbox.

**Single/batch basics:** single ZIP/CBZ = title-named, pages at root; PDF
every page correct order/orientation; raw `NHDW/<Title>/001.jpg…`; two-column
popup (similar galleries fetch on click only; untitled related = `(Non-titled)
#id`); queue jobs serial with pause/resume across popup close; API key
valid/invalid/remove (never echoed); backgrounded source tab still completes;
CDN config fetched once per session + grant notice flow.

**Queue era (item 42):** bookmark three cards → restart machine → list/ticks/
dock identical; thumbnails paint from `t.nhentai.net` (no host permission
involved — confirm not CSP-blocked); "Open docked ↗" opens the side panel from
the popup and hides when the document IS the panel; paste `366224,177013` →
Download now → both land named by the list template; Add-to-queue with no
nhentai tab shows the "Open an nhentai.net tab" notice; auto-capture on a real
infinite-scroll page (including mid-page enable); bookmark icon survives
nhentai re-renders without duplicating; the gallery-page Bookmark button is
never injected twice.

**62/63/64 additions (new, 2026-09-25):** card controls + the floating bar on a
REAL listing of each of the five non-nhentai sites (Select box, bookmark icon,
Download button; **Select all** selects the page and the bar is visible before
anything is ticked). Start with the hitomi row — it is the only one with no
captured sample, so verify the `.gallery-content` block boundary and the id
parse before trusting the others. Then: a card **Download** on hentaifox /
imhentai / hentaienvy / hentaiera / hitomi really resolves and fetches through
that site's adapter (the job carries `site`, the file keeps the bare-id name);
the **bookmark icon** on a non-nhentai card bookmarks with that site (Queue row
shows the right site, and the same number on two sites stays two rows); the
gallery page's **Save offline** sits after our Bookmark in the site's own row
and does not inherit the site's Download styling; the panel's **Save offline**
click (NOT covered offline — see item 40) downloads with the list-mode format;
**Alt**-click opens/reveals the existing form (Chrome: the side panel; Firefox:
a panel tab); a listing selection survives opening a title on the same site and
is dropped when you switch to another site (`allIdsSite`).

**PR #48 additions (new):** per-row Cancel actually stops one gallery mid-batch
(others continue; the row shows Cancelled; **Retry then works**); a late cancel
after completion leaves the row `done`; OPFS streaming path on a large gallery
(real `navigator.storage` — confirm the temp file disappears ~60 s after the
save and the download is intact); `cleanEmptyDelimiters` on a real
`{language}`-missing template; Firefox: desktop pass (queue, history, bookmark
icon, in-page controls, header invoker + drawer, multi-site download, cancel)
AND Android matrix (grant prompt, drawer at 360px, keep-alive over 60s+ ZIPs,
content controls, toolbar opens drawer) → then `npm run sign:firefox`.

## Open questions (judgement calls a reviewer should look at)

1. **Naming-guard restart race** (accepted trade-off): an event inside the
   async session-read window after a worker restart gets Chrome's default
   name for that one file. How wide is the window in practice? (Step 0E.)
2. **TTL guess:** `ENTRY_TTL_MS` = 30 min — nobody has measured the slowest
   realistic gallery. Needs a data point, not a debate.
3. **`hasListeners()` is the only observation method** for naming-chain
   membership; it proves our state, not Chrome's.
4. **Manual saves of an in-flight image URL** get our recorded name (judged
   harmless; never observed).
5. **URL-keyed name map assumes URLs are unique per artifact** (true today;
   no guard if a future change reuses a URL across concurrent jobs).
6. **Raw format ships behind a "(testing)" label** until folder creation is
   confirmed on every platform (step 0f equivalent).
7. **Paginated Download All** (walks every page + 2-page count warning) is
   e2e-stub-asserted only.
8. **Items 68 + 70's assumed defaults** (3.10.5 / 1.4.5) — the owner has not
   seen a spec pass for either item. The four worth a second look: the search
   matches **title + id + tags** with every term required (an id term makes a
   numeric query broad), the date filter uses `addedAt`, the harvest's caps are
   2000 items / 40 rounds of 700 ms, and a harvest's ids are merged **in front
   of** an existing selection because `allIds` is the download order.
8. **Panel settings are write-only:** readers re-read at inject/open time; the
   "reload the page" hints are never asserted anywhere.
9. **The popup/panel harnesses drive hand-rolled DOM stubs** — layout, focus,
   `hidden` CSS and real listener ordering stay on the real-browser list.
10. **`downloadVerify.ts` never observed against a real `chrome.downloads`**
    (Windows backslash `filenameRegex` matching; `item.exists === false` for a
    deleted file — if `exists` were absent instead, recorded galleries would
    re-download forever: safe but silently slower).
11. **`resolveListFormat` behaviour change to confirm with the owner:** a user
    who set single-title CBZ/PDF/raw and never touched list mode now gets that
    format from listing pages too (documented intent, visible change; do not
    "fix" by persisting on render).
12. **`@types/chrome` pinned at 0.0.154 (2021)** — `chrome.sidePanel` /
    `storage.session` go through `(chrome as any)`; a bump restores type
    safety but risks churn.
13. **`npm run test:browser` has never run in this environment** (GitHub-hosted
    runners cannot launch the MV3 harness — CI is offline-suites-only by
    decision; the suite stays local).
14. **OPFS runtime behavior is mocked-only** (real `navigator.storage`, blob
    reads after `removeEntry`, quota limits) — joins the 42/58 list above.
15. **Worker-fallback cancel cannot reach a QUEUED single-title job** (no
    queue visibility outside offscreen) — recorded, not fixed.

## CI and workflow files (manual-commit only)

Never edit `.github/workflows/**` from an agent session — the push is rejected
for the WHOLE branch (`without workflows permission`). Write the intended file
into `NHDW_Extension_v3.0.0/ci/pending-workflows/`, describe it in
`ci/README.md`, and list it here. **Currently pending: nothing** (the
trigger-paths broadening was applied by the owner on 2026-09-04, commit
`840d79e`; the live workflow and the pending-workflows mirror are
byte-identical — keep them in sync on any future change).

## Do not

**Session discipline**
- Do not switch branches or push to a branch other than the current session branch.
- Do not read an optional storage key without requesting it. Object-form `chrome.storage.get(defaults)` answers ONLY the keys named in `defaults`, so a key with no default (e.g. `listFormat`) must be appended explicitly (`Object.keys(defaults).concat("listFormat")`); the reader then sees `undefined` and the documented inheritance stays observable. Item 59 shipped Firefox-only for four days because three Chrome readers skipped this.
- Do not write a storage stub that merges the whole store over the caller's defaults (`Object.assign({}, defaults, store)`) — it hides the rule above and hid the same defect. Use the shared key-scoped `scripts/test-support/storage.js` (both trees).
- Do not edit `.github/workflows/**` from an agent session (whole-push rejection); use `ci/pending-workflows/`.
- Do not `git show`/`git cat-file` the pre-sanitization capture commits in an agent session — the original titles trip content filters (working tree is sanitized; history is not).
- Do not add a `test/*.test.js` file without appending it to the explicit mocha list in `package.json`'s `test` script (a new file silently runs nothing and the suite still reports success).
- Do not run bare `npx mocha test/x.test.js` for verification — it uses a stale `build/test/`; only `npm test` runs `build:test` first.
- Do not let a settings pane write on render (`popupSettings.ts`, `options.ts`): only explicit `change` handlers write.
- Do not run `npm audit fix --force`, suppress deprecation warnings, or fork Mozilla's validator to silence the two remaining upstream warnings (`DEPENDENCY_MAINTENANCE.md`).

**Listing card controls, Smart Download, Select all (62/63/64)**
- Do not discover cards with one global selector: `findCards()` dispatches through `utils/listCards.ts` on the page's own adapter site, and every card carries that site.
- Do not compare a non-nhentai card's id against history/bookmarks without the site (`toGalleryKey(id, site)`, `partitionKnown(history, ids, forced, site)`), and never send a card/bar job without `site:` — a hentaifox id would be fetched through nhentai.
- Do not compose a **recorded** history id with the job's site: bare ids mean the default site (legacy pre-3.8.0 history), which is why the pipeline's `alreadySet` normalizes with `toGalleryKey(id)` and not `toGalleryKey(id, jobSite)`. The `redownloadIds`/force list is the opposite — it comes from the current page, so it IS site-relative and keeps composing with the job site. (Both directions are pinned in `test/batch-pipeline.test.js`.)
- Do not rename the internals behind the Bookmark tab's UI label: the storage key stays `bookmarkQueue`, the ids stay `#tabQueue` / `#queuePane`, the row classes stay `nhdwBm*`, the actions stay `bookmarkGet` / `bookmarkImport`, the export format stays `v1`. The 2026-09-26 item-65 test asserts this.
- Do not hide the floating action bar while the page still has listing cards: **Select all** lives there and would be unreachable. Hide it only when `findCards()` finds nothing.
- Do not decorate gallery or reader pages: `findCards()` resolves the page through `resolveListCardPage()` (site + target). A site's related-gallery markup matches its listing selectors (hentaiera `div.thumb > a.inner_thumb.img_box` with `.gallery_title`, hitomi `#related-content.gallery-content` with `h1.lillie > a`), so the tested guard — not the absence of card-shaped markup — is what keeps the controls on listings.
- Do not let `allIds` cross sites: stamp it with `allIdsSite` and wipe it when the namespace changes (cards, panel and the gallery-page Select all share it). Do not read `allIdsSite` without requesting it — object-form `get` answers only the named keys, so request it with an empty default exactly like `content.ts` / `preview.ts` / `titleBookmark.ts` / `listControls.ts` now do.
- Do not label the Smart Download control with anything starting with "download" (`DOWNLOAD_TEXT_RE` owns that wording and the anchor search); the label is **"Save offline"**, and its primary action must stay a single, always-separate job.

**Pipeline & downloads**
- Do not treat `chrome.downloads.download()`'s callback as "file saved" — use `startTrackedDownload`/`awaitDownloadCompletion` or the offscreen relay; never hold one `awaitDownload` message open longer than `AWAIT_DOWNLOAD_SLICE_MS`.
- Do not fork the download logic for any mode; everything calls the same `batchPipeline` core and `downloadFormats.ts` registry.
- Do not put `chrome.storage`, `chrome.downloads`, `chrome.scripting` or `chrome.permissions` in the offscreen document.
- Do not delete user files from a defective raw folder automatically, and do not record a gallery in the history unless every page completed.
- Do not remove or weaken the PDF-merge confirmation, and do not widen its "don't warn me again" flag beyond `pdf + batch + more than one title`.
- Do not reintroduce the "folder" output mode (legacy values keep mapping to `pdf`).
- Do not make the master-folder wrap mandatory again, and do not let list mode fall back to the page URL for a file name in separate mode.
- Do not remove tab-first fetching or claim Cloudflare bypass.
- Do not use `/api/v2/auth/*` or `/api/v2/user/keys`.
- Do not add `<all_urls>` (or any non-allowlisted host) to host/optional-host permissions; nhentai image hosts must validate as HTTPS `*.nhentai.net` origins; per-site adapters own their own allowlists.
- Do not expand web-accessible resources.
- Do not drop `action.default_popup` from the manifest (documented fallback for builds without `chrome.sidePanel`).

**Filename guard**
- Do not register `chrome.downloads.onDeterminingFilename` at worker startup or leave it registered while idle; attach only while own filenames are pending, detach on every drain path; never `suggest({filename:""})`; never `suggest` more than once per event.

**Identity & multi-site**
- Do not compare a bare id against history/bookmark/failure stores directly — wrap both sides in `toGalleryKey()`.
- Do not merge per-site jobs back into one mixed batch; one `downloadAllDoujinshis` carries one site.
- Do not key a file name, title or the `{id}` token off the composite `site:id` key (names use `splitGalleryKey(storeKey).id`).
- Do not drop `site` from `retryJobKey` (`undefined`/empty normalizes to `null`).
- Do not put site-specific logic in the core pipeline — it belongs in the adapter.
- Do not hardcode hitomi CDN subdomains (they rotate; fetch `gg.js` at runtime and cache with a TTL).
- Do not execute `gg.js` (regex-parse it; refuse an unknown shape) and do not read hitomi metadata from the rendered gallery page (it has no page list).
- Do not widen a site header rule beyond `initiatorDomains: [chrome.runtime.id]` + the adapter's own domains, and do not switch to the plain `declarativeNetRequest` permission (install warning).
- Do not re-propose doujin.io (owner dropped it; DRM).
- Do not try to bypass server-side cooldowns (Strategy A avoids them; Strategy B waits politely; never hammer).
- Do not delete the nhentai adapter before a second site downloads end-to-end (it is the regression control); do not run the lab clone as a second installed extension long-term.

**Cancel & streaming ZIP (PR #48 review)**
- Do not re-add bare-id cancel marks or bare-id matching to `cancelGallery` — composite `toGalleryKey` identity on BOTH sides everywhere.
- Do not let a cancel mark survive its job (consume-on-skip in the loop; consume-on-enforce in handlers). Do not add an "idle" consume to the WORKER fallback (between batch galleries `isDownloadFinished()` is momentarily true — a real mid-batch cancel would be swallowed; only the offscreen document has whole-job visibility via `jobRunning` + `queuedJobs`).
- Do not demote a `done` bookmark row (`markBookmarksFailed` skips settled rows).
- Do not unlink an OPFS temp archive instantly and do not remove the orphan sweep (the anchor save is not awaited; `cleanup()` unlinks after the 60 s grace; `create()` sweeps only `nhdw_archive_*.tmp` OLDER than the grace, before creating its own file).
- Do not make `StreamingZipWriter.generateAsync` honour caller compression options (streaming decides per entry at append time; production archives are STORE by design). Do not "fix" larger PNG payloads by re-buffering pages in memory.

**Bookmark queue**
- Do not merge the bookmark queue into the offscreen job queue, and do not make it write to `chrome.storage.sync` (100 KB/512-item cap would silently truncate).
- Do not reconcile the bookmark list on every read (once per worker lifetime on purpose), and do not reset a row's status when it is re-bookmarked (`duplicates` reports it; the row stays).
- Do not clear `bookmarkOverlay` in `readBookmarkState()` — only the `bookmarkQueue` storage-change event clears it.
- Do not put auto-capture back inside `injectCardControls()` (idempotent injection would make a mid-page enable collect nothing).
- Do not call `getActiveTabId()` from outside the preview flow — use `getActiveNhentaiTabId()`; a permission error is not a guard.
- Do not route a bookmark thumbnail into the download path (`t.nhentai.net` is display-only, deliberately absent from host permissions).
- Do not add a destructive import (union, local wins, append-only — a wrong file cannot wipe a queue).
- Do not let the Bookmark tab write the queue or the history itself (worker single writer; `bookmarkImport` / `historyImport` → `writeHistory()`).
- Do not move a similar row's bookmark button inside its `<label>` (a click would also tick the download checkbox), and do not give the drag-reorder row itself `draggable` (only `span.nhdwBmDrag`).
- Do not make the Bookmark tab download in merged mode (always `separate: true`).
- Do not send a queue group whose rows are all skipped (`download: []` produces no job).
- Do not re-add `bookmarkSetStatus` (removed as a handler with no sender).
- Do not re-add a second copy of an item-44/45 CSS block: exactly one definition per selector per tree, and the two trees compute the same declarations.
- Do not change `bookmarkPanel.ts` in one tree only — the file is byte-identical across Chrome and Firefox; Firefox's queue-row CSS lives in `panelRenderers.css` under `:where(#queuePane, #nhdwSiteUiQueue)`.

**Firefox tree**
- Do not modify `NHDW_Extension_v3.0.0/` (the Chrome source of truth) from a Firefox-only task, and do not backport Firefox deltas into Chrome without a deliberate Chrome release.
- Do not sync the Firefox version sequence to Chrome's numbers (independent AMO line).
- Do not duplicate settings/queue renderers in `siteUi.ts`; do not anchor the invoker outside `.navbar` or inside `.navbar-right`/`.navbar-collapse` (hidden at phone width); do not destroy the drawer DOM on disable; do not hide the popup Download tab.
- Do not restructure shared DOM for mobile; mobile behavior only behind `(max-width:640px) and (pointer:coarse)`; do not reintroduce `.nhdwActionBar`-style wrappers.
- Do not re-add real-browser jobs to GitHub Actions (hosted runners cannot launch the MV3 harness — 100% failure record).

## History pointers (one line per milestone → `IMPROVEMENT_BACKLOG.md` session logs + git)

- **3.2.0** settings-in-popup tabs · **3.3.0** raw master folder · **3.3.1**
  filename guard (`FOLDER_NAMING_STUDY.md`) · **3.4.0** list-mode parity +
  side panel + in-page card controls · **3.4.1** guard listener lifetime ·
  **3.5.0** download history + verify-before-skip + merged naming ·
  **3.6.0–3.6.4** named failures/retry, raw completion tracking,
  `[object Object]` sweeps, shared batch pipeline, one format decision per job,
  review items 28–36 · **3.7.0** bookmark queue (six-defect self-review) ·
  **3.8.0** composite `(site,id)` keys + `cin.*` mirrors pinned · **3.9.0**
  multi-site adapters (6 sites), bookmark icon + gallery-page button,
  43/44/52/41, item 48 per-site jobs, 39/45/51 (PR #48) + its review pass.
  **3.10.0** (PR #50, merged 2026-09-25) items **62/63/64** — per-site listing
  card controls (`utils/listCards.ts`), panel **Save offline**, gallery-page
  **Save offline** + **Select**, **Select all**, `allIdsSite` wipe — plus the
  Chrome port of item 59 (saved list format). **3.10.1** (2026-09-26, this
  branch) the PR #50 review pass: live listing-only guard, `allIdsSite`
  requested by the bar reader, nhentai-only legacy checkbox. **3.10.2**
  (2026-09-26, this branch) item 65: the third panel tab is **Bookmark** —
  UI copy only. **3.10.3** (2026-09-26, this branch) item 71: the list's
  shared-selection pointer + the List-mode hint, and the skip-guard identity
  fix (bare recorded id = default site). **3.10.4** (2026-09-26, this branch)
  item 66: the Bookmark tab's per-site filter (view-only + remembered choice +
  filtered Select all by composite keys). **3.10.5** (2026-09-26, this branch)
  items 68 + 70: search/state/date query, 200-row window + Show more,
  history-sourced already-downloaded ✓ with the filename, query-scoped Select
  all, `tags[]` on the queue; and the listing harvest (`#nhdw-harvest` +
  status + remembered scroll, observer collection, run-token Stop, persisted
  always-inactive `listHarvest` merged on reload). **3.11.x** (2026-09-26) the
  logo-lab tryout switcher + sigils. **3.12.0** (2026-10-14, this branch) the
  theme layer: `css/theme.css` (15 tokens + primitives), style.css value
  swaps, seated tabs, chips, options page themed, budget guard test.
- **Firefox:** 1.0.0 Android snapshot → 1.1.0 parity elevation (rebase onto
  Chrome src + audited delta) → 1.2.0 website-embedded UI (items 56/57, PR #44
  review) → 1.3.0 Chrome-3.9.0 backport → **1.4.0** Chrome-3.10.0 backport
  (62/63/64 card controls, Save offline, Select all) → **1.4.1** the
  2026-09-26 review fixes, same as Chrome 3.10.1) → **1.4.2** item 65, the
  Bookmark-tab rename, same as Chrome 3.10.2 → **1.4.3** item 71, same as
  Chrome 3.10.3 → **1.4.4** item 66, same as Chrome 3.10.4 → **1.4.5** items
  68 + 70, same as Chrome 3.10.5. Items 38 (options
  harness) and 59 (list-format readers) were Firefox-scoped fixes — 59 is now
  also in Chrome. `PORTING_AUDIT.md` +
  `FIREFOX_PARITY_PLAN.md` in the Firefox folder are the port's own records.
- **Dependency maintenance (2026-09-21):** Mocha 12.0.2 both trees, web-ext
  10.6.0 + scoped addons-linter 10.13.0 override (Firefox), audits 16→0 /
  5→0, two honest upstream warnings remain.
- **Captures:** all six initial sites captured + audited 2026-09-15…23 (the
  audit's findings live on in `ADAPTER_WIRING_PLAN.md` §1); capture files
  sanitized 2026-09-24.
