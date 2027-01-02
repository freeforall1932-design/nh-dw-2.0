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

3. **Remainder sorter/upscale routes — LANDED (2027-01-02, owner-selected
   sorter pass).** `fetchSorterRules` (`GET /api/rules`, buckets rendered in
   the panel + seeding item 6 chips), `fetchSorterModels` (`GET
   /api/models`), `stageSorterReview` (`POST /api/review/stage`, §4d
   persistence); upscale `fetchUpscaleModels` (`GET /api/models` → model-field
   datalist), `fetchUpscaleDriveInfo` (`GET /api/drive/info`), and
   `buildUpscalePlan` (`POST /api/build` dry-run display, `executed:false`
   surfaced, strip builds require the source height). All health-gated,
   token-bound, explicit-click only.
4. **Sorter media review (`media_review`, §4c) — LANDED (2027-01-02).**
   `fetchMediaQueue`/`stageMediaReview`/`submitMediaReview`/`recheckMedia`
   (`POST /api/media/{queue,stage,review,recheck}`) with a two-pane UI
   gated on the `media_review` capability: operator-host folder path +
   optional rules path, on-reject mode, dry-run toggle, recheck. Folder
   sorting itself remains CLI-only by design (`media_folder_sort: false`
   is still never offered).
5. **Full trade-window review (§4b/§4d) — LANDED (2027-01-02).** Both review
   panes (Mihon + media) now share one trade-window implementation mirroring
   the slot's `web/review.html`: checkbox multi-select with shift-range,
   filter box, "all with candidate / all in bucket" helpers, candidate and
   default chips, destination buttons (keep/next/reject/named bucket),
   click-to-stage / click-to-take-back staged groups, stage-all-under-most-
   likely. Staging persists via the slot stage routes **and** browser
   storage; server `staged` is authoritative on load (§4d). Commits are
   grouped batch answers; a failed commit keeps the staged list for retry.
6. **Taxonomy chips (§3.4c) — LANDED empty-ready (2027-01-02).** Pure
   normalizers in `src/library/taxonomy.ts` (`normalizeTaxonomy` for
   `taxonomy.json`, `normalizeSidecarTags`, rules-spec → chips mirroring the
   slot's `bucket_tags`). The Browse bar renders chips after **Load rules &amp;
   models** (merged mihon+media specs) and stays hidden until then;
   clicking a chip applies any matching tags to the existing Browse tag
   filters. Chips remain descriptions, never match conditions.

## Decision — owner choice first (handoff §8)

7. **Video-enhancer slot 5011 (N4) — DECLINED, out of scope.** Owner
   confirmed 2027-01-02: nh-dw does not take video; it handles static
   images only. Neither handoff §8.1 option is built — no V1 plan-builder
   (`videoEndpoint.ts`/Settings panel) and no V2 drive-thru uploads. The
   koboldcpp-side contract stays as documented there for anyone running
   the slot standalone, but nothing in nh-dw calls it: no settings, token,
   routes, or UI. Still-image work goes to Manga Upscale 5012 only. Do
   not re-open unless the owner explicitly reverses this.
8. **`.pack` header freeze (R3, handoff §8.2)** and **context default (§8.3)**
   gate Phase 8/9 below; notebook token UX (§8.4) is koboldcpp-side but
   changes what users paste into our token fields. Explained to the owner
   2027-01-02; decision deferred to Phase 8 (nothing in the sorter pass or
   cover-only Task mode is blocked by either): R3 = freeze the Phase 8
   `.pack` writer to one header layout before files are written. Owner
   specified the pack semantics 2027-01-02: **optional** feature, **two
   sliders (start page + pages to save, 1–1000 each — long multi-story titles)**, resolved range
   clamped to the title's real length (20-page title at start 1/save 1000 =
   pages 1–20, a **complete** pack treated as a full download; anything else
   **partial**), and the pack being literally the download constrained by
   the sliders, stored **chunked a few pages per load** (owner direction:
   chunk it 1 by 1 or a few per load, since 1000 offsets can't fit one
   128-byte header) and partial-read by both the user Preview and the
   Librarian sample stage — never loose page files. Implemented core:
   `src/library/samplePack.ts` (resolver + chunk codec/writer + tolerant
   reader, `test/sample-pack.test.js`); file IO and
   Slice Builder sliders remain Phase 8 UI work. Header freeze = **chunked legacy format**: each chunk file carries a
   ≤128-byte `offsets[]`/`sizes[]` header (the shape koboldcpp already
   parses per file, filename range = chunk start), a few pages per file —
   no footer index needed. Remaining P1 item: koboldcpp-side discovery of
   the chunk covering a wanted page (preset `find_pack` ranges like `1-5`
   don't cover arbitrary slider ranges) + validation against real chunks; §8.3 decided 2027-01-02: notebook `CustomCtxSize` default `24576` (24k),
   fallback `16384` on VRAM-tight presets — backend-only, the
   extension's §6.1 budgets are context-independent.

## Later — large, sequenced in existing plans

9. **Librarian Chat/Task (N5; nh-dw plan Phases 9–10).** Nothing of
   `koboldClient.ts` / `softRank.ts` / `librarianTask.ts` / `visualVerify.ts`
   exists in `src/` yet. Frozen contract (handoff §6.1): ≤448px JPEG q85,
   ≤4 images/call, `stream:true` SSE, ≤2,500-token Task blackboard,
   embeddings via `/v1/embeddings` + `<site>.vecs.jsonl`, HSV chroma
   pre-check, dual tool protocol (`jinja` native tools vs structured-action
   JSON). Amendments landed 2027-01-02 in `LIBRARIAN_AND_MULTIROOT_PLAN.md` (§§1.1/1.2/1.4/5.2): **R1** core
   CORS is `--cors-origin` allowlist (not reflect-any-origin — §1.2 is stale),
   **R2** canonical sidecar is `visual-tags/<site>.jsonl` (not `captions/`),
   **R4** paste parser matched to the notebook's actual `KCPP_ENDPOINT_JSON`
   print (incl. masked `api_key`), **R5** model menu/default pointer to
   koboldcpp `NHDW_HANDOFF.md` §1 (Gemma text is superseded). R1/R2/R4/R5 closed 2027-01-02 (R4: §1.2 parser rules — printed `api_key` always masked, real token only in `koboldcpp_endpoint.json`). Public-tunnel
   Chat additionally waits on K2 core `--cors-origin` (landed) + the slot
   Phase D default flips.
10. **Phase 7 remainder / Phase 8 / 11 / 12b** (existing nh-dw plan §6–7):
    multi-volume mostly shipped (`volumeManager.ts`); Phase 8 sample-pack
    core landed (`samplePack.ts`: slider resolver + chunk codec/reader +
    tests) + pack IO landed (`sliceHarvest.ts` chunk plan/build, assets ledger, slice meta, Sources Slice Builder panel) — slice harvest rows/thumbs, Sources list management, and the `multisrc` engine remain, and still gate
    the Task sample stage + P1 `.pack` validation; `visual-tags/` reader/writer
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

Owner sequence confirmed 2027-01-02: N1 + doctor/start → sorter UI pass
(items 3–6, landed) → R1/R2/R5 plan amendments (docs-only, landed 2027-01-02) → Phase 8
`.pack` writer (R3 chunk freeze landed; §8.3 decided: 24k default) → Phases 9→10 per the Librarian
plan → operator checklist (11–12) whenever a Colab/browser session is
available. Everything stays sequenced on the worklist; nothing is dropped.
