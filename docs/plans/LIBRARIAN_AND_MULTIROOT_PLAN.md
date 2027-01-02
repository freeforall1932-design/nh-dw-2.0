# Librarian Chat, Delegated Tasks, Slice Indexing & Multi-Drive Storage Plan

Builds directly on `INDEXER_PLAN.md` (Phases 1–6 shipped in PR #58) and `EXTENSION_PARSER_RESEARCH.md`, connecting `NHDW_Extension_v3.0.0/library.html` to the user's Colab-hosted `koboldcpp` backend (`freeforall1932-design/koboldcpp`, branch `arena/e3c891f5-koboldcpp`) while keeping all house invariants (`DESIGN_REFERENCE.md` theme budget, `test/manifest.test.js` host-permission guard, offline-first operation, and Chromium MV3 architecture).

---

## 0. Immediate `library.ts` Bug Fixes (Completed)

Before planning the next phases, two regressions in `NHDW_Extension_v3.0.0/src/library/library.ts` spotted during review were reproduced red-first in `test/library-ui.test.js` and fixed:

1. **Navigation rail section switching (`wireRail`)** — `document.querySelectorAll("main > section[data-name]")` matched `0` elements because `library.html` nests `<section data-name="...">` inside `<main class="libraryShell"><div id="libraryContent">`. Updated to `"#libraryContent > section[data-name]"`, fixing both rail button clicks and direct `library.html#queue` hash handoffs.
2. **Browse `#showMore` visibility (`renderResults`)** — `more.hidden = refs.length > shownCount` was inverted relative to `renderVisited()`, showing `"Show 0 more"` when `<= 200` titles matched and hiding pagination when `> 200` titles matched. Updated to `more.hidden = refs.length <= shownCount`.

---

## 1. KoboldCpp Colab Tunnel Integration (`freeforall1932-design/koboldcpp`)

### 1.1 What `concedo @ 91c5c0e8` Already Provides (Verified Post-PR #1, PR #2 & Upstream Sync)
Inspection of `colab.ipynb`, `koboldcpp.py`, and `library-app/{README,MODEL,HANDOFF,WORKLIST,WORKLOG}.md` + `library-app/librarian.py` in `freeforall1932-design/koboldcpp` (`concedo @ 91c5c0e8`) confirms:
- **Upstream sync verified clean (`91c5c0e8`):** The manual merge of `LostRuins:concedo` (`0704171`) into `concedo` preserved all four custom `colab.ipynb` hooks (`Library Vision 8B (Library)` ×2, `KCPP_ENDPOINT_JSON`, 6 notebook cells).
- **Two ready-to-run multimodal presets in `colab.ipynb`:**
  - **Default selection:** whichever preset `library-app/NHDW_HANDOFF.md` §1 names as default (R5 — single source of truth for preset names, models, and context sizes; the Gemma preset text previously here is superseded).
  - **Dedicated Library Vision preset:** `"Library Vision 8B (Library)"` (Qwen3-VL-8B + `mmproj` — pinned weights/context per `NHDW_HANDOFF.md` §1 and `library-app/MODEL.md` (R5); documented there as strong on anime/doujinshi outfits, hair colors, and scene comprehension).
- **Tunnel + CORS + Capability Introspection:** Cell 3 wraps `./koboldcpp_linux ... --remotetunnel`, captures `https://*.trycloudflare.com` (or `https://*.loca.lt`), prints `KCPP_ENDPOINT_JSON: {...}`, and writes `/content/koboldcpp_endpoint.json`. The fork's `koboldcpp.py` (PR #7) allows same-origin or an explicit `--cors-origin` allowlist only (R1) — it never reflects arbitrary origins, so the Colab launch carries `--cors-origin chrome-extension://<id>` and exposes `GET /api/extra/version` (`llm`, `vision`, `embeddings`, `jinja`, `protected`, `mcp`).
- **Companion CLI (`library-app/librarian.py`):** Zero-pip-install Python 3.9+ stdlib script supporting `index`, `find`, `tags`, `describe`, and `chat` against the tunnel's `/v1/chat/completions`.
- **Cross-Repo Ownership Boundary & Companion `.full.jsonl` / `.vecs.jsonl` Contract (Issue #61 / `koboldcpp` PR #3):** `nh-dw-2.0` owns the MV3 Chrome extension (`NHDW_Extension_v3.0.0/`), `library.html` UI, compact `INDEX_SCHEMA = 1` `<root>/library/<site>.jsonl` catalog, and **additive `<root>/library/<site>.full.jsonl` full-metadata export** (`src/library/fullCatalogExport.ts`, `Settings -> Export librarian .full.jsonl`, and `tools/indexer/export-full.js`). `freeforall1932-design/koboldcpp` (`arena/8ce23fba-koboldcpp`, PR #3, `library-app/NHDW_HANDOFF.md` / Issue #61) owns the Colab VLM/Embeddings backend + headless `library-app/librarian.py` companion (`<= 448px` JPEG q85 context budget, `<= 5` images/index call, `<= 4` images/find call, text-only rerank windows `<= 200` titles+tags/call, `snowflake-arctic-embed-s-Q4_0.gguf` co-loaded embeddings, `<root>/library/<site>.vecs.jsonl` text-vector cache for `find --recall`, and `<root>/library/visual-tags/<site>.jsonl` sidecars keyed by `"<site>:<id>"`). In `<root>/library/`, `libraryStore.ts` (`isCatalogIndexFileName`) parses `<site>.jsonl` while skipping `<site>.full.jsonl`, `<site>.vecs.jsonl`, and `*.tmp` (cleaning up companion `.full.jsonl` / `.vecs.jsonl` / `*.tmp` when `deleteIndexFile(site)` removes a site).
- **Delivered Backend Model Menu & KV/Context Budget (Issue #61):**
  - **Primary (`index`/`find`):** `Library Vision 8B (Library)` (pinned weights/context per `NHDW_HANDOFF.md` §1 — R5, this plan does not restate menu values; Q5_K_M optional if ~1 GB extra VRAM headroom is needed).
  - **Default (`colab.ipynb` first dropdown):** per `NHDW_HANDOFF.md` §1 (R5 — supersedes the Gemma4 E4B default text previously here; Budget VLM and co-loaded embeddings likewise per that section).
  - **`library.html` Parity Checklist (Issue #61 §3):** resize every outbound image to `<= 448 px` JPEG (`OffscreenCanvas` / thumb derivatives only, never raw scan pages); `<= 4` images per scoring call; cap chat-panel history to `system + ~10 turns`; library size `N` never enters a single context window; keep `stream: true` SSE; mirror `librarian.pack_slice`'s dual `.pack` header support (`pages[{off,len}]` or parallel `offsets[]`/`sizes[]`) if reading `.pack` files directly.

### 1.2 Zero-Permission Browser Connection (Preserving `test/manifest.test.js`)
- `test/manifest.test.js` enforces that `host_permissions` stay scoped to supported gallery hosts and `optional_host_permissions` stay scoped to `https://*.nhentai.net/*`.
- Because the fork's KoboldCpp launch is given `--cors-origin chrome-extension://<id>` (same-origin or explicit allowlist only — it never reflects arbitrary origins; R1, 2027-01-02), **`library.html` can `fetch()` directly to `https://<slug>.trycloudflare.com` (and `http://localhost:5001`) using standard CORS with zero changes to `manifest.json`**.
- **Connection UX in `Settings` & `Chat` header:**
  - Single paste input accepting **either** the bare `https://*.trycloudflare.com` URL **or** the full `KCPP_ENDPOINT_JSON: {...}` line copied from Colab output (extracting `url`, model label, and capabilities when present). **Parser/token rules (R4, landed 2027-01-02; verified against `colab.ipynb` cells 5–7):** the printed line's `api_key` is **always masked** (`"***"` — the real token is written only to `/content/koboldcpp_endpoint.json`, never to stdout), so a pasted line never carries a usable token by itself: treat masked/absent `api_key` as **no token** (never send `"***"` as a Bearer value), and when the endpoint is protected the user supplies the real token separately (their `ApiPassword` value / `koboldcpp_endpoint.json`). Password semantics mirror the backend: no `ApiPassword` configured = public generation routes; a configured `ApiPassword` requires `Authorization: Bearer <token>` (the capability probe reports `protected`). The core token reuses the §1 slot-client token–URL binding: pasting a new tunnel URL clears the token bound to the previous session's URL, so a stale Colab session's token never silently carries over.
  - `"Test connection"` probes `GET /api/extra/version` + `GET /api/extra/true_max_context_length` and displays live capability pills: `Connected · <probed model> · Vision ✓ · Embeddings ✓ · <probed ctx>` (or `Offline — local catalog search still works`).
  - If the user ever falls back to LocalTunnel (`*.loca.lt`), client requests include `bypass-tunnel-reminder: true` so LocalTunnel does not return its HTML interstitial instead of JSON.

### 1.3 KoboldCpp Backend Items Delivered in `koboldcpp` PR #3 (`arena/8ce23fba-koboldcpp`, Issue #61)
*(Originally identified during `concedo` audit; all five resolved on the `koboldcpp` side in PR #3 and documented in Issue #61:)*
1. **Preset + Embeddings checkbox conflict (`has_checked_box` in Cell 3):** Checking `LoadEmbeddingsModel = True` flips `has_checked_box = True`, skipping the entire `if not has_checked_box:` preset block so **no text LLM or vision `mmproj` loads**. Conversely, leaving checkboxes unticked loads the preset without `--embeddingsmodel`, leaving `POST /v1/embeddings` inactive. Cell 3 needs an independent `CoLoadEmbeddings = True` toggle that appends `--embeddingsmodel` (~33 MB VRAM) even when using a preset `Template`.
2. **Prebuilt binary vs. repo `koboldcpp.py`:** Cell 3 downloads `LostRuins/koboldcpp/releases/latest/download/koboldcpp-linux-x64` rather than running `koboldcpp.py` from the fork. Any Colab helper changes must live in `colab.ipynb` (or CLI flags passed to `koboldcpp_linux`), not only in `koboldcpp.py`.
3. **Readiness race (`elif` in Cell 3):** `koboldcpp.py` (`L13525-L13536`) prints `Your remote tunnel is ready, please connect to https://...` on one line when model loading finishes after `cloudflared` startup; Cell 3's `if not KOBOLDCPP_ENDPOINT_URL: ... elif endpoint_status != "ready"` misses single-line URL+ready output. Switching `elif` to `if` and verifying `http://127.0.0.1:5001/api/extra/version` (`llm == True`) fixes premature/stuck status reporting.
4. **Public tunnel security & Cloudflare `524` idle timeout:** Public `*.trycloudflare.com` URLs are unauthenticated unless `--password <token>` is passed; adding an optional auto-generated/user-set `ApiPassword` (`--password`) protects Colab GPU quota, and streaming SSE (`stream: true` on `/v1/chat/completions`) prevents Cloudflare's ~100-second idle timeout during multi-image VLM prefill.
5. **`--jinja` flag:** Passing `--jinja` enables native OpenAI `tools` parsing in KoboldCpp when supported by the GGUF template.

### 1.4 Model Baseline & True Multimodal Vision (Explicitly Vision, NOT OCR)
- **Colab Default Model + Model-Agnostic Switching:**
  - Colab uses the default preset named in `library-app/NHDW_HANDOFF.md` §1 (R5 — single source of truth; supersedes the Gemma4 E4B default text previously here) out of the box, while allowing the user to switch to any other vision-capable or text model (`Qwen3 VL 8B (Vision)`, larger 12B–24B models, etc.).
  - **Context-size default (owner decision 2027-01-02; handoff §8.3):** `CustomCtxSize=24576` (24k) for the Library Vision preset — verified settable (the notebook dropdown already lists `24576` with allow-input, `koboldcpp.py --contextsize` accepts any integer in `[256, 524288]`, and `24576` is in the GUI context list; only `--agent` launch safeguards force ≥32768, which is not the Librarian launch path). Fallback: `16384` on VRAM-tight presets (owner rule: 24k if possible, else 16k). Backend-only choice — the extension's image/context budgets are context-independent; the notebook param itself lives koboldcpp-side, and this records the decision for whoever sets it.
  - `library.html` never hardcodes a model name: it queries `GET /api/extra/version` on connect, inspects `vision: true | false`, and enables multimodal visual scanning whenever any vision projector (`--mmproj`) is active.
- **Why True Vision (VLM) Is Required Instead of OCR:**
  - OCR only extracts printed text and fails completely on visual memories of art, colors, outfits, hair, poses, or page coloring.
  - **Concrete Reference Scenario (Owner Spec):** *"I remember the thumbnail is a kid in a sundress with white hair, colored on the thumbnail only — NOT full color."*
  - How the pipeline executes this exact query:
    1. **Cross-Modal Tag & Negative-Tag Inference:**
       - *"colored on thumbnail only, not full color"* → adds **`MUST_NOT` / strong negative penalty on `tag:full color`** (eliminating full-color webtoons/CG sets immediately).
       - *"kid, sundress, white hair"* → probes each mounted source's tag dictionary (`IndexTag[]`): if the source carries matching tags (e.g. `white hair`, `sundress`, `sole female`, `loli`), they are added as **weighted `SOFT_BOOST` signals** (never hard `AND` filters, because sites like `nhentai` often omit hair-color and clothing tags completely).
    2. **Sub-Millisecond Canvas Chroma Pre-Check (`colorCoverMonochromeInterior`):**
       - Before spending Colab GPU tokens, `library.html` (or the C# host) computes HSV saturation on cached thumbnails + early sample pages (`2–5`):
         - Cover saturation `> 0.10` (**colored thumbnail ✓**) AND interior sample pages `2–5` saturation `< 0.04` (**monochrome interior ✓**). Runs at thousands of images/sec locally and filters out both monochrome covers and untagged full-color works.
    3. **VLM Visual Attribute Scan & Persistent Synthetic Visual Tags (`vtag:*`):**
       - Candidate thumbnails (and pages `2–3` from `1–5` sample packs) are sent in compact 4-image batches to the Colab VLM (`POST /v1/chat/completions` with `image_url`), asking it to verify visual attributes (`white/silver hair`, `sundress`, `colored cover`, `monochrome interior`) rather than reading text.
       - Verified visual traits are saved into `<root>/library/visual-tags/<site>.jsonl` (`vtag:white hair`, `vtag:sundress`, `vtag:color-cover-mono-pages`), permanently enriching sparse-tag indexes (like `nhentai`) so subsequent searches match instantly offline.

---

## 2. Mihon-Style Source Indexing Management & Mihon Extension Feasibility

### 2.1 First-Class `Sources` Rail Section
Promote source management out of `Settings` into a dedicated `Sources` rail entry (`Browse | Chat | Sources | Bookmarks | History | Queue | Settings`), modeled on Mihon's `Browse -> Sources`:
- **Installed / Built-in Sources list:** One row per registered adapter (`nhentai`, `hitomi`, `hentaifox`, `hentaiera`, `imhentai`, `hentaienvy`, `tailspace`, plus declarative multi-source descriptors), displaying:
  - Capability badges (`Full Snapshot`, `Tag-Slice Harvest`, `Delta Watch`, `Thumbs`, `Sample Pages`).
  - Installed offline slices & row counts per mounted drive (`D: 14,200 rows · E: 88,400 rows`).
  - Actions: **`Build offline slice…`**, **`Import .jsonl / .gz`**, **`Refresh watches`**, **`Verify dead marks`**.

### 2.2 Can We Support Mihon Extensions (`eu.kanade.tachiyomi.extension.*`)?

| Approach | Feasible in MV3? | Engineering Verdict |
|---|---|---|
| **Direct execution of Mihon `.apk` / `.dex` packages** | **No** | Mihon extensions compile Kotlin into Android Dalvik `.dex` bytecode calling JVM/Android APIs (`okhttp3.Interceptor`, `org.jsoup.Jsoup`, `app.cash.quickjs`, Android `WebView` Cloudflare interceptors). Chrome MV3 has no ART/JVM runtime, forbids remote/dynamic code execution under CSP, and still gates cross-origin fetches by Chrome `host_permissions`. |
| **Porting Keiyoushi's `lib-multisrc` theme engines + JSON source manifests** | **Yes — Primary Path (~80% ecosystem leverage)** | As documented in `EXTENSION_PARSER_RESEARCH.md`, ~70–80% of Keiyoushi's 1,000+ extensions are thin configuration subclasses of **4 shared engines** (`Madara`, `MangaThemesia`, `WPComics`, `FoolSlide`) plus gallery JSON/HTML shapes (`NextData`, `ReactRouter`, `GalleryCard`). Implementing **4 pure-TS theme-family engines** (`src/sources/multisrc/`) + an offline build-time converter (`tools/indexer/import-keiyoushi-multisrc.js`) that extracts `{ id, name, lang, baseUrl, theme, selectors, pagination, dateFormat }` from `keiyoushi/extensions-source` gives hundreds of compatible source definitions without hand-writing parsers per site. |
| **Optional Suwayomi-Server / Mihon Backup (`*.tachibk`) Bridge** | **Yes — Power-User Companion** | Users who specifically need a real JVM Mihon `.apk` extension (e.g., custom QuickJS cipher decryptors) can point `Sources -> External Companion` at a local/Colab **Suwayomi-Server** GraphQL/REST endpoint (which runs real Mihon APKs natively) or import `.tachibk` backups directly into the Library index. |

**MV3 Host-Permission Rule for Add-On Sources:** Core built-in sites use existing `manifest.json` `host_permissions`. User-added declarative `multisrc` descriptors never add `<all_urls>`; they harvest through **tab-assisted execution (`activeTab` + user click on an open tab of that domain)** — the exact zero-broad-permission model already proven by `chapters.html` (`test/manifest.test.js`).

---

## 3. Offline Tag-Slice Indexing & Configurable Asset Tiers

Users rarely want to mirror an entire 600k-gallery site when they only read a specific niche (e.g., `nhentai` · `language:english` + `tag:wholesome` + `tag:vanilla`).

### 3.1 Slice Builder UI (`Sources -> Build offline slice…`)
1. **Pick Source & Query Slice:** Choose site (e.g. `nhentai`), positive/negative tags (`+language:english +tag:wholesome +tag:vanilla -tag:netorare`), optional page-count bounds, and max pages/galleries cap (with live pre-flight count & disk size estimate).
2. **Choose Offline Asset Profile:**
   - `[x]` **Metadata (`title` + `tags` + page count + upload date)** — *Always included* (~180–250 bytes/gallery; 10,000 titles ≈ 2.2 MB `.jsonl`).
   - `[x]` **Cover `thumbnail`** — *Default on* (~25–45 KB/gallery; 10,000 titles ≈ 350 MB).
  - `[ ]` **Sample pack (`<root>/samples/.../*.pack`)** — *Optional, off by default* (owner spec 2027-01-02; supersedes the old `1-5`/`6-10`/`1-10` radio presets). When enabled, two sliders (**1–1000** each — long multi-story titles run far past 100 pages): **start page** (first saved page — jump past cover/credits to where the story starts) and **pages to save** (how many). Defaults: start `1`, save `5` (the old `1–5` preset; `6–10` = start 6/save 5, `1–10` = start 1/save 10). The requested range resolves against the title's real length (`samplePack.ts:resolveSampleRange`): the end clamps to the title's last page — e.g. start 1/save 1000 on a 20-page title stores pages 1–20 and is a **complete** pack (treated as a full download of that title); anything else is a **partial** pack. A start page beyond the title saves nothing. A pack is literally the download constrained by the sliders — same file format as a normal download — stored **chunked a few pages per load** (§3.2).
3. **Target Drive Selector:** Choose which mounted volume (`D: Main Library`, `E: Cold Vault`, or `Browser OPFS`) receives this slice.

### 3.2 On-Disk Schema & Avoiding Tiny-File Filesystem Bloat
- **Slice Index File (`<root>/library/slices/<site>__<sliceId>.jsonl`):**
  - Backward-compatible extension of `INDEX_SCHEMA = 1` (`src/library/indexFormat.ts`): `_meta` adds optional `slice: { id, label, includeTags, excludeTags, assets: { thumbs: boolean, pack: { enabled: boolean, startPage: 1-1000, pageCount: 1-1000 } }, updatedAt }`.
- **Sample Image Pack Storage (`<root>/samples/<site>/<sliceId>.pack` + `.idx` OR bucketed `<root>/samples/<site>/<prefix2>/<id>.cbz`):**
  - Storing 50,000 loose image files (`10,000 galleries × 5 pages`) directly on an external NTFS/exFAT USB drive (`E:`) causes severe directory-table lag and 4 KB/32 KB cluster slack.
  - Instead, when the optional pack feature is enabled, each gallery's resolved range (slider start/count clamped to the title length, §3.1) is stored as **chunked uncompressed/store-mode mini-archive files `<root>/samples/<site>/<id_shard>/<id>__<start>-<end>.pack`, a few pages per chunk file/load** (default 3 pages per chunk, or 1 by 1) + indexed in `<root>/library/assets-ledger.jsonl`. The chunks together — complete or partial — are the stored unit: literally the download constrained by the sliders, a **partial download** unless it covers the whole title, never loose per-page sample files. Legacy `sampleRange` presets map onto sliders (`none`→disabled, `1-5`→start 1/save 5, `6-10`→start 6/save 5, `1-10`→start 1/save 10).
  - Header (R3 freeze, **chunked legacy-compatible** in `samplePack.ts`): each chunk file is a fixed **128-byte JSON header** (`offsets`/`sizes` (+ `exts` unless all-jpg), absolute offsets, NUL-padded) then concatenated WebP/JPEG blobs; entry *i* holds page `chunkStart + i`, with the chunk start carried by the filename range exactly as koboldcpp's `pack_slice` expects. Chunking (a few pages per file) is what makes this fit — 1000 entries' offsets could never fit one 128-byte index. Per-file reading is therefore already compatible on the koboldcpp side; the remaining P1 item is discovering the chunk covering a wanted page (preset `find_pack` ranges like `1-5` do not cover arbitrary slider ranges) and validating against real writer chunks. `parseSamplePack` also reads `pages[...]` first-128 indexes and the earlier v2 footer-index shape.
  - Result: **chunk files of a few pages each instead of up to 1000 loose files (and no giant single file)**, and **partial reads of the same bytes for both readers** — instant `Blob.slice(offset, end)` / `readSamplePackChunksPage` extraction in `library.html` for the offline Preview lightbox (user partial read), and the same pages fed to KoboldCpp Vision by the Librarian sample stage. Core resolver + codec landed (`src/library/samplePack.ts`, `test/sample-pack.test.js`); pack file IO + Slice Builder landed (`src/library/sliceHarvest.ts` + Sources rail § Slice Builder panel — 1–1000 sliders, chunk downloads under `samples/<site>/<shard>/`, assets ledger, chunk-read Preview; `test/slice-harvest.test.js`). Remaining Phase 8: harvest query → slice `.jsonl` rows/thumbnails, Sources list management, first `multisrc` engine.

---

## 4. Multi-Drive / Flexible Storage (`D:`, `E:`, OPFS) & Reconnect Duplicate Reconciliation

### 4.1 Multi-Volume Architecture (`src/library/volumeManager.ts`)
Replace the single `"dataRoot"` handle in `src/library/dataRoot.ts` with a **Multi-Volume Registry** (auto-migrating any existing single `"dataRoot"` handle seamlessly into Volume #1):

- **IndexedDB `volumes` store (`LIBRARY_DB_VERSION = 4` in `libraryDb.ts`):**
  ```ts
  export interface RegisteredVolume {
      volumeId: string;          // Matches <root>/.nhdw-volume.json UUID
      label: string;             // e.g. "D: Fast SSD", "E: External 4TB"
      handle: FileSystemDirectoryHandle;
      role: "primary" | "secondary"; // New downloads/slices default to primary
      addedAt: number;
      lastOnlineAt: number;
  }
  ```
- **Self-Identifying Volume Marker (`<root>/.nhdw-volume.json`) & Per-Volume Ledger (`<root>/library/volume-ledger.json`):**
  - Every root owns its own self-contained `library/`, `thumbs/`, `samples/`, and `archives/` directories plus `volume-ledger.json` recording:
    - `slices`: `{ sliceId, site, queryKey, exported, rowCount, sha256 }[]`
    - `samples`: `{ key: "site:id", range: "<start>-<end>" (resolved slider range, §3.1), bytes, updatedAt }[]`
    - `archives`: `{ key: "site:id", relPath, format, bytes, savedAt }[]`

### 4.2 Unplugged Drive Behavior (`E:` Offline -> `D:` Runs Cleanly)
- **Live Liveness Probe (`probeVolume`):** On Chromium/Windows, a persisted `FileSystemDirectoryHandle` for an unplugged USB drive (`E:`) can still return `queryPermission() === "granted"` until an actual directory read is attempted. `probeVolume()` therefore runs both `queryPermission({ mode: "read" })` **and** `handle.getFileHandle(".nhdw-volume.json", { create: false })`.
- If `E:` throws `NotFoundError` / `NotReadableError` / `SecurityError`:
  - `E:` is marked **`status: "offline"`** for the current session (never removed from IndexedDB, never treated as data loss, zero modal errors).
  - `library.html` loads all indexes, thumbnails, sample packs, and archives from online **`D:`** (plus OPFS if configured), showing a quiet status pill in `Settings` / `Sources`: `D: Online (Primary) · E: Unplugged (skipped)`.
  - If the unplugged drive *was* `"primary"`, writes automatically route to the next online writable volume (`D:`) and record those writes in `D:/library/volume-ledger.json`.

### 4.3 Reconnect Reconciliation & Duplicate Cleanup (`E:` Plugged Back In)
When `E:` comes back online (detected on `library.html` open, `Rescan drives`, or `visibilitychange`):
1. **In-Memory Live Merge (Immediate, Non-Destructive):**
   - `loadAllVolumes()` reads `D:` and `E:` ledgers and indexes. Duplicate gallery rows `(site, id)` merge in memory (keeping the richest tag set / newest `exported` stamp) so Browse and Chat work immediately without double cards.
2. **3-Tier Cross-Volume Duplicate Diff (`src/library/volumeReconcile.ts`):**
   Compares `D:`'s `volume-ledger.json` against `E:`'s `volume-ledger.json` in `O(N)` map lookups (no multi-GB file hashing required):
   - **Duplicate Archives:** Same canonical `site:id` (e.g. `nhentai:366220` downloaded to `D:` while `E:` was unplugged, when `E:` already had `nhentai:366220`).
   - **Duplicate / Superseded Index Slices:** Identical `site + queryKey` slice on both `D:` and `E:` (or `D:` holds a newer delta of a slice whose base lives on `E:`).
   - **Duplicate Sample Packs / Thumbs:** Same `site:id` sample pack (`1–5` or `1–10`, including subset detection where `E:`'s `1–10` already covers `D:`'s `1–5`!).
3. **User-Confirmed Duplicate Cleanup Banner & Drawer:**
   - Non-blocking notice bar at top of `library.html`:
     > **`E: External 4TB` reconnected — 38 duplicate archives (1.64 GB), 1 overlapping index slice, and 120 sample packs exist on both `D:` and `E:`. `[Review & Free Space]`**
   - Clicking **`Review & Free Space`** opens the Reconciliation Drawer with one-click safe actions:
     - **`Keep E:, delete redundant copies on D:`** (typical workflow when `D:` acted as temporary staging while `E:` was unplugged)
     - **`Keep D:, delete redundant copies on E:`**
     - **`Move new D: items to E: & clean D:`** (consolidates newly downloaded `D:` items onto cold storage `E:`!)
   - **Safety Invariant:** Before deleting any duplicate file on Drive X, the cleaner verifies the surviving copy on Drive Y via `getFile()` (`size > 0` and readable) **first**; deletion is never automatic without explicit user confirmation.

---

## 5. Librarian `Chat` Tab, `"Lost Classic"` Retrieval & Delegated `"Task"` Mode

### 5.1 Public-Library Catalog Terminal UX (`section[data-name="chat"]`)
- Follows `DESIGN_REFERENCE.md` strictly: zero new tokens in `css/theme.css` (`≤ 15` variables preserved), clean typographic hierarchy, high-density catalog result cards embedded inline in assistant replies (`Cover` + `Title` + `Matched Tags` + `Visual Match Note` + `[Preview Samples]` + `[Bookmark]`).
- **Mode Switcher next to the prompt bar:**
  - **`Ask Librarian` (Fast single/two-step Chat):** Instant natural-language catalog search, tag exploration, similarity recommendations, and slice stats (<2s latency).
  - **`Delegate Task` (Multi-step Deep Search — inspired by Gemini Android's delegated Task loop):** Autonomous multi-stage investigation for vague memories (*"Lost Classics"*), large shortlist curation, or batch visual verification, with a live collapsible **Task Progress Drawer** (`Plan -> Hard Filter -> Soft Rank -> Visual Scan (batch 1..N) -> Result Dossier`) and **`Pause` / `Steer` / `Stop`** buttons.

### 5.2 Solving the `"Lost Classic"` Problem (Hard Tags + Uncertain Tags + Rough Visual Memory)
Suppose the user remembers:
- **100% certain:** `language:english`, `tag:vanilla`
- **Uncertain guesses (some may be wrong!):** *"maybe `childhood friends` or `glasses` or `college`? Probably 20–40 pages, definitely not NTR"*
- **Rough visual memory:** *"Cover had a girl under a yellow/dark umbrella in the rain, or pages 2–3 opened at a train platform"*

A naive `AND` filter drops the book the moment **one** guessed tag is absent, while sending 10,000 covers to a VLM is impossible. We solve this with a **4-Stage Hybrid Retrieval Funnel**:

```
500,000+ Offline Rows (across D: + E:)
   │
   ▼  Stage 1: Hard Bitset Filter (invertedIndex.ts — <5 ms in JS)
12,400 rows matching MUST_HAVE (english + vanilla) & MUST_NOT (ntr, etc.)
   │
   ▼  Stage 2: Probabilistic Soft-Tag & Metadata Scorer (softRank.ts — <15 ms in JS)
      • LLM expands user's memory into weighted tag hypotheses + synonyms
        (e.g. childhood friends: +2.5, glasses: +1.2, kimono/raincoat: +0.8, pages 18..45: +1.0)
      • Scores via IDF-weighted soft-OR (missing a guessed tag NEVER eliminates a row!)
Top 250 Candidates
   │
   ▼  Stage 3: Semantic Embedding + Cached Visual-Tag Boost (<10 ms local / 1 HTTP call)
      • Optional cosine similarity via KoboldCpp POST /v1/embeddings (snowflake-arctic-embed-s,
        Float16 vectors = 768 B/row = 7.5 MB per 10k titles on disk)
      • Searches previously cached VLM visual-tag descriptions (<root>/library/visual-tags/<site>.jsonl)
Top 24–40 Visual Candidates (prioritizing rows with cached thumbs / sample packs 1–5)
   │
   ▼  Stage 4: VLM Visual Verification Loop (KoboldCpp VLM preset per `NHDW_HANDOFF.md` §1, + mmproj)
      • Phase 4a (Cover Grid / Batch Pass): Resizes 4 candidate covers at a time to ≤448px JPEG
        via OffscreenCanvas (~30 KB each) and asks VLM: "Score 0–10 how well each cover matches:
        'girl holding umbrella in rain'".
      • Phase 4b (Early Sample Pages 1–5 / 6–10 Deep Check): For top cover hits (or covers that
        are ambiguous text-only title pages!), extracts cached sample pages 1–5 from .pack and
        checks opening scene ("train platform opening").
      • Writes 1-line factual visual description into visual-tags/<site>.jsonl (canonical sidecar name, R2) so the library
        permanently "learns" every cover/sample it inspects!
   │
   ▼
Top 3–5 Ranked Matches + "Why It Matched" Evidence Cards (or 1 targeted narrowing question)
```

### 5.3 Why Our Gemini-Style `"Task"` Architecture Works Reliably on KoboldCpp (4B–24B Models)
 Gemini on Android delegates a high-level user goal to a background loop that plans, runs searches, inspects results, refines queries, and reports back. When adapting this to **KoboldCpp over a Cloudflare Quick Tunnel**, three real-world constraints apply:
1. **Small/medium open-weights models (4B–12B) drift if given a 25-turn growing chat history full of raw JSON tool outputs.**
2. **Cloudflare Quick Tunnels abort with `HTTP 524` if any single non-streaming HTTP request stays silent >100 seconds.**
3. **MV3 service workers terminate after ~30s of idle time without active ports.**

**Architectural Design (`src/library/librarianTask.ts`):**
- **Host in `library.html` + Web Worker (not MV3 background SW):** The open `library.html` tab stays alive for the whole research session, keeps `AbortController` responsive, and checkpoints `TaskRunState` to IndexedDB after every step so an accidental tab reload can resume from Step `k`!
- **TypeScript-Owned State Machine, Stateless/Bounded LLM Calls:**
  - TypeScript holds `TaskBlackboard` (`goal`, `hardInclude`, `hardExclude`, `softWeights`, `visualCues`, `inspectedIds`, `evidenceByGalleryId`, `budgetRemaining`).
  - Each KoboldCpp call receives **only** the compact `TaskBlackboard` summary (`≤ 2,500 tokens`) + the current step's candidate slice or 4 resized images, using **`stream: true`** (SSE heartbeats defeat Cloudflare `524`!) and **dual tool protocol**:
    - Native OpenAI `tools` when `GET /api/extra/version` reports `"jinja": true`, **with automatic fallback** to KoboldCpp's `response_format: { type: "json_object" }` structured action schema (`{ "action": "refine_weights" | "inspect_covers" | "inspect_samples" | "ask_user" | "finish", ... }`) so every GGUF model works out of the box.
- **Hard Guardrails & User Control:** Configurable step/image budget per Task (default: max `8` LLM rounds / `32` cover checks / `10` sample-pack checks, with a `"Scan 30 more candidates"` button if the book wasn't in the first wave).

---

## 6. Phased Implementation Roadmap (Red-First, Small PR Slices)

| Phase | Scope | Key Modules & Tests |
|---|---|---|
| **Phase 7 — Multi-Volume Storage & Duplicate Reconciler** | Upgrade `dataRoot.ts` -> `volumeManager.ts` (`D:`, `E:`, OPFS), `.nhdw-volume.json`, `volume-ledger.json`, graceful offline skip when `E:` is unplugged, and reconnect duplicate diff + cleanup drawer. | `src/library/volumeManager.ts`, `volumeReconcile.ts`, `test/volume-reconcile.test.js`, `test/library-ui.test.js` |
| **Phase 8 — Mihon-Style `Sources` Tab & Slice + Sample Pack Indexer** | Promote `Sources` to `#rail`; add Slice Builder (`title`, `tags`, `thumbnail`, optional `sample pack` with start/count sliders 1–1000 — core in `samplePack.ts`, pack IO + Slice Builder panel in `sliceHarvest.ts`), compact `.pack` sample storage, and first `multisrc` declarative source engine. Landed: Sources rail section + Slice Builder pack IO; remaining: harvest rows/thumbs, Sources list management, `multisrc` engine. | `src/library/sliceHarvest.ts`, `samplePack.ts`, `src/sources/multisrc/`, `test/sample-pack.test.js`, `test/slice-harvest.test.js` |
| **Phase 9 — KoboldCpp Connector + Librarian `Chat` & Soft-Rank Engine** | Add `Chat` rail section, `koboldClient.ts` (CORS SSE streaming, `KCPP_ENDPOINT_JSON` paste parser, `/api/extra/version` capability badges, `/v1/embeddings` optional index), and `softRank.ts` (`MUST` + `SOFT` IDF scorer + negative `full color` inference). | `src/library/koboldClient.ts`, `softRank.ts`, `test/kobold-client.test.js`, `test/soft-rank.test.js` |
| **Phase 10 — Delegated `"Task"` Loop & True VLM Visual Search (Not OCR)** | Add `Task` mode state machine (`librarianTask.ts`), HSV cover-color vs. interior-monochrome pre-filter, `OffscreenCanvas` cover/sample batching for Colab VLM (default VLM preset per `NHDW_HANDOFF.md` §1, or swapped VLM), persistent `visual-tags/<site>.jsonl` sidecar, and live Task Scratchpad UI. | `src/library/librarianTask.ts`, `visualVerify.ts`, `test/librarian-task.test.js` |
| **Phase 11 — C# Desktop `.exe` Host (`Nhdw.Desktop`)** | Build C# (.NET 8/9) + WebView2 desktop `.exe` mounting `library.html` directly with automatic GC, `AddHostObjectToScript` / JSON-RPC bridge, native `DriveInfo` `D:`/`E:` hotplug without folder-grant prompts, and GitHub Actions `windows-latest` single-file publish. | `desktop/Nhdw.Core/`, `desktop/Nhdw.Desktop/`, `ci/pending-workflows/` |
| **Phase 12 — `Hitomi-Downloader` Research & Sidecar Bridge *(12a Shipped; 12b Joins Phase 11)*** | **Phase 12a (Completed):** Audited `freeforall1932-design/Hitomi-Downloader` (`main @ 15ddfe53`), chose **Architecture A** (C# `Nhdw.Desktop` + `test` build `hitomi_server.api` / `hitomi_cli` sidecar + `.hds` JSONL history hook), and shipped `src/library/hitomiBridge.ts` + `Settings -> Import Hitomi history` (`test/hitomi-bridge.test.js`). **Phase 12b:** Wire live loopback/process dispatch inside `Nhdw.Desktop`. | `src/library/hitomiBridge.ts`, `src/library/backupIO.ts`, `test/hitomi-bridge.test.js` |

---

## 7. Standalone Windows `.exe` Track (C# Architecture + `gifscythe` Sandbox Lessons + `Hitomi-Downloader` Sidecar)

### 7.1 Lessons Verified from `freeforall1932-design/gifscythe` & Sandbox Toolchain Audit
Inspecting `freeforall1932-design/gifscythe` (`csharp/README.md`, `docs/planning/PLANNING.md` §2, `UNIVERSAL_AGENT_CONTEXT_v4.md`, `working_code/gifscythe/scripts/build_qt6_local.sh`, `SESSION_HANDOFF.md`) and probing this sandbox (`2026-12-03`) establishes the exact build reality:

1. **Why C++/Qt in the Sandbox Was Painful (`gifscythe` S36/S46):**
   - The Arena sandbox has no `apt`/root, no preinstalled Qt6, no `dotnet` SDK, no `mingw-w64`, and outbound network access is restricted to `github.com`, `codeload.github.com`, `api.github.com`, `registry.npmjs.org`, `pypi.org`, and `files.pythonhosted.org` (`dotnet.microsoft.com` and `api.nuget.org` are unreachable from inside the sandbox).
   - In `gifscythe`, `build_qt6_local.sh` had to compile `qtbase` 6.8.3 from source (~15 minutes on 2 cores) just to run Linux offscreen widget tests, required manual C++ memory/header plumbing, and **still** relied on GitHub Actions `windows-latest` to produce the actual Windows `.exe`.
2. **Why C# / .NET Won for Windows-First Desktop (`gifscythe` S38 `OD-C7 = resume`):**
   - **Automatic Garbage Collection (`GC`) & Async Task Runtime:** Eliminates manual C/C++ lifetime, buffer, and threading bugs across concurrent downloads, ZIP streaming, and multi-drive file scans.
   - **Zero-Boilerplate Function & Data Mapping:**
     - `System.Text.Json` source generators (`[JsonSerializable]`) map `.jsonl` indexes, `volume-ledger.json`, and KoboldCpp OpenAI payloads directly to C# `record` types without hand-written parsers.
     - **`Microsoft.Web.WebView2` (`AddHostObjectToScript` / `PostWebMessageAsJson`)** or `CommunityToolkit.Mvvm` (`[ObservableProperty]`, `[RelayCommand]`) eliminates manual UI glue code.
   - **Clean CI Build Split (`gifscythe` `csharp-spike` pattern):**
     - **In-sandbox:** Shared UI + catalog/search/task logic runs and tests locally in <2 seconds via `node` v22 + `jsdom` (`npm test`), and C# syntax/contracts are verified cleanly.
     - **GitHub Actions (`windows-latest`, .NET 8/9):** Runs `dotnet test` + `dotnet publish -r win-x64 -c Release --self-contained` to emit a portable click-and-run `.exe` artifact. *(Note: per `SESSION_HANDOFF.md`, workflow changes in `nh-dw-2.0` are staged in `NHDW_Extension_v3.0.0/ci/pending-workflows/` for owner commit, never pushed directly to `.github/workflows/**` by an agent).*

### 7.2 Recommended C# Architecture: **C# + WebView2 Hybrid (`Nhdw.Desktop.exe`)** vs. Pure WPF
Instead of rebuilding our Mihon-style `library.html` UI from scratch in XAML or C++, **C# WPF + WebView2** gives maximum reuse with minimal code:

- **`Nhdw.Core` (Pure C# Class Library, zero UI deps):**
  - **Native Multi-Drive Manager (`DriveInfo.GetDrives()` + `FileSystemWatcher`):** Detects `D:`, `E:`, and removable USB drives natively—**no browser `showDirectoryPicker` permission prompts**, instant `E:` unplug/reconnect events, fast native file size/hash checks, and safe cross-volume duplicate cleanup.
  - **Native Download & Archive Engine (`HttpClient` + `System.IO.Compression.ZipArchive` + `SQLite`/JSONL history):** Direct disk writes to `D:`/`E:`, optional cookie/header bridge from the Chrome extension via localhost loopback (`127.0.0.1`) or Native Messaging for Cloudflare-cleared tabs.
- **`Nhdw.Desktop` (Thin ~400-line C# WPF Window hosting `WebView2`):**
  - Loads the **exact same `library.html` + `css/theme.css` + `js/library.js`** already built in this repo!
  - Injects a tiny C# `[ComVisible]` host bridge (`window.chrome.webview.hostObjects.nhdw`) mapped via a 60-line TypeScript adapter (`src/library/platformBridge.ts` — uses `nhdw` host object when inside `.exe`, falls back to `showDirectoryPicker` / OPFS / `chrome.runtime` when running as a Chrome extension).
  - Windows 10/11 includes the WebView2 Evergreen runtime out of the box, keeping the `.exe` small while preserving **100% UI parity** between the Chrome extension tab and the standalone `.exe`.

### 7.3 `Hitomi-Downloader` Repo Research & Integration — **Phase 12a Completed (`2026-12-03`)**
- **Target Repository Inspected:** **`https://github.com/freeforall1932-design/Hitomi-Downloader`** (`main @ 15ddfe53`, PR #1 merged; `python3 exe-reference/source_map.py --check` verified clean).

#### 1. Verified Binary & Source Inventory (`builds/README.md`, `exe-reference/{README,DOWNLOAD-FLOW,READABLE}.md`, `SHA256SUMS`, `stable-payload.tsv`, `test-payload.tsv`)
*(Honesty boundary: raw >100 MiB `.exe` binaries and `xdis` `.dis.txt` dumps are gitignored due to GitHub's 100 MiB file limit and unverified redistribution rights; all citations below are verified directly against the committed `src/extractor/*.py` source tree, `SHA256SUMS`, `stable-payload.tsv`, `test-payload.tsv`, `DOWNLOAD-FLOW.md`, and `READABLE.md`.)*

| Channel | Binary / Runtime | Size & SHA-256 | Packaged Contents & Key Architectural Additions |
|---|---|---|---|
| **Stable (`2024-10-27 08:24:05 UTC`)** | `builds/stable/hitomi_downloader_GUI.exe` (`4.2.0.0`, CPython **3.8** + **PyQt6**, `PYZ-00.pyz`) | `129,776,817 B` · `b63914281c79311835f693a87a7006e53926b1cdda62e61f8dbc61...` | `863` PKG / `1,459` PYZ entries; `85` `extractor.*` modules (all `72` `src/extractor/*_downloader.py` files matched); legacy `hitomi_server` (`17,656 B`) + `websocket_server`; `sqlite3.dll` + `_sqlite3.pyd`; `tasks` (`6,880 B`). |
| **Test (`2026-11-15 04:31:33 UTC`)** | `builds/test/hitomi_downloader_GUI.exe` (`4.2.0.0`, CPython **3.12** + **PySide6**, `PYZ.pyz`) | `179,870,789 B` · `acfc8c9be0ce996ed69666843c4f4af6aa77b44aacb0d1f3f96b6f1b38a07dc9` | `1,206` PKG / `1,347` PYZ entries; **`89` `extractor.*` modules** (adds `mangadex`, `arcalive`, `dcinside`, `bluesky`, `threads`, `bili_live`, `kick`, `ruliweb`, `twitcasting`, `weverse`, `huaban`, `cime`); **new headless `hitomi_cli` (`15,404 B`) + `cli_session` (`43,016 B`)**; **expanded `hitomi_server` (`26,267 B`) + `hitomi_server.api` (`102,043 B`) + `hitomi_server.events` (`7,587 B`) + `hitomi_server.webkeys` (`6,180 B`) + `hitomi_server/static/docs.html` (`20,519 B`)**; **`curl_cffi`** TLS impersonation; `comic_info` (`3,660 B`); `plugin_registry` / `plugin_workshop`; `search_index` + `_search_index.cp312-win_amd64.pyd`. |

#### 2. Verified Technical Seams
- **Downloader & Headless Job-Dispatch Seam (`exe-reference/DOWNLOAD-FLOW.md` L5–L25):**
  - GUI path: `hitomi_downloader_GUI.downButton_clicked` (`L29076`/`L29258`) → `utils.downButton` (`L10306`) → `customWidget_new.TaskThread._run` (`L5102`) → `hitomi_downloader.download_hitomi` (`L894`) → `Downloader.read()` → `downloader.download` / `downloader_v3`.
  - **Headless CLI path (Test build only):** `hitomi_cli.main` (`L241`, `L270`, `L502`) → `parse_args` + `read_urls` → `cli_session.Session.run_task` (`L1033`, `L1373`, `L1547`) → `hitomi_downloader.download_hitomi` (`L894`). Bypasses Qt widgets completely while running all 89 site extractors (`nhentai`, `nhentai_com`, `hitomi`, `ehen`/`exhen`, `asmhentai`, `hf`, `mrm`, `luscious`, `pixiv`, `danbooru`, etc.).
  - **Local HTTP API + Event Stream (Test build only):** `hitomi_server.api` + `hitomi_server.events` + `hitomi_server.webkeys` (documented in bundled `hitomi_server\static\docs.html` and `help\en\{cli.md,chrome-ext.md,cookies.md,_plugin_api.txt}`).
  - **Cloudflare & Cookie Handling:** `clf2.solve(url, cw)` (`src/extractor/{nhentai_downloader.py,mrm_downloader.py}`), `curl_cffi` TLS impersonation, and Netscape `cookies.txt` import (`translation/help_en.html` L238–L247, `ACCEPT_COOKIES` regex per `Downloader` subclass).
- **Download History & Persistence Seam:**
  - Bundled `sqlite3.dll` + `_sqlite3.pyd`, `tasks` (`20,436 B` in test), `data_convert` (`5,135 B`), `history_ui` (`935 B`), `MyConfigParser` (`5,745 B`), `msgpack` (`1,009 B`), and `scripts/*.hds` / `plugin_*` startup hooks (`translation/help_en.html` L214–L227; `changelog_en.txt` L93–L94 Task History & L1193 DB reconnect on drive unplug).
  - Exact on-disk SQLite column DDL lives inside the unbundled local `tasks` / `history_ui` bytecode (`exe-reference/read_bytecode.py` can disassemble `tasks` locally whenever the `.exe` is restored under `builds/test/`). As a permanent schema-insulated contract, a tiny user-installed `scripts/nhdw_export.hds` hook or `hitomi_server.api` task dump exports `{ type, url, id, title, dir, complete, timestamp }` JSONL rows cleanly across versions.

#### 3. Architecture Decision & Shipped Phase 12a Prototype
- **Chosen Architecture: Architecture A (C# `Nhdw.Desktop.exe` WebView2 Front-End + `Hitomi-Downloader` Test-Build Sidecar via `hitomi_server.api` / `hitomi_cli`) + Optional `.hds` JSONL Export Hook:**
  - **Why Architecture A wins over Architecture B (modifying PySide6 GUI bytecode):** `hitomi_downloader_GUI` is `1.19 MB` of compiled Python 3.12 bytecode over 28 custom `My*` PySide6 widgets with no `.py` source and no OSS license, whereas the `2026-11-15` test build **already cleanly decoupled** `hitomi_cli` and `hitomi_server.api`. Keeping `Nhdw.Desktop` in C# preserves 100% UI parity with `library.html` (`Browse`, `Chat` VLM Librarian, `Sources`, Multi-Drive `D:`/`E:` ledger), automatic C# GC, and strict license isolation (unlicensed `hitomi_downloader_GUI.exe` stays an optional external user-supplied binary invoked over loopback HTTP or `ProcessStartInfo.ArgumentList`).
- **Shipped in `nh-dw-2.0` (Phase 12a Foundation):**
  - `NHDW_Extension_v3.0.0/src/library/hitomiBridge.ts` + `test/hitomi-bridge.test.js`: canonical `mapHitomiTaskKey` (`<site>:<id>` across `nhentai`, `hitomi`, `nhentai_com`, `asmhentai`, `mrm`, `luscious`, `hf`, `ehen`/`exhen`, `hentaifox`, `imhentai`, `hentaiera`, `hentaienvy`, `tailspace`), completed-only `parseHitomiHistoryExport` + `hitomiTasksToHistory` + local-wins `mergeHitomiHistory`, loopback-guarded `buildHitomiServerJobRequest` (refuses non-`127.0.0.1`/`localhost` hosts), and flag-injection-safe `buildHitomiCliArgv`.
  - `NHDW_Extension_v3.0.0/library.html` + `src/library/backupIO.ts` + `src/library/library.ts` + `test/library-ui.test.js`: live **`Settings -> Backups -> Import Hitomi history`** button importing `.json`/`.jsonl` Hitomi task exports directly into `nh-dw-2.0`'s download history today.

---

## 8. Useful Skills Intake (Owner Skill Repositories Mapped to Phases 7–12)

Following the lightweight intake pattern established in `freeforall1932-design/gifscythe/docs/planning/SKILLS_INTAKE.md` (reference high-leverage engineering rules and scripts by repo + path without vendoring bloat; `WORKLIST.md` + `SESSION_HANDOFF.md` remain authoritative for project state), the following skills from the owner's repositories apply directly to this build plan:

| Owner Repository | Skill / File Path | Why It Is Useful & Where to Apply It in `nh-dw-2.0` |
|---|---|---|
| **`freeforall1932-design/skills-repo`** *(unified 78-skill `one-skill` bundle)* | `.claude/skills/one-skill/references/code-craft.md` (`one-skill-code`) | **Deep modules & boundary TDD (`codebase-design` + `tdd`):** Design small, pure interfaces hiding deep logic (`volumeManager.ts`, `samplePack.ts`, `softRank.ts`, `koboldClient.ts`, `librarianTask.ts`, `platformBridge.ts`). Test behavior red→green at public module seams (`test/*.test.js`), never by mocking internal private helpers. |
| **`freeforall1932-design/skills-repo`** | `.claude/skills/one-skill/references/ui-craft.md`, `references/responsive-access.md`, & `scripts/contrast-check.py` (`one-skill-design` / `antislop`) | **Anti-slop UI & contrast verification:** Every element on the new `Chat` desk, `Sources` tab, Slice Builder, and `D:`/`E:` Reconcile drawer must pass the purpose test—no gratuitous gradients, glassmorphism, glow cards, or AI-filler copy. Pair `scripts/contrast-check.py` with `DESIGN_REFERENCE.md` and `test/theme-budget.test.js` (≤15 tokens in `css/theme.css`, WCAG AA ≥4.5:1 text / ≥3.0:1 UI controls, visible keyboard focus, narrow-viewport reflow). |
| **`freeforall1932-design/skills-repo`** | `.claude/skills/one-skill/references/secure-and-harden.md` (`strix` + OWASP diff review) | **Boundary security & proof honesty:** Sanitize untrusted VLM JSON, tunnel URLs, and imported `.jsonl`/`.pack` paths (`createElement` + `textContent` only, never `innerHTML`; reject `..` / absolute segments in multi-drive and `.pack` filenames; keep Bearer tokens out of logs/exports). State explicitly what offline `npm test` proves vs. what still needs live Colab/browser/Windows runs. |
| **`freeforall1932-design/skills-repo`** | `.claude/skills/one-skill/references/think-first.md` & `references/ship-workflow.md` (`grug` + `mem0` additive memory) | **Complexity discipline & additive memory:** Keep `visual-tags/<site>.jsonl` and `volume-ledger.json` strictly additive sidecars so existing `INDEX_SCHEMA = 1` readers never break; execute each phase via `spec -> small vertical slice -> red test -> minimal green -> diff review -> handoff`. |
| **`freeforall1932-design/skills`** *(modular `mattpocock/skills` fork)* | `skills/engineering/codebase-design/DESIGN-IT-TWICE.md`, `domain-modeling/SKILL.md`, `diagnosing-bugs/SKILL.md`, `code-review/SKILL.md` | **Focused per-task engineering playbooks:** Use `DESIGN-IT-TWICE.md` before locking `platformBridge.ts` (Chrome FS Access vs. C# WebView2 host object) and `librarianTask.ts` (`TaskBlackboard` schema); use `diagnosing-bugs` + `code-review` on every pre-PR audit pass. |
| **`freeforall1932-design/dionysus`** | `skills/universal-agent-context/UNIVERSAL_AGENT_CONTEXT_v4.md`, `references/session-protocol.md`, `references/ui-behaviour-contract.md` | **Sandbox/CI honesty & UI state contract:** Never fabricate runtime proof when local toolchains/hardware are absent (e.g., Phase 11 C# `.exe` builds run on GitHub Actions `windows-latest`; real USB `E:` unplug/replug requires real OS verification). Inventory UI states (`idle / loading / streaming / paused / offline-drive / error`) and cancel stale async work on rapid tab/filter switches. |
| **`freeforall1932-design/dionysus`** | `skills/qt6-cmake-cpp/references/subprocess-engine.md` (§6 stack-agnostic engine rules) | **Safe disk staging, duplicate deletion, & sidecar process rules:** (1) **Stage-then-promote (`*.tmp` → final)** when writing `.pack` sample files, slice `.jsonl` indexes, and `volume-ledger.json` so cancellation or USB unplug never corrupts prior data; (2) **Verify-before-delete** (`getFile().size > 0` on kept volume) before removing any duplicate on `D:` or `E:`; (3) **Argv-array spawning (`ProcessStartInfo.ArgumentList`, never shell strings)** when C# `Nhdw.Desktop` invokes sidecar `.exe` tools in Phase 11–12. |
| **`freeforall1932-design/rea-fork`** | Repo root agentic RE workflow | **Phase 12 `.exe` inspection:** Structured binary/PyInstaller/RPC/database recon workflow when researching the uploaded release `.exe` and test `.exe` in `https://github.com/freeforall1932-design/Hitomi-Downloader`. |


