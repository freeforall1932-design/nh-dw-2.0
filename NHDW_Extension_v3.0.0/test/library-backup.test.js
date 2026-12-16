// Phase 4b pure halves (INDEXER_PLAN.md §7.1/§8.2 + the Item 52 backup
// extension): visit-entry sanitizing, the union import rules, the transfer
// payload's library section, and the shared-database constants. The
// showDirectoryPicker/OPFS glue (dataRoot.ts, libraryStore.ts,
// thumbCache.ts) is browser-only and stays out of node tests.
//
// Contracts pinned here:
//  * sanitizeVisitEntry refuses junk in words of shape (null), fills missing
//    timestamps in order (given → other timestamp → now), and coerces the
//    count to >= 1 — a hand-edited backup cannot poison the log.
//  * visitsToImport / mergeImportedWatches: union, LOCAL WINS, never
//    deletes — the Item 52 policy, extended to the library stores.
//  * The transfer payload's library section is OPTIONAL and backward
//    compatible: old builds ignore it, files without it parse unchanged,
//    and a library-only file imports even with an empty queue/history.

const assert = require("assert");
const {
    buildTransferPayload,
    parseTransferPayload,
    serializeTransfer,
    TRANSFER_APP_ID,
} = require("../build/test/utils/queueTransfer.js");
const {
    sanitizeVisitEntry,
    visitsToImport,
} = require("../build/test/utils/visitedLog.js");
const {
    mergeImportedWatches,
    sanitizeWatchList,
    WATCHES_STORAGE,
    createWatch,
} = require("../build/test/library/watches.js");
const {
    LIBRARY_DB_NAME,
    LIBRARY_DB_VERSION,
    HANDLES_STORE_NAME,
    THUMBS_STORE_NAME,
    VISITED_STORE_NAME,
    VOLUMES_STORE_NAME,
} = require("../build/test/utils/libraryDb.js");

function visitEntry(key, lastVisited, extra) {
    return Object.assign({
        key,
        site: "nhentai",
        id: key.split(":")[1] || key,
        title: "T " + key,
        cover: "",
        pages: 5,
        sourceUrl: "https://nhentai.net/g/" + (key.split(":")[1] || key) + "/",
        firstVisited: lastVisited - 1000,
        lastVisited,
        visitCount: 1,
    }, extra || {});
}

describe("backup visit sanitizing", () => {
    it("accepts a good row unchanged", () => {
        const entry = sanitizeVisitEntry(visitEntry("nhentai:1", 5000));
        assert.ok(entry);
        assert.strictEqual(entry.key, "nhentai:1");
        assert.strictEqual(entry.visitCount, 1);
        assert.strictEqual(entry.firstVisited, 4000);
    });

    it("refuses junk and rows without a usable site:id", () => {
        assert.strictEqual(sanitizeVisitEntry(null), null);
        assert.strictEqual(sanitizeVisitEntry("nope"), null);
        assert.strictEqual(sanitizeVisitEntry({ title: "no id" }), null);
        assert.strictEqual(sanitizeVisitEntry({ id: "nhentai:1" }), null, "a composite id means the caller composed it — refused");
    });

    it("fills missing timestamps: given → other timestamp → now", () => {
        const now = 90000;
        const onlyFirst = sanitizeVisitEntry(Object.assign(visitEntry("nhentai:1", 5000), { lastVisited: undefined }), now);
        assert.strictEqual(onlyFirst.lastVisited, 4000);
        assert.strictEqual(onlyFirst.firstVisited, 4000);
        const neither = sanitizeVisitEntry({ id: "2", site: "nhentai" }, now);
        assert.strictEqual(neither.firstVisited, now);
        assert.strictEqual(neither.lastVisited, now);
    });

    it("coerces a nonsense visit count to 1", () => {
        const entry = sanitizeVisitEntry(Object.assign(visitEntry("nhentai:1", 5000), { visitCount: -7 }));
        assert.strictEqual(entry.visitCount, 1);
    });
});

