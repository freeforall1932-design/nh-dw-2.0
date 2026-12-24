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
- Test suites: Chrome 1107 passing / 4 pending; Firefox 921 / 4.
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

## Active plans

Indexed in [`DOCS_INDEX.md`](DOCS_INDEX.md) under `docs/plans/`
(indexer, librarian/multiroot, new-domain, multisite v4, tailspace,
universal chapter tool, asset plan, adapter wiring, tree
deduplication).
