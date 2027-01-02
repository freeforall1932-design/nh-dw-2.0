# KoboldCpp → nh-dw-2.0: remaining-items inventory

Re-read of `freeforall1932-design/koboldcpp` (`concedo` @ `d6984eb3` — unchanged
since the 5012/5013 wiring session; no open PRs, issues disabled) against this
tree after commit `692ac39`. Sources re-read: `library-app/{NHDW_UPDATE-HANDOFF,
NHDW_WIRING,WORKLIST,HANDOFF,CHANGELOG}.md`, `library_sorter/slot.py`,
`manga-picture-upscale/{INTEGRATION,HANDOFF,TWIN}.md` + `server.py`,
`video-enhancer/{HANDOFF,BACKLOG}` + `video_enhancer/server.py` docstring,
`redraw-harness/{INTEGRATION,BACKLOG}.md`, `manga-translator/README.md`,
`colab.ipynb` (16 cells). Upstream-only trees (`otherarch/sdcpp`, `tools/`,
`split/`, jinja/audio docs) have no nh-dw surface and are excluded.

Status key: **done** (wired + tested) · **now** (landed with this inventory) ·
**next** (small/medium, no owner decision needed) · **decision** (owner choice
first) · **later** (large, sequenced) · **operator** (verification, not code).

## Already wired (do not re-plan)

| Slot | Port | nh-dw client | Notes |
|---|---|---|---|
| KoboldCpp core (model for Translator/Librarian *servers*) | 5001 | — (configured inside Translator Web UI) | Direct calling is the Chat feature below |
| Translator + Librarian (5005 search) | 5002/5005 | `translatorEndpoint.ts`, `translatorJobs.ts`, `librarianEndpoint.ts`, `webUiApi.ts` | All README routes used; `/api/config` refusal is server-side by design |
| Redraw | 5010 | `redrawEndpoint.ts` | Live GPU E2E still pending (operator) |
| Manga Upscale | 5012 | `upscaleEndpoint.ts` | This repo, previous session; strip-mode ffmpeg-9 muxer bug is koboldcpp-side |
| Library Sorter (Mihon sort/classify/review-queue) | 5013 | `sorterEndpoint.ts` | This repo, previous session |
| `.full.jsonl` / `.vecs.jsonl` / `.tmp` catalog contracts | — | `fullCatalogExport.ts`, `libraryStore.ts`, `tools/indexer/` | `librarian.py` reads/writes the companion files |

## Landed with this inventory (small)

1. **N1 — extension-origin display (handoff Phase C).** Settings now shows
   `chrome-extension://<own-id>` with a Copy button, labelled for the Colab
   `CorsOrigins` fields. This is now load-bearing: the K2 notebook commit
   (`f70f7160`) added `CorsOrigins` params to the core launch and every slot
   cell, and redraw/video/manga/sorter gained `--cors-origin` allowlists.
   Without the displayed origin, the allowlisted (post-K3) mode is unusable.
2. **Sorter navigation + doctor (§3.4b "nh-dw links; it does not shell out").**
   `fetchSorterDoctor()` (`GET /api/doctor`, all four statuses rendered
   distinctly, `skip` ≠ fine) plus **Run slot doctor checks** and **Open
   sorter start page** (`<url>/start`, no token in the URL — Translator-Open
   precedent) in the Sorter panel. `/docs/<name>` is reached from the slot's
   own start page; the extension does not re-implement it.

## Next — small/medium, no decision needed

3. **Remainder sorter/upscale routes.** Client functions exist only in the
   slot; nh-dw does not call: sorter `GET /api/rules` (render bucket pickers
   from the live taxonomy instead of queue payloads), `GET /api/models`,
   `POST /api/review/stage` (server-side staging for the §4d crash-survival
   story); upscale `GET /api/models` + `GET /api/drive/info` (catalog/plan
   metadata; `/api/presets` is already wrapped), `POST /api/build` dry-run
   plan display. Value is mostly picker polish — schedule with the items below.
4. **Sorter media review (`media_review`, §4c).** When the slot is started
   with `--media-root`, `POST /api/media/{queue,stage,review,recheck}` drive
   the folder two-pane review. nh-dw parses the capability but has no UI.
   Same trade-window pattern as §4b; pairs with item 5.
