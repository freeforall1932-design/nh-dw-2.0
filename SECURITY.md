# Security notes

## Former captures in git history (December 2026)

Older commits contain a `captures/` folder with HAR network captures and
HTML dumps taken from test sites, several `.zip` bundles that themselves
contain HARs, and a self-signed test-fixture keypair under
`scripts/fixtures/`. One HAR included a session `x-csrf-token` header.

These paths were untracked from the working tree in PR #65 (the files
remain on the maintainer's disk and are covered by `.gitignore`
`captures/`, `*.har`, `*.zip`, `*.rar`), but they remain in git history.

**Decision (December 2026): no history rewrite for now.** The repository
is personal and not widely cloned, the captured tokens are
session-scoped and believed long expired, and the fixture key only
protects the local HTTPS test server (browsers under test run with
certificate errors ignored). As a precaution the fixture keypair
(`nhentai.test.key` / `nhentai.test.crt`, both trees) was regenerated.

If this repository is ever made public or widely cloned, purge before
publishing:

```sh
git filter-repo \
  --path captures/ --path '*.har' --path '*.zip' --path '*.rar' \
  --path '*/scripts/fixtures/nhentai.test.key' --invert-paths
```

Then force-push all branches and ask every clone to re-clone. Treat any
credential that ever appeared in a capture as burned: rotate it on the
issuing service (the session tokens mentioned above are expected to be
expired; anything long-lived must be assumed compromised).

Going forward: never commit `captures/`, `*.har`, `*.zip` or `*.rar`
site dumps. `.gitignore` already excludes them.
