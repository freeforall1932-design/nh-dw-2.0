# CI files that must be committed by hand

## The rule

**Nothing under `.github/workflows/` can be pushed by the Arena agent.**

The GitHub App the agent authenticates as does not carry the `workflows`
permission, so any push whose diff touches a workflow file is rejected by the
remote *before* any of the other commits land:

```
! [remote rejected] arena/<session> -> arena/<session>
  (refusing to allow a GitHub App to create or update workflow
   `.github/workflows/extension-tests.yml` without `workflows` permission)
error: failed to push some refs to 'https://github.com/freeforall1932-design/nh-dw-2.0.git'
```

This is not a transient failure and there is no flag that works around it. It
has always been the case in this repository: **workflow changes are a manual
commit**, made by a human either through the GitHub web UI or from a local
clone with a normal user credential. The 2026-09-01 CI cleanup (removing the
real-browser jobs) was done the same way.

## How this folder is used

Whenever an agent session wants a workflow change, it writes the **complete
intended workflow file** into `ci/pending-workflows/` instead of editing
`.github/workflows/` — that keeps the rest of the session's work pushable — and
records the pending change in `SESSION_HANDOFF.md`. A human then applies it.

To apply a pending file:

```bash
# from the repository root, with a normal (non-app) git credential
cp NHDW_Extension_v3.0.0/ci/pending-workflows/extension-tests.yml \
   .github/workflows/extension-tests.yml
git add .github/workflows/extension-tests.yml
git commit -m "ci: broaden extension-tests trigger paths"
git push
```

or paste the file's contents into the GitHub web editor at
`.github/workflows/extension-tests.yml` and commit from the browser.

Once a pending file has been applied and the workflow in `.github/workflows/`
matches it, the copy here is redundant — leave it in place as the readable
mirror of what CI runs, and update it in the same commit whenever the real
workflow changes.

## Applied — asset triggers, PR runs, bundle verification (December 2026)

The pending mirror has been applied to `.github/workflows/extension-tests.yml`
(as part of PR #65). The live workflow now:

- removes the stale `NHDW_Release_v3.0.0/**` trigger;
- adds `NHDW_Extension_v3.0.0/js/**`, `assets/**` and `Icon*.png` triggers,
  so a bundle- or icon-only change runs CI;
- adds a `pull_request` trigger with the same path filters, and limits the
  workflow token to `contents: read`;
- adds a **Verify committed bundles match source** step after each build
  (`git diff --exit-code -- js`), so a stale or hand-edited committed bundle
  can no longer ship to unpacked installs unnoticed;
- carries the Firefox job and all Firefox triggers.

Keep `ci/pending-workflows/extension-tests.yml` byte-identical to the live
workflow from now on: when the workflow changes, edit the pending mirror
first and copy it over the live file in the same commit, so the two never
drift apart.
