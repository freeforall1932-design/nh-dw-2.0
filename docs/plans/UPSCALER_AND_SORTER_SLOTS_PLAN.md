# Upscaler (5012) + Library Sorter (5013) slots — wiring record

Status: **wired (Chrome tree)** — the "N3" step of koboldcpp
`library-app/NHDW_UPDATE-HANDOFF.md` §7. Both clients are cloned from the
existing Redraw slot template (`src/library/redrawEndpoint.ts`): per-slot
URL/token storage with the token bound to its URL, identity-gated health
probe, explicit uploads only, results saved as new files, no new
`host_permissions` (guarded by `test/manifest.test.js`), no `innerHTML` in
new UI code. Firefox has no Library feature today, so parity is out of scope
(handoff §1), matching the existing slots.

## Sources read for this slot

| Source | What it pinned |
|---|---|
| koboldcpp fork `freeforall1932-design/koboldcpp` (`concedo` @ `d6984eb3`) — upstream `LostRuins/koboldcpp` has none of these folders | `manga-picture-upscale/{README,INTEGRATION,HANDOFF}.md`, `manga_picture_upscale/server.py` (health/presets/field allowlist), `library-app/NHDW_WIRING.md` §3–4 + §4b, `library-app/NHDW_UPDATE-HANDOFF.md` §1/§4/§5/§7, `library_sorter/slot.py` (`slot_health`, `_slot_sort_mihon`, `_slot_classify`, `_slot_review`, `slot_queue`) |
| This repo's slot template | `src/library/redrawEndpoint.ts`, `test/redraw-endpoint.test.js`, `wireRedraw()` in `library.ts`, Redraw panel in `library.html` |
| Drive template pack (`Shotgun/No`, 00–14 work-order MDs) | Structure only read: numbered start-here → prereqs → verify/audit → pipeline → spec → rewrite → oracle testing → troubleshooting → progress-log. It is a Shotgun King remake pack, not an nh-dw document; its file `12_legal_and_shipping.md` is listed in its manifest but absent from Drive. Nothing from it was copied into code. |

## Contract wired

| Slot | Port | Identity (`GET /api/extra/version`) | Token header | Client module |
|---|---|---|---|---|
| Manga Upscale | 5012 | `result:"MangaPictureUpscale"`, `slot:"manga-picture-upscale"` | `X-Manga-Upscale-Token` | `src/library/upscaleEndpoint.ts` (`libraryUpscale{Url,Token,TokenUrl}`) |
| Library Sorter | 5013 | `result:"LibrarySorter"`, `slot:"library-sorter"` | `X-Library-Sorter-Token` | `src/library/sorterEndpoint.ts` (`librarySorter{Url,Token,TokenUrl}`) |

- **Upscale:** `POST /api/upscale` multipart `file` + validated fields only
  (`content_type auto|manga|manhwa`, `scale 1–4`, `format png|webp|jpg|jpeg`,
  `strip_height`, `overlap < strip_height`, `image_quality 1–100`,
  `upscale_model` plain filename or `none`) → raw image bytes +
  `X-Manga-Upscale-Scale/-Model`. `GET /api/presets` catalog client included.
  Errors surface the slot's `{"error":…}` by status (400/401/413/502/500).
  Timeouts: probe 15s, upscale 600s. A JSON body on `/api/upscale` is a
  slot-side 400 (dry runs belong to `POST /api/build`, not wired in the UI).
- **Sorter:** `POST /api/sort/mihon` (mode `offline|metadata|auto|thumbnail`,
  `dry_run` → JSON plan with verbatim review questions; otherwise backup
  bytes + `X-Sorter-Buckets/-Review/-Job`), `POST /api/classify` (JSON
  decision), `POST /api/review/queue`, `POST /api/sort/review`
  (`answers` JSON: `answer:true` keep / `answer:false` next bucket /
  `bucket:"X"`; bulk via `keys`). Capability gating from health:
  `classify_image` gates the classify button; `media_folder_sort: false`
  and `upscale: false` are surfaced, never worked around. Timeouts: probe
  15s, model routes 300s.
- **UI:** two new Settings panels in `library.html` mirroring Redraw
  (save/test/clear, health-gated run buttons, status lines). The sorter
  review UI is a per-row destination select + one Commit (the functional
  subset of the trade-window pattern in `NHDW_WIRING.md` §4b — no
  drag/batch staging yet). Review question text is the slot's own sentence.

## Verification

- Offline: `test/upscale-endpoint.test.js` + `test/sorter-endpoint.test.js`
  (26 tests, fake fetch: normalization, identity/wrong-slot, token headers,
  timeouts, field allowlists, dry-run vs bytes, JSON-instead-of-bytes
  refusal, answer validation). Full Chrome suite: **1141 passing / 4
  pending**; `npm run build`, smoke and offline e2e green; `js/library.js`
  bundle regenerated.
