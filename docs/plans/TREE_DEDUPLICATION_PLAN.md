# Tree deduplication plan (Chrome / Firefox)

## Why

`NHDW_Extension_v3.0.0` (Chrome, 117 src files) and `NHDW_Firefox_v1.0.0`
(Firefox, 89 src files) duplicate most of their source. Every fix has to
be made twice, and the copies drift. This plan removes the duplication
incrementally — **Chrome first, Firefox later** — with a guardrail so
drift cannot silently grow back.

## Current state (December 2026, after phase 1)

Measured by `tools/check-tree-drift.js` over `src/**` (`*.ts`, by content hash):

| Category | Count | Notes |
| --- | ---: | --- |
| Identical in both trees | 64 | Byte-identical candidates for sharing |
| Differing (both trees, different content) | 20 | 16 pre-existing + 4 import-path-only diffs from phase 1 rewiring (see below) |
| Chrome-only | 33 | 28 `library/` + `utils/libraryDb.ts` + `utils/visitedLog.ts` (Chromium-only features), + 3 `src/shared/utils/` copies from phase 1 |
| Firefox-only | 5 | `content/siteUi.ts`, `utils/embeddedUi.ts`, + the 3 not-yet-migrated `utils/` originals from phase 1 |

## Mechanism: source of truth + copy-sync

`shared/src/**` at the repo root is the single source of truth for
shared modules. Each consuming tree carries a committed copy under
`<tree>/src/shared/**`, kept byte-identical by `tools/sync-shared.js`.
Committed copies (rather than cross-tree imports) keep each tree
buildable and testable standalone — webpack, ts-loader and the
`tsconfig.test.json` compiles never reach outside their own tree, and
the test suites' `build/test/...` require paths stay stable.

Rules:

- **Never edit a tree copy directly.** Edit `shared/src/...`, then run
  `node tools/sync-shared.js` and commit the copies in the same commit.
- `node tools/sync-shared.js --check` fails on stale/orphan copies.
- `node tools/check-tree-drift.js --check` (wired into `tools` npm test)
  fails if the drift set differs from `tools/tree-drift-baseline.json`
  in either direction. Intentional changes regenerate the baseline in
  the same commit (`node tools/check-tree-drift.js --write-baseline`).

## Phase 1 — mechanism + first tranche (done, December 2026)

- Created `shared/src/utils/` with the first tranche of zero-import
  leaf modules: `downloadFormats.ts`, `apiAuth.ts`, `artifactName.ts`.
- Chrome rewired: originals deleted from `src/utils/`, copies live in
  `src/shared/utils/`, 14 importer files point at `../shared/utils/...`,
  4 test files require the new compiled paths, `tsconfig.test.json`
  includes `src/shared/**/*.ts`. Chrome build + 1107 tests green.
- Firefox untouched (still uses its `src/utils/` originals).
- Guardrail tooling added (`sync-shared.js`, `check-tree-drift.js`,
  baseline) and wired into `tools` tests.

To extract the next module: copy tree original → `shared/src/<path>`,
run `sync-shared.js`, delete the tree original, rewire import
specifiers (resolve each relative specifier, rewrite to the
`shared/` location), update any `build/test/...` requires in tests,
extend the tree's `tsconfig.test.json` include if needed, regenerate
the drift baseline, verify build + tests.

## Phase 2 — remaining identical leaves (Chrome next, then Firefox)

Zero-intra-import identical modules still duplicated (importer counts
from the phase-1 analysis; recompute before each tranche):

- `parsing/AParsing.ts` (6), `parsing/GalleryEmbed.ts` (6),
  `utils/tailspaceIds.ts` (6), `sources/cdnConfig.ts` (5),
  `utils/archiveIdentity.ts` (4), `utils/mirrorFallback.ts` (4),
  `options/AOption.ts` (3), `parsing/CardParsing.ts` (3),
  `background/downloadNaming.ts` (2), `options/nameTemplate.ts` (2),
  `utils/streamingZip.ts` (2), `utils/turboStream.ts` (2),
  `background/siteHeaderRules.ts` (1), `parsing/hitomiHtml.ts` (1),
  `parsing/hentaieraHtml.ts` (1), `parsing/hentaifoxHtml.ts` (1),
  `parsing/hentaienvyHtml.ts` (1)

