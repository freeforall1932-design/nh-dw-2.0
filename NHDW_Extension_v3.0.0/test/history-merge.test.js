// History merge (INDEXER_PLAN.md §5 History rail, phase 5): the visited log
// and the download history become ONE list through mergeHistoryRows. Contracts
// pinned here:
//  * Union keyed by the composite "site:id"; a visited row carries its
//    title/cover/pages/visit counts.
//  * A download with NO visit still appears — queue-paste downloads never
//    visit — with no visit data ("downloaded without a visit").
//  * The ✓ flag and artifact name come ONLY from the download history.
//  * Sort: most recently visited first, never-visited rows follow by most
//    recently downloaded, ties break by key. Deterministic.
//  * Junk in either store is tolerated, never thrown on.

const assert = require("assert");
const { mergeHistoryRows } = require("../build/test/library/historyMerge.js");

const VISIT = (key, site, id, title, lastVisited, visitCount = 1) => ({
    key, site, id, title, cover: "", pages: 3,
    firstVisited: lastVisited - 1000, lastVisited, visitCount,
});

describe("mergeHistoryRows: union of visited log + download history", () => {
    it("merges a visited-and-downloaded row into one entry", () => {
        const rows = mergeHistoryRows(
            [VISIT("nhentai:1", "nhentai", "1", "Title One", 5000)],
            { "nhentai:1": { filename: "NHDW/Title One.zip", when: 7000 } });
        assert.strictEqual(rows.length, 1);
        assert.strictEqual(rows[0].title, "Title One");
        assert.strictEqual(rows[0].lastVisited, 5000);
        assert.strictEqual(rows[0].visitCount, 1);
        assert.strictEqual(rows[0].downloaded, true);
        assert.strictEqual(rows[0].artifact, "NHDW/Title One.zip");
        assert.strictEqual(rows[0].downloadedAt, 7000);
    });

    it("keeps a downloaded-but-never-visited row (no visit data)", () => {
        const rows = mergeHistoryRows([], { "imhentai:9": { filename: "imhentai/9.cbz", when: 8000 } });
        assert.strictEqual(rows.length, 1);
        assert.strictEqual(rows[0].site, "imhentai");
        assert.strictEqual(rows[0].id, "9");
        assert.strictEqual(rows[0].title, "");
        assert.strictEqual(rows[0].lastVisited, null);
        assert.strictEqual(rows[0].visitCount, 0);
        assert.strictEqual(rows[0].downloaded, true);
        assert.strictEqual(rows[0].artifact, "imhentai/9.cbz");
    });

    it("keeps a visited-but-not-downloaded row with the ✓ flag off", () => {
        const rows = mergeHistoryRows(
            [VISIT("tailspace:Scale Train", "tailspace", "Scale Train", "Scale Train", 6000)],
            {});
        assert.strictEqual(rows.length, 1);
        assert.strictEqual(rows[0].downloaded, false);
        assert.strictEqual(rows[0].artifact, "");
        assert.strictEqual(rows[0].downloadedAt, null);
    });

    it("sorts visited first (newest visit first), then downloaded by time, then key", () => {
        const rows = mergeHistoryRows(
            [
                VISIT("nhentai:100", "nhentai", "100", "older visit", 3000),
                VISIT("nhentai:200", "nhentai", "200", "newest visit", 9000),
                VISIT("nhentai:300", "nhentai", "300", "middle visit", 5000),
            ],
            {
                "nhentai:400": { filename: "a.zip", when: 8000 },  // never visited, newer download
                "nhentai:500": { filename: "b.zip", when: 1000 },  // never visited, older download
            });
        assert.deepStrictEqual(rows.map((r) => r.key),
            ["nhentai:200", "nhentai:300", "nhentai:100", "nhentai:400", "nhentai:500"]);
    });

    it("breaks ties by key so the order is deterministic", () => {
        const rows = mergeHistoryRows(
            [
                VISIT("nhentai:2", "nhentai", "2", "B", 7000),
                VISIT("nhentai:1", "nhentai", "1", "A", 7000),
            ], {});
        assert.deepStrictEqual(rows.map((r) => r.key), ["nhentai:1", "nhentai:2"]);
    });

    it("tolerates junk in either store", () => {
        const rows = mergeHistoryRows(
            [null, { key: "", site: "", id: "" }, VISIT("nhentai:7", "nhentai", "7", "", 1)],
            { "nhentai:8": null, "nhentai:9": "nonsense", "junk-without-record": 42, "nhentai:7": { filename: "x.zip" } });
        assert.strictEqual(rows.length, 1, "only the one usable row survives the junk");
        const byKey = new Map(rows.map((r) => [r.key, r]));
        assert.strictEqual(byKey.get("nhentai:7").downloaded, true);
        assert.strictEqual(byKey.get("nhentai:7").artifact, "x.zip");
        assert.strictEqual(byKey.has("nhentai:9"), false, "a junk history value is skipped");
        assert.strictEqual(byKey.has("junk-without-record"), false, "a non-object record is skipped");
    });

    it("accepts empty stores", () => {
        assert.deepStrictEqual(mergeHistoryRows([], {}), []);
    });
});
