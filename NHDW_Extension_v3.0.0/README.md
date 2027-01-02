# NHDW_Extension_v3.0.0 — Chrome MV3 source + loadable folder

This folder is the **TypeScript source of truth** for the Chrome/Edge/Brave
build of NHentai Downloader (v3.15.0). **Load this folder directly** using
Chrome/Edge/Brave → Extensions → Developer mode → Load unpacked. The `js/`
bundles are committed here; no duplicate release folder needs syncing.
`npm run package:chrome` generates a runtime-only ZIP under ignored `dist/`
for distribution (unzip it before Load unpacked). **Existing users:**
changing the unpacked directory can change Chrome's extension ID and isolate
its local storage. Export the Bookmark backup from the old installation before
switching, import it in the new one and review Settings (API key/preferences
are not in that backup). See the root README for recovery instructions.

- **User docs:** root [`README.md`](../README.md) (features, install, usage, FAQ).
- **Working rules:** [`SESSION_HANDOFF.md`](../docs/archive/SESSION_HANDOFF.md) (invariants + Do-not list) · [`WORKLIST.md`](../WORKLIST.md) (what's next) · [`IMPROVEMENT_BACKLOG.md`](../docs/archive/IMPROVEMENT_BACKLOG.md) (full specs + history).
- **Multi-site adapter reference:** [`ADAPTER_WIRING_PLAN.md`](../docs/plans/ADAPTER_WIRING_PLAN.md).
- **Visual asset planning brief:** [`ASSET_PLAN.md`](../docs/plans/ASSET_PLAN.md).
- **CI rules:** [`ci/README.md`](ci/README.md) (workflow files are manual-commit only).

```bash
npm ci
npm run build     # webpack -> committed js/ in this same folder
npm run package:chrome  # rebuild and create ignored dist/nhdw-chrome-<version>.zip
npm test          # unit suites (explicit mocha file list in package.json — append new test files there)
npm run test:smoke
npm run test:e2e  # offline window-less harnesses against the built bundles
```

## Extension origin for slot CORS allowlists

Library → Settings shows this extension's own origin
(`chrome-extension://<id>`) with a Copy button. Current KoboldCpp launches and
slots accept a `--cors-origin` allowlist (Colab `CorsOrigins` fields) instead
of reflecting any origin: paste the displayed origin there when a slot is
started allowlisted. Display/copy only — no fetches, no new host permissions.

## Redraw slot integration

The Library → Settings → Redraw panel configures the standalone Redraw slot,
checks its health route, and accepts an explicitly selected image and approved
mask. Upload begins only after clicking **Redraw selected image**. The extension
sends an optional token only as `X-Redraw-Token`, validates the PNG response,
and downloads a new `.redrawn.png` file without replacing the source. It does
not discover or upload page images automatically. The default slot port is
5010 on loopback; the server contract and launch instructions are in Dionysus
`workbench/projects/redraw-harness/INTEGRATION.md`. The slot itself connects to
the configured inpaint backend; KoboldCpp is not called directly by the extension.

## Manga Upscale slot integration

The Library → Settings → Manga Upscale panel configures the standalone
`manga-picture-upscale` slot (default port 5012 on loopback), checks its
health route (`result: "MangaPictureUpscale"`, `slot: "manga-picture-upscale"`),
and accepts one explicitly selected image. Upload begins only after clicking
**Upscale selected image**; the extension sends validated fields only
(`content_type`, `scale` 1–4, `format`, optional `strip_height`/`overlap` for
tall manhwa strips, `image_quality`, `upscale_model`) — never command text,
backend paths, or output paths, which are operator-only slot startup settings.
The optional token goes only as `X-Manga-Upscale-Token`. The slot returns raw
image bytes; the extension downloads them as a new `.upscaled-<n>x.<ext>` file
and never replaces the source. With no learned model configured on the slot
(`learned_backend_configured: false`) the result is an FFmpeg lanczos resize
and is labelled as such — a named learned model without an operator
`--upscale-command` is rejected by the slot (400), never silently downgraded.
**Load models & drive info** reads `GET /api/models` (suggestions for the
model field) and `GET /api/drive/info` (FFmpeg/learned-backend/upload-cap
summary). **Build command (dry run)** posts the current options plus
operator-host input/output paths to `POST /api/build` and displays the command
lines — the slot executes nothing (`executed: false`); strip-height builds
also need the source image height. Server contract and launch instructions: `manga-picture-upscale/INTEGRATION.md`
in [freeforall1932-design/koboldcpp](https://github.com/freeforall1932-design/koboldcpp/blob/concedo/manga-picture-upscale/INTEGRATION.md).
Client: `src/library/upscaleEndpoint.ts`; tests: `test/upscale-endpoint.test.js`.

## Library Sorter slot integration

The Library → Settings → Library Sorter panel configures the standalone
`library-sorter` slot (default port 5013 on loopback; the Librarian-side
companion in koboldcpp `library-app/sorter.py`), health-gates it
(`result: "LibrarySorter"`, `slot: "library-sorter"`), and offers three
explicit actions. **Sort backup** uploads a chosen Mihon backup
(`.tachibk`/`.proto`/`.proto.gz`) with a mode (`offline` rules-only,
`metadata`, `auto`, `thumbnail`); a dry run shows the bucket plan and review
questions and downloads nothing, a real run downloads a new
`.sorted.tachibk` (with `X-Sorter-Review`/`X-Sorter-Job` headers) to restore
in Mihon. **Load review queue** + **Commit review** implement the yes/no
review (`answer:true` keep, `answer:false` next bucket, or a named runner-up
bucket) and download a new `reviewed.tachibk`. **Where does this belong?**
classifies one chosen picture (gated on the slot's `classify_image`
capability) and shows the suggested bucket as advice only. Review is a
two-pane **trade window** (§4b): tick pending entries (shift-click for a
range, filter box, all-with-candidate/all-in-bucket helpers), click a
destination (keep / next bucket / reject / named bucket, or a row's candidate
chip) to stage, click a staged entry to take it back; staging persists to the
slot (`POST /api/review/stage`, keyed by the sort's `X-Sorter-Job`) and to
browser storage, so a reload resumes the pane (§4d). **Load rules & models**
shows both rulesets in force and the model endpoint, and seeds the Browse
taxonomy chips (§3.4c; chips only, never match conditions — client
`src/library/taxonomy.ts`). The **Media folder review** (§4c, gated on
`media_review` / `--media-root`) drives the same two panes over
`/api/media/{queue,stage,review,recheck}` for an operator-host sorted folder,
including recheck (re-ask, never moves) and a dry-run commit. The optional token
goes only as `X-Library-Sorter-Token`. The panel also links to the slot's own
start page (`<url>/start` — doctor, review pane, docs; no token in the URL)
and can run its `GET /api/doctor` pre-flight, rendering `ok`/`warn`/`FAIL`/
`skip` distinctly. The slot never upscales (that is the
5012 slot) and never sorts a local folder over HTTP — folder sorting itself
stays on the operator host; only its review output is driven from here.
Server contract:
`library-app/NHDW_WIRING.md` §3 in the koboldcpp repo. Client:
`src/library/sorterEndpoint.ts`; tests: `test/sorter-endpoint.test.js`.

Wiring record, verification boundary, and the remaining live checks are in
[`docs/plans/UPSCALER_AND_SORTER_SLOTS_PLAN.md`](../docs/plans/UPSCALER_AND_SORTER_SLOTS_PLAN.md).

## Translator Web UI / API slot

Open **Library → Settings → Translator** and paste the separate Translator Web UI
URL (usually the Colab link on port 5002), or its `/api` base. **Save settings**
remembers the URL and optional token locally; **Open Translator** opens the Web UI
in a new tab; **Test connection** calls `GET /api/extra/version` only when clicked
and falls back to `/api/info` on older servers. The optional token is sent only as
`X-Translator-Token` to that URL, never in a query string, and is not synced or
backed up. Remote URLs must use HTTPS; HTTP is accepted only for localhost/loopback.
No host permissions are added and no files are uploaded automatically. The
Librarian is a separate search-only slot (usually 5005); the KoboldCpp model
(usually 5001) and optional translation-specialist endpoint are configured in the
Translator Web UI, not in this slot. **Library → Translate** searches the separate
Librarian URL, selects exact series keys, or explicitly uploads local images/PDFs.
Nested thumbnail paths and spaces are supported by the merged backend; older
servers get a flat-path fallback. The current `/api/file` route still does not
decode spaces/Unicode in output names, so explicit uploads use ASCII-safe stems
and library-series downloads show an actionable error when needed. See the
[KoboldCpp Translator API contract](https://github.com/freeforall1932-design/koboldcpp/blob/concedo/manga-translator/README.md).

The historical upstream readme (Xwilarg's NHentaiDownloader 2.2.0, MV2 era)
is preserved in the inactive archive folder
`NHDW_Source_v3.0.0/NHentaiDownloader-2.2.0/README.md`.
