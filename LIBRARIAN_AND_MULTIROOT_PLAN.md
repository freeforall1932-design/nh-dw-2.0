# Librarian Chat, Delegated Tasks, Slice Indexing & Multi-Drive Storage Plan

Builds directly on `INDEXER_PLAN.md` (Phases 1–6 shipped in PR #58) and `EXTENSION_PARSER_RESEARCH.md`, connecting `NHDW_Extension_v3.0.0/library.html` to the user's Colab-hosted `koboldcpp` backend (`freeforall1932-design/koboldcpp`, branch `arena/e3c891f5-koboldcpp`) while keeping all house invariants (`DESIGN_REFERENCE.md` theme budget, `test/manifest.test.js` host-permission guard, offline-first operation, and Chromium MV3 architecture).

---

## 0. Immediate `library.ts` Bug Fixes (Completed)

Before planning the next phases, two regressions in `NHDW_Extension_v3.0.0/src/library/library.ts` spotted during review were reproduced red-first in `test/library-ui.test.js` and fixed:

1. **Navigation rail section switching (`wireRail`)** — `document.querySelectorAll("main > section[data-name]")` matched `0` elements because `library.html` nests `<section data-name="...">` inside `<main class="libraryShell"><div id="libraryContent">`. Updated to `"#libraryContent > section[data-name]"`, fixing both rail button clicks and direct `library.html#queue` hash handoffs.
2. **Browse `#showMore` visibility (`renderResults`)** — `more.hidden = refs.length > shownCount` was inverted relative to `renderVisited()`, showing `"Show 0 more"` when `<= 200` titles matched and hiding pagination when `> 200` titles matched. Updated to `more.hidden = refs.length <= shownCount`.

---

## 1. KoboldCpp Colab Tunnel Integration (`freeforall1932-design/koboldcpp`)

### 1.1 What `arena/e3c891f5-koboldcpp` (`7ad92f3`) Already Provides
Inspection of `colab.ipynb` and `koboldcpp.py` in `freeforall1932-design/koboldcpp` confirms:
- Cell 3 wraps `./koboldcpp_linux ... --remotetunnel` in `subprocess.Popen`, captures the ephemeral `https://*.trycloudflare.com` (or `https://*.loca.lt`) URL, prints `KCPP_ENDPOINT_JSON: {...}`, and writes `/content/koboldcpp_endpoint.json`.
- Preset templates already include vision-capable models (`"Gemma4 E4B Uncensored (General)"` at `40960` ctx + `mmproj-BF16.gguf`; `"Qwen3 VL 8B (Vision)"` at `32768` ctx + `mmproj-BF16.gguf`) and an optional embeddings model (`snowflake-arctic-embed-s-Q4_0.gguf`).
- `koboldcpp.py` (`L9712-L9719`) natively emits `Access-Control-Allow-Origin: <Origin>`, `Access-Control-Allow-Methods: *`, `Access-Control-Allow-Headers: *, Authorization, ...`, and `Access-Control-Allow-Private-Network: true`, and exposes `GET /api/extra/version` (`L1753`) returning live capability booleans (`llm`, `vision`, `embeddings`, `jinja`, `protected`, `mcp`).

### 1.2 Zero-Permission Browser Connection (Preserving `test/manifest.test.js`)
- `test/manifest.test.js` enforces that `host_permissions` stay scoped to supported gallery hosts and `optional_host_permissions` stay scoped to `https://*.nhentai.net/*`.
- Because KoboldCpp answers `OPTIONS` preflights with `Access-Control-Allow-Origin: chrome-extension://<id>`, **`library.html` can `fetch()` directly to `https://<slug>.trycloudflare.com` (and `http://localhost:5001`) using standard CORS with zero changes to `manifest.json`**.
- **Connection UX in `Settings` & `Chat` header:**
  - Single paste input accepting **either** the bare `https://*.trycloudflare.com` URL **or** the full `KCPP_ENDPOINT_JSON: {...}` line copied from Colab output (auto-extracting `url`, `api_key` if protected, and model label).
  - `"Test connection"` probes `GET /api/extra/version` + `GET /api/extra/true_max_context_length` and displays live capability pills: `Connected · Gemma4-E4B · Vision ✓ · Embeddings ✓ · 40k ctx` (or `Offline — local catalog search still works`).
  - If the user ever falls back to LocalTunnel (`*.loca.lt`), client requests include `bypass-tunnel-reminder: true` so LocalTunnel does not return its HTML interstitial instead of JSON.

### 1.3 Issues Identified on the KoboldCpp Side (Handed Off to the Colab Agent)
1. **Preset + Embeddings checkbox conflict (`has_checked_box` in Cell 3):** Checking `LoadEmbeddingsModel = True` flips `has_checked_box = True`, skipping the entire `if not has_checked_box:` preset block so **no text LLM or vision `mmproj` loads**. Conversely, leaving checkboxes unticked loads the preset without `--embeddingsmodel`, leaving `POST /v1/embeddings` inactive. Cell 3 needs an independent `CoLoadEmbeddings = True` toggle that appends `--embeddingsmodel` (~33 MB VRAM) even when using a preset `Template`.
2. **Prebuilt binary vs. repo `koboldcpp.py`:** Cell 3 downloads `LostRuins/koboldcpp/releases/latest/download/koboldcpp-linux-x64` rather than running `koboldcpp.py` from the fork. Any Colab helper changes must live in `colab.ipynb` (or CLI flags passed to `koboldcpp_linux`), not only in `koboldcpp.py`.
3. **Readiness race (`elif` in Cell 3):** `koboldcpp.py` (`L13525-L13536`) prints `Your remote tunnel is ready, please connect to https://...` on one line when model loading finishes after `cloudflared` startup; Cell 3's `if not KOBOLDCPP_ENDPOINT_URL: ... elif endpoint_status != "ready"` misses single-line URL+ready output. Switching `elif` to `if` and verifying `http://127.0.0.1:5001/api/extra/version` (`llm == True`) fixes premature/stuck status reporting.
4. **Public tunnel security & Cloudflare `524` idle timeout:** Public `*.trycloudflare.com` URLs are unauthenticated unless `--password <token>` is passed; adding an optional auto-generated/user-set `ApiPassword` (`--password`) protects Colab GPU quota, and streaming SSE (`stream: true` on `/v1/chat/completions`) prevents Cloudflare's ~100-second idle timeout during multi-image VLM prefill.
5. **`--jinja` flag:** Passing `--jinja` enables native OpenAI `tools` parsing in KoboldCpp when supported by the GGUF template.

### 1.4 Model Baseline & True Multimodal Vision (Explicitly Vision, NOT OCR)
- **Colab Default Model + Model-Agnostic Switching:**
  - Colab uses its default preset **`"Gemma4 E4B Uncensored (General)"`** (`gemma-4-E4B-it-UD-Q4_K_XL.gguf` + `mmproj-BF16.gguf` at `40960` ctx) out of the box, while allowing the user to switch to any other vision-capable or text model (`Qwen3 VL 8B (Vision)`, larger 12B–24B models, etc.).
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
   - `[ ]` **Early `sample images`** — *Optional toggle*, unlocking page-range radio presets:
     - **`Pages 1–5` (Default when enabled)** — Clamped to `min(totalPages, 5)`. Captures the cover + opening 3–4 story pages (ideal for recognizing art style, character designs, and opening scene). *Optional sub-toggle: `"Prefer 3–5 opening pages (pages 1–4)"` to trim 20% disk use.*
     - **`Pages 6–10`** — Skips cover/credits/contents pages in tankoubon or anthologies and samples where the actual story starts.
     - **`Pages 1–10`** — Full opening 10-page preview for high-recall offline browsing & visual search.
3. **Target Drive Selector:** Choose which mounted volume (`D: Main Library`, `E: Cold Vault`, or `Browser OPFS`) receives this slice.

### 3.2 On-Disk Schema & Avoiding Tiny-File Filesystem Bloat
- **Slice Index File (`<root>/library/slices/<site>__<sliceId>.jsonl`):**
  - Backward-compatible extension of `INDEX_SCHEMA = 1` (`src/library/indexFormat.ts`): `_meta` adds optional `slice: { id, label, includeTags, excludeTags, assets: { thumbs: boolean, sampleRange: "none" | "1-5" | "6-10" | "1-10" }, updatedAt }`.
- **Sample Image Pack Storage (`<root>/samples/<site>/<sliceId>.pack` + `.idx` OR bucketed `<root>/samples/<site>/<prefix2>/<id>.cbz`):**
  - Storing 50,000 loose image files (`10,000 galleries × 5 pages`) directly on an external NTFS/exFAT USB drive (`E:`) causes severe directory-table lag and 4 KB/32 KB cluster slack.
  - Instead, each gallery's sample range (`1–5`, `6–10`, or `1–10`) is stored as **one tiny uncompressed/store-mode mini-archive `<root>/samples/<site>/<id_shard>/<id>__<range>.pack`** (concatenated WebP/JPEG blobs with a 128-byte JSON header offset table) + indexed in `<root>/library/assets-ledger.jsonl`.
  - Result: **1 file per sampled gallery instead of 5–10**, instant `Blob.slice(offset, end)` zero-copy page extraction in `library.html` (both for the offline Preview lightbox and for feeding `OffscreenCanvas` base64 thumbnails into KoboldCpp Vision!).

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
    - `samples`: `{ key: "site:id", range: "1-5"|"6-10"|"1-10", bytes, updatedAt }[]`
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
   ▼  Stage 3: Semantic Embedding + Cached Visual-Caption Boost (<10 ms local / 1 HTTP call)
      • Optional cosine similarity via KoboldCpp POST /v1/embeddings (snowflake-arctic-embed-s,
        Float16 vectors = 768 B/row = 7.5 MB per 10k titles on disk)
      • Searches previously cached VLM image captions (<root>/library/captions/<site>.jsonl)
Top 24–40 Visual Candidates (prioritizing rows with cached thumbs / sample packs 1–5)
   │
   ▼  Stage 4: VLM Visual Verification Loop (KoboldCpp Gemma4-E4B / Qwen3-VL + mmproj)
      • Phase 4a (Cover Grid / Batch Pass): Resizes 4 candidate covers at a time to ≤448px JPEG
        via OffscreenCanvas (~30 KB each) and asks VLM: "Score 0–10 how well each cover matches:
        'girl holding umbrella in rain'".
      • Phase 4b (Early Sample Pages 1–5 / 6–10 Deep Check): For top cover hits (or covers that
        are ambiguous text-only title pages!), extracts cached sample pages 1–5 from .pack and
        checks opening scene ("train platform opening").
      • Writes 1-line factual visual description into captions/<site>.jsonl so the library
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
| **Phase 8 — Mihon-Style `Sources` Tab & Slice + Sample Pack Indexer** | Promote `Sources` to `#rail`; add Slice Builder (`title`, `tags`, `thumbnail`, `sample images` `1-5` / `6-10` / `1-10`), compact `.pack` sample storage, and first `multisrc` declarative source engine. | `src/library/sliceHarvest.ts`, `samplePack.ts`, `src/sources/multisrc/`, `test/sample-pack.test.js`, `test/slice-harvest.test.js` |
| **Phase 9 — KoboldCpp Connector + Librarian `Chat` & Soft-Rank Engine** | Add `Chat` rail section, `koboldClient.ts` (CORS SSE streaming, `KCPP_ENDPOINT_JSON` paste parser, `/api/extra/version` capability badges, `/v1/embeddings` optional index), and `softRank.ts` (`MUST` + `SOFT` IDF scorer + negative `full color` inference). | `src/library/koboldClient.ts`, `softRank.ts`, `test/kobold-client.test.js`, `test/soft-rank.test.js` |
| **Phase 10 — Delegated `"Task"` Loop & True VLM Visual Search (Not OCR)** | Add `Task` mode state machine (`librarianTask.ts`), HSV cover-color vs. interior-monochrome pre-filter, `OffscreenCanvas` cover/sample batching for Colab VLM (`Gemma4-E4B` default or swapped VLM), persistent `visual-tags/<site>.jsonl` sidecar, and live Task Scratchpad UI. | `src/library/librarianTask.ts`, `visualVerify.ts`, `test/librarian-task.test.js` |
| **Phase 11 — C# Desktop `.exe` Host (`Nhdw.Desktop`)** | Build C# (.NET 8/9) + WebView2 desktop `.exe` mounting `library.html` directly with automatic GC, `AddHostObjectToScript` / JSON-RPC bridge, native `DriveInfo` `D:`/`E:` hotplug without folder-grant prompts, and GitHub Actions `windows-latest` single-file publish. | `desktop/Nhdw.Core/`, `desktop/Nhdw.Desktop/`, `ci/pending-workflows/` |
| **Phase 12 — `Hitomi-Downloader` Research & Engine/UI Integration *(ON HOLD)*** | **ON HOLD** while the owner uploads the latest release `.exe` and test `.exe` to `https://github.com/freeforall1932-design/Hitomi-Downloader` (currently holds 2 archives). When resumed, execute the §7.3 repo research & C#/Library integration task assuming the repo is fully populated. | `https://github.com/freeforall1932-design/Hitomi-Downloader` (§7.3 task spec) |

---

## 7. Standalone Windows `.exe` Track (C# Architecture + `gifscythe` Sandbox Lessons + `Hitomi-Downloader` [ON HOLD])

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

### 7.3 `Hitomi-Downloader` Repo Research & Integration Task — **STATUS: ON HOLD**
- **Target Repository:** **`https://github.com/freeforall1932-design/Hitomi-Downloader`**
- **Current Repo Snapshot (`2026-12-03`, `main @ 5add604`):** Right now there are **only 2 archives** in the repo (`Hitomi-Downloader-master.zip` [1.6 MB] and `Hitomi Downloader.tar` [2.8 MB], containing 72 Python site extractors under `src/extractor/*_downloader.py` and `translation/*`, with no open-source license file and without the compiled GUI/scheduler/history core). The owner will upload the **latest release `.exe`** and the **test `.exe`** to **`https://github.com/freeforall1932-design/Hitomi-Downloader`** later — **keep Phase 12 ON HOLD until the owner confirms the upload or asks to start Phase 12.**

#### Task Instructions for the Resuming Session (Written Assuming `freeforall1932-design/Hitomi-Downloader` Is Fully Set Up)
When the owner lifts the hold on Phase 12, research **`https://github.com/freeforall1932-design/Hitomi-Downloader`** directly as a complete workspace containing the **latest release `.exe`**, the **test `.exe`**, and the **source archives**, and execute the following investigation and design/integration pass:

1. **Inventory & Unpack `https://github.com/freeforall1932-design/Hitomi-Downloader`:**
   - Pull the latest tree/releases from `https://github.com/freeforall1932-design/Hitomi-Downloader` (`gh api repos/freeforall1932-design/Hitomi-Downloader/contents` + `gh release list -R freeforall1932-design/Hitomi-Downloader` or shallow clone) and verify all artifacts (latest release `.exe`, test `.exe`, `Hitomi-Downloader-master.zip`, `Hitomi Downloader.tar`).
   - Apply the structured binary/packaged-app recon workflow (`freeforall1932-design/rea-fork` + Python PE / PyInstaller extraction) to compare the **latest release `.exe`** against the **test `.exe`** and the 72 `src/extractor/*_downloader.py` modules (`nhentai`, `hitomi`, `asmhentai`, `hentaifox`, `myreadingmanga`, `luscious`, `pixiv`, `danbooru`, `gelbooru`, `manatoki`, etc.).
2. **Extract the Exact Reuse Seams Requested by the Owner:**
   - **Downloader & Multi-Site Extractor Seam:** Document how the release `.exe` and test `.exe` accept jobs (CLI flags, localhost HTTP/WebSocket RPC used by Hitomi-Downloader's browser extension helper, custom `.py` user-script execution, and cookie/header injection for Cloudflare-protected sites).
   - **Download History & Database Seam:** Locate and document the exact on-disk history/task database schema (SQLite `.db` / `.dat` / JSON config) written by the `.exe` so `nh-dw-2.0` / `Nhdw.Desktop` can read existing download history (`✓ downloaded` badges, artifact paths, timestamps, gallery IDs/URLs) and include those archives in Multi-Drive (`D:` / `E:`) duplicate reconciliation without re-downloading.
   - **UI Upgrade / Function-Mapping Seam (Preferring C# over C/C++):** Evaluate the two concrete architectures against what is inside the release `.exe` and test `.exe`:
     - **Architecture A — C# `Nhdw.Desktop.exe` Front-End + `Hitomi-Downloader` Sidecar Engine:** Keep our Mihon-style `library.html` UI (`Browse`, `Chat` VLM Librarian, `Sources`, `Bookmarks`, `History`, `Queue`, Multi-Drive `D:`/`E:` manager) hosted in C#/.NET WebView2 (`GC` + `System.Text.Json` mapping, zero manual C/C++ memory management) while mapping multi-site download execution and history sync directly to `Hitomi-Downloader`'s `.exe` / RPC / history store.
     - **Architecture B — Direct UI / Plugin Adaptation on the Test `.exe`:** Use the hooks exposed in the test `.exe` (user-script / plugin API / UI layer) where direct embedding is cleaner than sidecar IPC.
   - **License Hygiene (`WORKLIST.md` rule):** Keep upstream's unlicensed binary/code isolated across clean process/file boundaries (or personal-repo scope); never copy unlicensed code into MIT/Apache extension bundles.
3. **Deliverable of the Research Pass:** Record verified binary/schema findings (`file` / `offset` / `table` / `endpoint` citations, never guesses), recommend Architecture A vs. B with concrete trade-offs, and wire the first working history-import + job-dispatch prototype with offline fixture tests.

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


