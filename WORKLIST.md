# Worklist

Canonical list of open work. The root documentation was consolidated
in December 2026 — see [`DOCS_INDEX.md`](DOCS_INDEX.md) for where
everything lives now. Older handoffs/backlogs are preserved under
[`docs/archive/`](docs/archive/).

## Current state

- PR #65 (branch `arena/121c9753-nh-dw-2-0`) carries the review-fix
  passes plus follow-ups: popup HTML-escaping contract, filename
  template-injection fix, worker relay validation, image magic-byte
  checks in the downloader, TypeScript 5.9 with stricter flags,
  Redraw request timeouts, `tools/` guardrails and atomic writes,
  live CI workflow applied, captures/zips untracked.
- Upscale (5012) + Library Sorter (5013) slots wired in the Chrome tree
  (branch `arena/e00d3b06-nh-dw-2-0`): `upscaleEndpoint.ts` +
  `sorterEndpoint.ts` cloned from the Redraw template, Settings panels,
  26 new endpoint tests; live-verified against the real
  `manga-picture-upscale` slot server (single-image lanczos). Strip mode
  fails on ffmpeg 9.0.2 in the koboldcpp slot itself (image2 muxer pattern)
  — fix belongs there. Record: `docs/plans/UPSCALER_AND_SORTER_SLOTS_PLAN.md`.