5. **Full trade-window review (§4b/§4d).** Current nh-dw review is per-row
   select + one commit. Missing: batch select (shift-range, "all with this
   candidate/bucket", title search), click-to-stage/take-back panes,
   client-side staging persistence. Server side (`staged`, journal,
   `review-session.json`) is shipped; this is extension UI work only.
6. **Taxonomy chips (§3.4c).** `taxonomy.json` + per-picture sidecar `tags`
   from `sorter.py media` runs are meant to seed `library.html` filters
   (chips, never match conditions). Needs a media-sort output folder on the
   operator host first (CLI-side), then a Browse filter source.

## Decision — owner choice first (handoff §8)

7. **Video-enhancer slot 5011 (N4).** Server contract is frozen and complete:
   probe `{result:"RealVideoEnhancer", slot:"video-enhancer"}`, `GET
   /api/presets` (enums + `*_labeled` twins + numbering guide), `POST
   /api/lint|build|encode` (plan-only, executes nothing), drive-thru
   `POST /api/jobs` → poll → `/api/jobs/file` → `DELETE`, `GET
   /api/drive/info`, `POST /api/model-probe`, token `X-Video-Enhancer-Token`.
   Handoff scopes **V1 = plan-builder client only** (`videoEndpoint.ts`
   cloned from redraw, presets-driven form, lint/build/encode shown for
   copy/execution on the operator host, *no file upload*) and **V2 =
   drive-thru uploads of downloaded videos** (size/timeout/queue UX).
   §8.1 asks the owner to pick V1-only vs V1+V2 before N4 starts. The
   manga/video twin contract (`TWIN.md`) also applies to any envelope change.
8. **`.pack` header freeze (R3, handoff §8.2)** and **context default (§8.3)**
   gate Phase 8/9 below; notebook token UX (§8.4) is koboldcpp-side but
   changes what users paste into our token fields.

## Later — large, sequenced in existing plans

9. **Librarian Chat/Task (N5; nh-dw plan Phases 9–10).** Nothing of
   `koboldClient.ts` / `softRank.ts` / `librarianTask.ts` / `visualVerify.ts`
   exists in `src/` yet. Frozen contract (handoff §6.1): ≤448px JPEG q85,
   ≤4 images/call, `stream:true` SSE, ≤2,500-token Task blackboard,
   embeddings via `/v1/embeddings` + `<site>.vecs.jsonl`, HSV chroma
   pre-check, dual tool protocol (`jinja` native tools vs structured-action
   JSON). Amendments owed in `LIBRARIAN_AND_MULTIROOT_PLAN.md`: **R1** core
   CORS is `--cors-origin` allowlist (not reflect-any-origin — §1.2 is stale),
   **R2** canonical sidecar is `visual-tags/<site>.jsonl` (not `captions/`),
   **R4** paste parser must match the notebook's actual `KCPP_ENDPOINT_JSON`
   print (incl. masked `api_key`), **R5** model menu/default pointer to
   koboldcpp `NHDW_HANDOFF.md` §1 (Gemma text is superseded). Public-tunnel
   Chat additionally waits on K2 core `--cors-origin` (landed) + the slot
   Phase D default flips.
10. **Phase 7 remainder / Phase 8 / 11 / 12b** (existing nh-dw plan §6–7):
    multi-volume mostly shipped (`volumeManager.ts`); Phase 8 slice/sample
    `.pack` writer does not exist (`samplePack.ts` absent) and gates the
    Task sample stage + P1 `.pack` validation; `visual-tags/` reader/writer
    acceptance in `library.html` rides on Phase 10; C# `Nhdw.Desktop`
    (Phase 11) and Hitomi 12b dispatch are desktop-track work.

## Operator / verification (no code, still open)

11. **Combined-session checklist** (handoff §9 / `NHDW_WIRING.md` §6): Phase A
    contract pins (nh-dw side largely exists), token × preflight × wrong-slot
    matrix per slot, live extension-origin CORS against tunnelled slots,
    sorter real-backup offline→auto sort + review commit + restore smoke,
    upscale tall-strip seams (`tools`/slot side pending the ffmpeg-9 fix).
12. **Library Phase 0 gate + P0/P1 runs** (`library-app/WORKLIST.md`): one
    real-device sorter pass with numbers into `WORKLOG.md`; first hardened
    Colab launch (mmproj/embeddings/`--jinja`/password masking); prompt
    tuning on the real model; `index --limit 20` on a real data root →
    confirm `library.html` accepts `visual-tags/`; bearer paste variants
    (bare URL vs full `KCPP_ENDPOINT_JSON:` line); `librarian --batch 4` vs
    extension OffscreenCanvas batch parity. Nothing here is blockable from
    the sandbox — these need the owner's Colab/GPU/browser.

## Explicitly not for nh-dw

- Redraw review/remask app on **5014** (`redraw-review`): standalone local
  CLI/web app; nh-dw keeps explicit mask uploads only.
- Sorter **media folder sorting** over HTTP: `media_folder_sort` is always
  false by design (a browser cannot hand over a local folder); only the
  *review* half is HTTP (item 4).
- `librarian.py` / sorter CLI quality loop (Phase 1 prompts/rules/second
  opinion, sorting sidecar, Molmo/30B — WORKLIST Phase 1–2): operator-host
  config/CLI; extension impact is nil beyond the contracts above.
- Video backlog V-8…V-19 (resume, model pinning, HDR, VFI backends):
  koboldcpp-side; only V1/V2 decides whether nh-dw grows a video surface.
- Upstream KoboldCpp features with no slot contract (SD.cpp image models,
  TTS/whisper/music in cell 5, `kcpp_agent.py`): redraw's Kobold adapter
  already speaks `/sdapi/v1/img2img` server-side; nothing new is offered
  to the extension.

## Suggested order

N1 + doctor/start (landed here) → item 3 polish opportunistically → owner
decision on 5011 scope (§8.1) → items 4+5+6 as one sorter-UI pass → R1/R2/R5
plan amendments (docs-only, anytime) → Phases 8→9→10 per the Librarian plan →
operator checklist (11–12) whenever a Colab/browser session is available.
