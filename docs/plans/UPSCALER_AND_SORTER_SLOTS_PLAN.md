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