- KoboldCpp re-read inventory: `docs/plans/KOBOLDCPP_REMAINING_FOR_NHDW.md`.
  Landed with it: N1 extension-origin display/Copy for slot `--cors-origin`
  allowlists, sorter start-page link + `/api/doctor` client/UI.
  Owner sequence (2027-01-02): sorter UI pass first — landed: all leftover
  sorter routes (rules/models/review-stage) + upscale extras
  (models/drive-info/build dry-run), media review two-pane UI, full Mihon
  trade-window with server+local staging persistence, taxonomy chips in
  Browse (empty until the slot's rules load; chips, never match conditions).
  Then on the worklist, in order: Librarian amendments R1/R2/R4/R5 (landed 2027-01-02) → Phase 8
  `sliceHarvest` pack IO + Slice Builder (landed; harvest/multisrc remain) → Phases 9–10 Chat/Task → operator-side Phase 0/P0/P1
  live runs. `.pack` semantics owner-specified 2027-01-02: optional
  feature, start/count sliders 1–1000 clamped to the title's length
  (complete pack = full download when the whole title fits; otherwise a
  partial pack partial-read by both user Preview and Librarian sample
  stage — never loose pages). A pack is literally the download constrained
  by the sliders, stored chunked a few pages per load. Core resolver +
  chunk codec landed in `src/library/samplePack.ts` (R3 freeze = chunked
  legacy headers, ≤128 bytes each; koboldcpp chunk discovery is P1).
  Context default
  §8.3 decided 2027-01-02: `CustomCtxSize` 24576 (24k) default, 16384 fallback. Video-enhancer 5011
  declined/out-of-scope (owner: nh-dw is static-image only).
- Test suites: Chrome 1181 passing / 4 pending; Firefox 921 / 4.
  Smoke, offline e2e and Firefox lint green in both trees.
- Shared-code groundwork: `shared/src/` is the source of truth for
  shared modules; Chrome consumes the first tranche (see the
  deduplication plan). Firefox switch-over is still pending.

## Open

1. **Tree deduplication, phases 2–4** — extract the remaining
   identical leaf modules to `shared/src`, reconcile the 20 differing
   files (Chrome is the reference tree), then switch Firefox over.
   Plan, drift map and guardrail usage:
   [`docs/plans/TREE_DEDUPLICATION_PLAN.md`](docs/plans/TREE_DEDUPLICATION_PLAN.md).
   Guardrails: `node tools/sync-shared.js`, `node tools/check-tree-drift.js --check`.
2. **Strict-TypeScript burn-down** — enabled so far: `noImplicitAny`,
   `strictNullChecks`, `noFallthroughCasesInSwitch`,
   `noImplicitOverride`, `forceConsistentCasingInFileNames`,
   `noUnusedLocals`, `noUnusedParameters`. Next candidates to evaluate
   one at a time: `useUnknownInCatchVariables`,
   `exactOptionalPropertyTypes`; then module-by-module `any` removal
   (~700 remain in Chrome `src/`).
3. **CI watch** — `.github/workflows/extension-tests.yml` now matches
   `NHDW_Extension_v3.0.0/ci/pending-workflows/` (keep the pair in
   sync). Confirm the bundle-verification step passes on the first
   PRs that trigger it.
4. **History purge (conditional)** — HAR captures remain in git
   history by explicit decision; purge only if the repo is made
   public or widely cloned. Recipe and rationale: [`SECURITY.md`](SECURITY.md).
5. **License decision (deferred by owner)** — root Unlicense vs
   subtree MIT ambiguity left as-is for now.

## Review findings — 2026-12-27

Full-repo review (Chrome 1107 / Firefox 921 tests green, builds
reproduce committed bundles). Ordered highest value first.

- [x] **Firefox ships vulnerable runtime libraries (security).**
  `NHDW_Firefox_v1.0.0/package.json` pins `css-select ^5.1.0` /
  `htmlparser2 ^10.0.0`; `npm audit --omit=dev` reports 4 production
  findings (3 high, 1 moderate) — css-select ≤6.0.0, domutils ≤4.0.2
  (CPU exhaustion on deeply nested/wide documents), css-what,
  htmlparser2 3.4.0–10.1.0. Reachable via
  `NHDW_Firefox_v1.0.0/src/utils/universalChapter.ts:7-8`, which
  parses HTML from arbitrary user-supplied pages. Chrome already uses
  the patched css-select 7.0.0 / htmlparser2 11.0.0. Align Firefox
  ranges, regenerate lockfile + `js/` bundles. Also contradicts
  `DEPENDENCY_MAINTENANCE.md`'s "runtime audit findings 0" claim.
- [x] **Tracked page capture still contains CSRF tokens.**
  `5 website page source` (222 KB, repo root) is a raw `view-source:`
  dump of hentaifox.com with live `csrf-token` meta values and
  `token":"…"` values. It was scrubbed for explicit content
  (`docs/archive/IMPROVEMENT_BACKLOG.md:2388`) but not for
  credentials, and `SECURITY.md` only covers untracked `captures/`
  HARs. Scrub or remove it; extend `SECURITY.md` to tracked captures.
- [x] **~40 MB of `.rar` binaries are tracked.**
  `old deprecated source code/` holds two 15 MB parts
  (`⚝Lustoria Sinthesis⚝`) plus duplicate upstream snapshots.
  Repo is 690 tracked files / 72 MB (58 MB `.git`); `.gitignore`
  already blocks `*.rar`/`*.zip` for new adds. Untrack the archives
  (keep `NHENTAI_API_V2.md` and needed source); external store or
  Git LFS if a snapshot must be kept.
- [~] **CI never runs the `tools/` tests; real-browser e2e is
  invisible.** `.github/workflows/extension-tests.yml` path filters
  cover only the two extension trees and the workflow file, so
  `tools/test-*.js`, `tools/indexer/test-crawl.js` and
  `tools/check-tree-drift.js --check` (all pass locally) can rot
  silently. `scripts/e2e-browser.js` (`npm run test:browser`) is in
  neither CI nor the README/`DEPENDENCY_MAINTENANCE.md` command
  lists. Add a `tools/**` trigger + test job; document or wire
  `test:browser`.
- [~] **Largest, most complex modules have no unit tests.**
  90 of 117 `src` modules are covered, but the gaps are the
  high-risk MV3 surfaces: `src/background/background.ts` (1,982
  lines — message routing, offscreen relay, job markers, DNR
  rules), `src/library/library.ts` (3,170 lines — only DOM wiring
  is exercised by `test/library-ui.test.js`; data-root/OPFS/index
  logic is not), `src/chapters/chapters.ts` (894),
  `src/background/cdnConfigService.ts` (252),
  `src/library/backupIO.ts` (185), `src/library/thumbCache.ts`
  (315), `src/library/webUiApi.ts` (126),
  `src/preview/pdfMergeWarning.ts` (140), all of `src/options/*`.
  Prioritize worker/offscreen protocol and data-root/backup tests.
- [x] **Broken links in the extension README.**
  `NHDW_Extension_v3.0.0/README.md:15-17` points at
  `../SESSION_HANDOFF.md`, `../IMPROVEMENT_BACKLOG.md`,
  `../ADAPTER_WIRING_PLAN.md`, `../ASSET_PLAN.md` — all gone from
  the root after the December 2026 consolidation (now under
  `docs/archive/` and `docs/plans/`). Repoint them; add a
  docs-link check to CI.
- [x] **`DEPENDENCY_MAINTENANCE.md` audit numbers are stale.**
  Claims Chrome "5 → 0" and Firefox "16 → 0" and "runtime-only 0 /
  0"; today `npm audit` reports 2 high for Chrome (jsdom → parse5;
  fix is a breaking jsdom 31.x bump) and 25 total / 4 production
  for Firefox. Re-run and republish the table; schedule the jsdom
  bump.
