# Contributing

This repository holds two browser extensions and some offline tools:

- `NHDW_Extension_v3.0.0/`: Chrome (MV3), the reference tree.
- `NHDW_Firefox_v1.0.0/`: Firefox.
- `shared/`: source of truth for code shared by both trees.
- `tools/`: offline maintenance scripts (zero dependencies).
- `docs/`: plans, guides and archive. `DOCS_INDEX.md` lists every document.

Read `docs/guides/ARCHITECTURE.md` first. It explains the components and the
message protocol.

## Setup

Node: use an active LTS line, `^20.19.0 || ^22.13.0 || >=24.0.0`
(see `DEPENDENCY_MAINTENANCE.md`).

```sh
cd NHDW_Extension_v3.0.0      # or NHDW_Firefox_v1.0.0
npm ci
npm run build                 # webpack → js/ (committed bundles)
npm test                      # compile tests, run mocha
```

Other checks:

- `npm run test:smoke`, `npm run test:e2e`: window-less checks of the MV3 bundles.
- `npm run test:browser`: real-browser run. Needs Chrome or Chromium on your machine.
- `cd tools && npm test`: repository checks (drift, dependency parity, doc links).

## Rules

1. **Edit `src/`, never `js/`.** Rebuild and commit the `js/` output with the
   source change. CI fails if the committed bundles differ from a rebuild.
2. **Shared modules:** edit `shared/src/**`, then run `node tools/sync-shared.js`
   and commit the copies in the same commit. Never edit a tree's copy directly.
3. **Keep the trees in step.** Run `node tools/check-tree-drift.js --check` and
   `node tools/check-dep-parity.js`. Intentional drift updates
   `tools/tree-drift-baseline.json` in the same commit.
4. **New tests** go in `test/*.test.js`. The `test` script globs that folder, so
   no list needs editing. Tests must not leave global state behind: restore
   anything you replace (for example `globalThis.URL`).
5. **Dependencies:** pin the same range in both trees for shared packages, and
   record audit results in `DEPENDENCY_MAINTENANCE.md`.
6. **Workflows:** `.github/workflows/` cannot be pushed by the agent tooling.
   Write the change to `NHDW_Extension_v3.0.0/ci/pending-workflows/` and follow
   `ci/README.md`.
7. **Docs:** links must resolve (`tools/check-doc-links.js`). Do not edit
   `docs/archive/`, which is historical.

## Never commit

- Captures or HARs (`captures/`, `*.har`), archives (`*.zip`, `*.rar`), or
  secrets. Redact `csrf-token`, `token` and cookie values in any page dump
  before it is committed. See `SECURITY.md`.
- Build output outside `js/` (`build/`, `dist/`, `node_modules/` are ignored).

## Pull requests

- Keep one concern per change, and say which tree(s) it touches.
- Put the test counts you ran in the description (`npm test` in each tree).
- If you change the message protocol or a storage key, update
  `docs/guides/ARCHITECTURE.md` in the same change.