describe("backup union rules (local wins, never deletes)", () => {
    it("visitsToImport adds only keys the log lacks", () => {
        const local = [visitEntry("nhentai:1", 1000), visitEntry("nhentai:2", 2000)];
        const imported = [visitEntry("nhentai:2", 9999), visitEntry("nhentai:3", 3000)];
        const toImport = visitsToImport(local, imported);
        assert.deepStrictEqual(toImport.map((e) => e.key), ["nhentai:3"], "the local nhentai:2 row wins untouched");
    });

    it("mergeImportedWatches merges by id, local wins", () => {
        const local = [createWatch("w1", "nhentai", [17], "vanilla", 1)];
        const edited = Object.assign({}, local[0], { label: "hand-edited label" });
        const imported = [edited, createWatch("w2", "nhentai", [1223], "english", 2)];
        const merged = mergeImportedWatches(local, imported);
        assert.strictEqual(merged.added, 1);
        assert.strictEqual(merged.watches.length, 2);
        assert.strictEqual(merged.watches.find((w) => w.id === "w1").label, "vanilla", "the local row is never overwritten");
    });

    it("sanitizeWatchList still guards the restored watches list", () => {
        assert.strictEqual(sanitizeWatchList([{ id: "junk" }]).length, 0);
    });

    it("names the watches storage key", () => {
        assert.strictEqual(WATCHES_STORAGE, "libraryWatches");
    });
});

describe("transfer payload library section", () => {
    function minimalBookmarks() {
        return { v: 3, items: [{ id: "1", title: "T", addedAt: 5, selected: true, state: "pending" }] };
    }

    it("round-trips a payload with a library section", () => {
        const library = {
            watches: sanitizeWatchList([createWatch("w1", "nhentai", [17, 1223], "vanilla + english", 1)]),
            visits: [sanitizeVisitEntry(visitEntry("nhentai:9", 7000))],
        };
        const payload = buildTransferPayload(minimalBookmarks(), {}, new Date("2026-11-26"), library);
        assert.ok(payload.library, "a non-empty library section rides along");
        const parsed = parseTransferPayload(serializeTransfer(payload));
        assert.strictEqual(parsed.ok, true);
        assert.strictEqual(parsed.library.watches.length, 1);
        assert.strictEqual(parsed.library.visits.length, 1);
        assert.strictEqual(parsed.library.visits[0].key, "nhentai:9");
    });

    it("omits an empty library section entirely", () => {
        const payload = buildTransferPayload(minimalBookmarks(), {}, new Date("2026-11-26"), { watches: [], visits: [] });
        assert.strictEqual("library" in payload, false);
        const parsed = parseTransferPayload(serializeTransfer(payload));
        assert.strictEqual(parsed.ok, true);
        assert.strictEqual(parsed.library, undefined);
    });

    it("an old file without a library section still parses", () => {
        const oldText = serializeTransfer(buildTransferPayload(minimalBookmarks(), {}, new Date("2026-01-01")));
        const parsed = parseTransferPayload(oldText);
        assert.strictEqual(parsed.ok, true);
        assert.strictEqual(parsed.library, undefined);
    });

    it("tolerates a hand-edited, malformed library section", () => {
        const library = {
            watches: sanitizeWatchList([createWatch("w1", "nhentai", [17], "vanilla", 1)]),
            visits: [sanitizeVisitEntry(visitEntry("nhentai:9", 7000))],
            dead: ["nhentai:1"],
        };
        const payload = buildTransferPayload(minimalBookmarks(), {}, new Date("2026-11-26"), library);
        payload.library = { watches: "nonsense", visits: 42, dead: true };
        const parsed = parseTransferPayload(serializeTransfer(payload));
        assert.strictEqual(parsed.ok, true);
        assert.deepStrictEqual(parsed.library.watches, []);
        assert.deepStrictEqual(parsed.library.visits, []);
        assert.deepStrictEqual(parsed.library.dead, []);
    });

    it("carries the same app marker", () => {
        assert.strictEqual(TRANSFER_APP_ID, "nh-downloader-transfer");
    });
});

describe("shared database constants (phase 4b)", () => {
    it("the handles store survives the v4 volume registry upgrade", () => {
        assert.strictEqual(LIBRARY_DB_NAME, "nhdw-library");
        assert.strictEqual(LIBRARY_DB_VERSION, 4);
        assert.strictEqual(HANDLES_STORE_NAME, "handles");
        assert.strictEqual(THUMBS_STORE_NAME, "thumbs");
        assert.strictEqual(VISITED_STORE_NAME, "visited");
        assert.strictEqual(VOLUMES_STORE_NAME, "volumes");
    });
});