Then modules with only downward imports (utils → utils, parsing →
utils), bottom-up: `utils/downloadHistory.ts`, `utils/siteProfiles.ts`,
`utils/uiSelfTest.ts`, `parsing/tailspaceData.ts`, etc.

## Phase 3 — reconcile the differing files

For each differing file, classify every hunk as **intentional**
(platform API, feature presence) or **accidental drift**. Accidental
drift is reconciled toward the Chrome version (Chrome is the reference
tree), leaving only intentional differences behind — ideally behind
small platform seams (e.g. `chrome.*` vs `browser.*` wrappers) so the
file can then move to `shared/src` wholesale.

Largest known divergences (Chrome-only vs Firefox-only lines):

| File | Chrome-only | Firefox-only | Note |
| --- | ---: | ---: | --- |
| `preview/bookmarkPanel.ts` | 81 | 943 | Firefox embedded-UI extras (`siteUi.ts`/`embeddedUi.ts` ecosystem) |
| `preview/preview.ts` | 29 | 214 | Firefox-only bootstrap paths |
| `background/background.ts` | 337 | 288 | Offscreen/library wiring differs by platform |
| `preview/popupSettings.ts` | 94 | 96 | Settings sections differ |
| `background/Downloader.ts` | 54 | 5 | Mostly private-method layout; content largely shared |
| `utils/queueTransfer.ts` | 47 | 4 | Chrome extra queue features |
| `background/downloadControl.ts` | 33 | 1 | Chrome extras |
| `options/options.ts` | 30 | 74 | Firefox embedded-UI section |
| `background/bookmarkService.ts` | 27 | 10 | Small feature deltas |
| `content/titleBookmark.ts` | 23 | 0 | Chrome extras |
| `preview/activeTabGallery.ts` | 22 | 61 | Tab handling differs |
| `utils/batchPipeline.ts` | 10 | 4 | Near-identical |
| `preview/message.ts` | 2 | 19 | Firefox `hostGrantNotice` |
| `preview/popup.ts` | 7 | 6 | Near-identical (import paths after phase 1) |
| `utils/listSettings.ts` | 6 | 5 | Near-identical |
| `offscreen/offscreen.ts` | 2 | 2 | Near-identical |

(Numbers include phase-1 import-path rewrites in Chrome; treat small
files as "sync after checking the handful of hunks".)

## Phase 4 — Firefox switch-over

1. Flip `NHDW_Firefox_v1.0.0` to `enabled: true` in `tools/sync-shared.js`.
2. `node tools/sync-shared.js` — copies land in `src/shared/utils/`.
3. Rewire Firefox import specifiers `utils/...` → `shared/utils/...`
   (same mechanical rewrite as phase 1), delete Firefox originals.
4. Add `src/shared/**/*.ts` to Firefox `tsconfig.test.json`; update
   Firefox test `build/test/...` requires.
5. Firefox build + full test suite green; smoke + e2e green.
6. Regenerate the drift baseline (`--write-baseline`); the three
   phase-1 modules (and any phase-2 ones) flip from Firefox-only to
   identical.

## Phase 5 (optional) — drop committed copies

Only if copy-sync becomes painful: switch both builds to generate
`src/shared/` from `shared/src/` in a `prebuild` step and gitignore
the copies. Deferred — committed copies keep each tree independently
buildable from a bare checkout, which matters more today.

## Risks

- Test suites require compiled outputs by path (`build/test/...`);
  moving a module breaks those requires — update in the same commit
  (phase 1 hit 4 files).
- Each tree has its own explicit `tsconfig.test.json` include list;
  new `src/shared/**` locations must be added per tree.
- `src/` is not shipped (only `js/` bundles are), so packaging
  (`package-chrome.js`, `package-firefox.js`) is unaffected — but CI's
  bundle-verify step will catch stale bundles if a rebuild is missed.