- Live (2026 session, real koboldcpp slot server + test-only
  `imageio-ffmpeg` 9.0.2, token set): probe 401-without-token, health and
  presets payloads match the client types, single-image **320×200 → 640×400**
  lanczos upscale with correct `X-Manga-Upscale-*` headers, learned-model
  request without an operator command is a clean 400 (never silent lanczos),
  JSON-on-`/api/upscale` is 400.
- **Found live, belongs to the koboldcpp side:** strip mode
  (`strip_height`/`overlap`) fails under ffmpeg 9.0.2 — the tile extraction
  writes `*.tile0.src.png` through the image2 muxer, which now requires a
  sequence pattern or `-update`. The extension surfaces this 502 verbatim;
  the fix (muxer flags in `manga_picture_upscale`) is in the koboldcpp repo,
  not here.
- Not yet verified live: the sorter slot against a real Mihon backup and
  model endpoint, extension-origin CORS from `chrome-extension://` against a
  tunnelled slot (Phase E of the handoff), and the full trade-window review
  interaction. Offline tests pin the contracts read from the slot sources.

## Addendum 2027-01-02 — sorter UI pass (owner-selected sequence)

Owner picked, from the remaining-items inventory
(`KOBOLDCPP_REMAINING_FOR_NHDW.md`): **everything, sorter UI pass first,
the rest sequenced on the worklist** — including *all* leftover routes and
taxonomy chips built empty-ready. Landed in the Chrome tree (video 5011
remains declined/out-of-scope):

- **Sorter leftovers:** `GET /api/rules` (panel listing + Browse taxonomy
  seeding), `GET /api/models`, `POST /api/review/stage` (Mihon staging
  persistence keyed by `X-Sorter-Job`).
- **Upscale extras:** `GET /api/models` (model-field datalist),
  `GET /api/drive/info` (capability summary), `POST /api/build` dry-run
  command display (`executed:false` asserted in UI; strip builds require
  the source height since the slot reads no file).
- **Trade-window review (§4b/§4d):** the per-row selects are replaced by
  two panes mirroring the slot's own `web/review.html` — checkbox
  multi-select with shift-range, filter box, all-with-candidate/all-in-
  bucket helpers, candidate/default chips, keep/next/reject/named-bucket
  destinations, click-to-stage/take-back, stage-all-under-most-likely.
  Staging persists to the slot stage routes and browser storage; the
  server's `staged` list is authoritative on load. Commits are grouped
  batch answers; a failed commit keeps staging for retry. (Also fixes the
  doctor button, which was never enabled by `updateRun`.)
- **Media review (§4c):** full `/api/media/{queue,stage,review,recheck}`
  client + pane UI, gated on `media_review`, with on-reject mode and
  dry-run. Folder sorting over HTTP remains refused by design.
- **Taxonomy chips (§3.4c):** `src/library/taxonomy.ts` normalizes
  `taxonomy.json`, sidecar tags, and rules specs (mirroring the slot's
  `_terms`/`bucket_tags`). Browse renders chips only after rules load;
  clicking applies matching tags to the existing Browse filters. Chips
  describe sorted pictures — never match conditions.
- **Tests:** +22 (taxonomy 7, sorter 10, upscale 5). Chrome suite
  **1165 passing / 4 pending**; webpack + smoke green. No `innerHTML` in
  new UI code; every new call is health-gated and click-initiated.
- **Sequencing recorded:** R1/R2/R5 amendments (landed 2027-01-02, docs-only
  in the Librarian plan) → Phase 8 `.pack` writer → Phases 9–10 → operator
  runs. R3 freeze landed as chunked legacy headers (owner decision); §8.3
  decided 2027-01-02 — `CustomCtxSize` 24576 (24k) default, 16384 fallback
  (verified settable: notebook dropdown lists 24576; `--contextsize` takes
  any int in [256, 524288]). Neither blocks cover-only Task mode.
- **`.pack` semantics (owner, same day):** optional feature; two sliders —
  start page and pages-to-save, 1–1000 each — resolved against the title's
  real length (short title asked for 1000 saves its whole length and counts
  as a complete/full pack; anything else is partial). Chunks together are
  the partial download both readers use (user Preview + Librarian sample
  stage), never loose pages — a pack is literally the download constrained
  by the sliders. Core landed in `src/library/samplePack.ts`
  (resolver + chunk codec: a few pages per chunk file/load, each with a
  ≤128-byte legacy offsets header, since 1000 offsets can't fit one header;
  koboldcpp chunk discovery by wanted page is the P1 item). Slice Builder sliders + pack file IO
  remain Phase 8 UI work. Spec: Librarian plan §3.1–3.2.

## Start the slots (operator host)

```sh
# upscale (ffmpeg external; learned models need operator weights + command)
manga-picture-upscale-slot --host 127.0.0.1 --port 5012 --token '<secret>'

# sorter (needs KoboldCpp --url for anything beyond --mode offline)
python3 library-app/sorter.py serve --host 127.0.0.1 --port 5013 --token '<secret>' \
  --url 'https://<colab-public-url>'
```

Then Library → Settings → Manga Upscale / Library Sorter: paste URL + token,
Save, Test connection, and only then run — uploads never start automatically.
