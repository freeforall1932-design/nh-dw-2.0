// Compact "now" view selectors (phase 5, §4): the slim panel shows only rows
// that need attention right now — downloading (cancelable) or failed
// (retryable) — while the full list lives in the library Queue manager. Both
// surfaces share these pure selectors, so "now" means the same thing
// everywhere.

const assert = require("assert");
const { compactQueueRows, statusLabel } = require("../build/test/library/queueRows.js");
const { emptyBookmarkState } = require("../build/test/utils/bookmarkQueue.js");

function item(id, status, extra = {}) {
    return Object.assign({
        id, site: "nhentai", title: "T " + id, thumbnail: "", pages: 0,
        source: "paste", sourceUrl: "", addedAt: 0, selected: false,
        status, error: "", filename: ""
    }, extra);
}

describe("compactQueueRows: the panel's now list", () => {
    it("shows downloading and failed rows, in queue order", () => {
        const state = emptyBookmarkState();
        state.items = [
            item("1", "done"),
            item("2", "downloading"),
            item("3", "saved"),
            item("4", "failed"),
            item("5", "downloading"),
        ];
        assert.deepStrictEqual(compactQueueRows(state).map((i) => i.id), ["2", "4", "5"]);
    });

    it("is empty when everything is done or saved — the quiet state", () => {
        const state = emptyBookmarkState();
        state.items = [item("1", "done"), item("2", "saved")];
        assert.deepStrictEqual(compactQueueRows(state), []);
    });

    it("handles an empty store", () => {
        assert.deepStrictEqual(compactQueueRows(emptyBookmarkState()), []);
    });
});

describe("statusLabel", () => {
    it("maps the four states", () => {
        assert.strictEqual(statusLabel(item("1", "saved")), "bookmarked");
        assert.strictEqual(statusLabel(item("1", "downloading")), "downloading");
        assert.strictEqual(statusLabel(item("1", "done")), "done");
        assert.strictEqual(statusLabel(item("1", "failed")), "failed");
    });
});