- [~] **Chrome/Firefox duplication is causing real divergence.**
  `tools/check-tree-drift.js` reports 64 identical, 20 differing,
  33 Chrome-only, 5 Firefox-only; the dependency mismatch above is
  a direct consequence of manual parity. Execute
  `docs/plans/TREE_DEDUPLICATION_PLAN.md` phases 2–4 (Open item 1);
  until then, add a guardrail that fails when dependency ranges
  diverge.
- [x] **Test file lists are hardcoded and silently skip new tests.**
  Chrome `package.json` `test` enumerates 65 files, Firefox 45; a
  new `test/*.test.js` is not run unless someone edits the script
  (the extension README even instructs this). `test:live` runs only
  `test/test.js`. Switch to `mocha "test/**/*.test.js"` (mocha 12
  supports globs; `overrides` already pin `glob`/`minimatch`).
- [x] **Package metadata points at the old upstream.** Both
  `NHDW_Extension_v3.0.0/package.json` and
  `NHDW_Firefox_v1.0.0/package.json` set `repository.url`,
  `bugs.url` and `homepage` to `github.com/Xwilarg/NHentaiDownloader`;
  this repo is `freeforall1932-design/nh-dw-2.0` (already used in
  `ci/README.md` and `docs/plans/ASSET_PLAN.md`). Update the three
  fields in both trees.
- [x] **`cleanName` deletes every `.` from titles.**
  `src/utils/utils.ts:128` includes `'.'` in `invalidCharacter`, so
  `{pretty}` filenames lose dots: "Vol. 1" → "Vol 1", and "1.5"
  collides with "15". Locked in by `test/parsing.test.js:277`, so
  deliberate, but Windows only rejects trailing dots/space, not
  interior dots. Strip only trailing dots (keep `/ \ : * ? " < > |`)
  to remove the collision/corruption risk.
- [x] **`webUiApi` timeout timer can outlive the response.**
  `src/library/webUiApi.ts` stores the timeout timer in the
  `requests` WeakMap and only clears it in `release()`, called by
  `readWebUiJson`/`readWebUiBlob`. If a caller uses the raw
  `Response`, the timer is never cleared; when it fires it sets
  `timedOut = true`, so a later read of the same response is
  misreported as "request timed out". Clear the timer as soon as
  the fetch settles, or tie it to body consumption.
