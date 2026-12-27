// Loaded first via `mocha --file` so it applies to every suite.
//
// Several suites replace the global URL (to exercise fallback paths) and some
// restored it with `delete globalThis.URL`, which removed the built-in for every
// suite that ran afterwards. Snapshot the real URL once and put it back after
// each test. Suites that set URL inside before()/after() are unaffected: they
// assign Node's own URL class, which is the same value.

const ORIGINAL_URL = globalThis.URL;

afterEach(function () {
    if (globalThis.URL !== ORIGINAL_URL) {
        globalThis.URL = ORIGINAL_URL;
    }
});