- [x] **`getCdnStatus()` reports servers the extension may not use.**
  `src/background/cdnConfigService.ts` stores the unfiltered API
  list in `memoryCache` and `getCdnStatus()` returns
  `memoryCache.servers` verbatim, whereas `ensureImageServers()`
  filters through `permittedImageServers()`. The popup can show
  image servers that jobs will never use (and compute "missing
  origins" from them). Return the permitted list from
  `getCdnStatus()`.
- [x] **Onboarding/architecture documentation is missing.** No
  `CONTRIBUTING.md` and no architecture note for the
  content-script ↔ service-worker ↔ offscreen ↔ library message
  protocol; that knowledge is spread across long comments in
  `background.ts`, `offscreen.ts`, `downloadNaming.ts`, etc.
  `DOCS_INDEX.md` also omits the extension-local docs
  (`NHDW_Extension_v3.0.0/README.md`,
  `NHDW_Firefox_v1.0.0/README.md`, `PORTING_AUDIT.md`,
  `FIREFOX_PARITY_PLAN.md`). Add a short architecture/message-flow
  doc and link the subtree docs from the index. Also reconcile
  `tools/package.json` `engines.node >=18` with
  `DEPENDENCY_MAINTENANCE.md`'s `^20.19.0 || ^22.13.0 || >=24`.

### Status after the 2026-12-27 batch

Legend: `[x]` done and verified · `[~]` partly done, rest open (see below).

Verified at the end of the batch: Chrome `npm test` **1115 passing / 4 pending**,
Firefox **924 / 4**, `tools` `npm test` all pass (drift matches baseline,
dependency parity, doc links), Firefox `lint:firefox` 0 errors.

Still open, in priority order:

- [ ] **Apply the CI change (needs a human with a workflow-capable credential).**
  The agent cannot push `.github/workflows/`. The complete updated workflow is in
  `NHDW_Extension_v3.0.0/ci/pending-workflows/extension-tests.yml`: `tools/**`,
  `shared/**` and `**/*.md` triggers, and a `tools` job. Apply it as described
  in `ci/README.md`. Until then the tools checks run only locally.
- [ ] **Decide whether `test:browser` belongs in CI.** It was removed from CI on
  2026-09-01 on purpose. It needs a real Chrome/Chromium and may need port 443.
  It is now documented in `DEPENDENCY_MAINTENANCE.md`.
- [ ] **Unit tests for the remaining high-risk modules.** Added this batch:
  `webUiApi.ts` (timeout regression) and `cdnConfigService.getCdnStatus`. Still
  without direct tests: `background/background.ts`, `library/library.ts` (data
  root, OPFS, index), `chapters/chapters.ts`, `library/backupIO.ts`,
  `library/thumbCache.ts`, `preview/pdfMergeWarning.ts`, and `options/*`.
- [ ] **Tree deduplication phases 2–4** (`docs/plans/TREE_DEDUPLICATION_PLAN.md`).
  Done: the guardrail `tools/check-dep-parity.js`. Not done: moving the
  identical leaves and reconciling the 20 differing files.
- [ ] **jsdom 31.x upgrade.** Chrome's remaining 2 high findings are dev-only
  (jsdom → parse5), and need a breaking major.
- [ ] **Identify and archive the RAR blobs.** Ten RARs are untracked but still on
  disk, and they remain in Git history. Move them to external storage. Decide on
  a history purge (`SECURITY.md`). The `⚝Lustoria Sinthesis⚝` parts are not
  referenced anywhere, so their owner should confirm they can be dropped.
- [ ] **Decide the fate of `5 website page source`.** It is now redacted, but it
  is still a third-party page dump. Keep it, or move it under `captures/`
  (ignored).
- [ ] **Behaviour change to note in the next release:** `cleanName` now keeps
  interior dots (`Vol. 1` stays `Vol. 1`, previously `Vol 1`). Trailing dots are
  still removed.
- [ ] **Firefox validator warnings rose from 30 to 40** (`lint:firefox`, 0 errors).
  Not yet investigated.
- [ ] **Release snapshots not regenerated.** `NHDW_Release_v3.0.0/` and the
  Firefox release copy are unchanged, because releasing is a separate decision.

## Active plans

Indexed in [`DOCS_INDEX.md`](DOCS_INDEX.md) under `docs/plans/`
(indexer, librarian/multiroot, new-domain, multisite v4, tailspace,
universal chapter tool, asset plan, adapter wiring, tree
deduplication).
