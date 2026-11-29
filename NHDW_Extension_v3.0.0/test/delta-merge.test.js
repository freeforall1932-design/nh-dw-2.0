// Index delta updates (INDEXER_PLAN.md §9 phase 6): the delta GENERATOR
// (tools/indexer/delta.js) and the importer-side MERGE
// (src/library/deltaMerge.ts). Contracts:
//  * Generator: emits only NEW-or-CHANGED rows; delta dictionary carries
//    only the tags those rows use, ids LOCAL to the file; _meta.delta: true.
//  * Merge: insert-or-replace by id; base rows keep their place; dictionary
//    unions by (ns, n) with delta ids REMAPPED (a delta's ids are never
//    trusted); counts recomputed; unused tags dropped; site must match.
//  * Round-trip: parse(serialize(merge(base, delta))) is consistent, and
//    parseIndexText's own _meta.count/tagCount validation still passes.

const assert = require("assert");
const {
    parseIndexText,
    serializeIndex,
    IndexFormatError,
} = require("../build/test/library/indexFormat.js");
const { mergeParsedIndexes } = require("../build/test/library/deltaMerge.js");
const { buildDelta, rowChanged } = require("../../tools/indexer/delta.js");

const TAG = (id, ns, n, c) => ({ _t: 1, id, ns, n, c });
const ROW = (id, mediaId, title, pages, uploaded, tagIds, thumbExt) =>
    thumbExt === undefined ? [id, mediaId, title, pages, uploaded, tagIds] : [id, mediaId, title, pages, uploaded, tagIds, thumbExt];

function baseText() {
    return [
        JSON.stringify({ _meta: { schema: 1, site: "nhentai", exported: "2026-01-01", count: 2, tagCount: 2 } }),
        JSON.stringify(TAG(1, "tag", "full color", 2)),
        JSON.stringify(TAG(2, "artist", "watanuki ron", 1)),
        JSON.stringify(ROW("366220", "588005", "[Watanuki Ron] Amaiyaka na Seishun", 220, 1672531200, [1, 2], "jpg")),
        JSON.stringify(ROW("366221", "588006", "[Watanuki Ron] Fuuzokujou no Ano Ko", 20, 1672617600, [1])),
    ].join("\n") + "\n";
}

describe("delta generator (tools/indexer/delta.js)", () => {
    it("emits only new or changed rows", () => {
        const nextText = [
            JSON.stringify({ _meta: { schema: 1, site: "nhentai", exported: "2026-06-01", count: 3, tagCount: 3 } }),
            JSON.stringify(TAG(1, "tag", "full color", 3)),
            JSON.stringify(TAG(2, "artist", "watanuki ron", 2)),
            JSON.stringify(TAG(3, "group", "new circle", 1)),
            JSON.stringify(ROW("366220", "588005", "[Watanuki Ron] Amaiyaka na Seishun", 220, 1672531200, [1, 2], "jpg")), // unchanged
            JSON.stringify(ROW("366221", "588006", "[Watanuki Ron] Fuuzokujou no Ano Ko", 22, 1672617600, [1])),            // pages changed
            JSON.stringify(ROW("370000", "599999", "[New Circle] Fresh Title", 8, 1740000000, [1, 3])),                     // new
        ].join("\n") + "\n";
        const delta = parseIndexText(buildDelta(parseIndexText(baseText()), parseIndexText(nextText)));
        assert.strictEqual(delta.meta.delta, true);
        assert.strictEqual(delta.rows.length, 2);
        assert.deepStrictEqual(delta.rows.map((r) => r[0]), ["366221", "370000"]);
        // The dictionary carries only the tags the two rows use, locally id'ed.
        assert.strictEqual(delta.tags.size, 2);
        for (const tag of delta.tags.values()) assert.strictEqual(tag.id <= 2, true, "local ids are 1..k");
    });

    it("rowChanged compares title/pages/uploaded/tags/thumb", () => {
        const a = ROW("1", "m", "T", 10, 100, [1], "jpg");
        assert.strictEqual(rowChanged(a, ROW("1", "m", "T", 10, 100, [1], "jpg")), false);
        assert.strictEqual(rowChanged(a, ROW("1", "m", "T", 11, 100, [1], "jpg")), true);
        assert.strictEqual(rowChanged(a, ROW("1", "m", "T", 10, 100, [1], "png")), true);
        assert.strictEqual(rowChanged(a, ROW("1", "m", "Different", 10, 100, [1], "jpg")), true);
    });

    it("refuses to diff two different sites", () => {
        const other = { meta: { site: "imhentai" }, tags: new Map(), rows: [] };
        assert.throws(() => buildDelta({ meta: { site: "nhentai" }, tags: new Map(), rows: [] }, other), /SAME site/);
    });
});

describe("delta merge (importer side)", () => {
    function deltaText() {
        // Delta-local dictionary: "full color" got id 7 here (ids NEVER match
        // the base's), "new circle" is brand-new. Rows: replace 366220 (new
        // media id), keep 366221 untouched (not mentioned), add 370001.
        return [
            JSON.stringify({ _meta: { schema: 1, site: "nhentai", exported: "2026-06-01", count: 2, tagCount: 2, delta: true } }),
            JSON.stringify(TAG(7, "tag", "full color", 2)),
            JSON.stringify(TAG(8, "group", "new circle", 1)),
            JSON.stringify(ROW("366220", "599111", "[Watanuki Ron] Amaiyaka na Seishun (re-upload)", 221, 1680000000, [7], "png")),
            JSON.stringify(ROW("370001", "599222", "[New Circle] Second Fresh Title", 12, 1740000001, [7, 8])),
        ].join("\n") + "\n";
    }

    it("merges insert-or-replace by id and remaps delta tag ids", () => {
        const merged = mergeParsedIndexes(parseIndexText(baseText()), parseIndexText(deltaText()));
        assert.strictEqual(merged.meta.site, "nhentai");
        assert.strictEqual(merged.rows.length, 3, "2 base rows + 1 new");
        const byId = new Map(merged.rows.map((row) => [row[0], row]));
        // Replaced row keeps its BASE position (first) and takes the delta content.
        assert.strictEqual(merged.rows[0][0], "366220");
        assert.strictEqual(byId.get("366220")[2], "[Watanuki Ron] Amaiyaka na Seishun (re-upload)");
        assert.strictEqual(byId.get("366220")[1], "599111");
        assert.strictEqual(byId.get("366220")[6], "png");
        // Untouched row keeps base content and tag ids.
        assert.strictEqual(byId.get("366221")[2], "[Watanuki Ron] Fuuzokujou no Ano Ko");
        assert.deepStrictEqual(byId.get("366221")[5], [1]);
        // Replaced row's tags remapped onto base ids ("full color" stays id 1).
        assert.deepStrictEqual(byId.get("366220")[5], [1]);
        // New row's tags: full color remapped to 1, new circle appended.
        assert.deepStrictEqual(byId.get("370001")[5], [1, 3]);
        assert.ok(merged.tags.get(3), "delta-only tag appended with a fresh id");
        assert.strictEqual(merged.tags.get(3).n, "new circle");
    });

    it("recounts tag usage and drops tags nobody uses anymore", () => {
        const delta = parseIndexText([
            JSON.stringify({ _meta: { schema: 1, site: "nhentai", exported: "2026-06-02", count: 2, tagCount: 1, delta: true } }),
            JSON.stringify(TAG(5, "tag", "full color", 1)),
            // BOTH base rows replaced: 366220 keeps only "full color",
            // 366221 keeps none — so "watanuki ron" loses its last carrier.
            JSON.stringify(ROW("366220", "588005", "[Watanuki Ron] Amaiyaka na Seishun", 220, 1672531200, [5], "jpg")),
            JSON.stringify(ROW("366221", "588006", "[Watanuki Ron] Fuuzokujou no Ano Ko", 20, 1672617600, [])),
        ].join("\n") + "\n");
        const merged = mergeParsedIndexes(parseIndexText(baseText()), delta);
        const byId = new Map(merged.rows.map((row) => [row[0], row]));
        assert.deepStrictEqual(byId.get("366221")[5], [], "delta explicitly empties the row's tags");
        assert.strictEqual(Array.from(merged.tags.values()).find((tag) => tag.n === "watanuki ron"), undefined,
            "an unused tag is dropped so the sidebar never offers an empty filter");
        assert.strictEqual(Array.from(merged.tags.values()).find((tag) => tag.n === "full color").c, 1);
    });

    it("refuses a delta for a different site", () => {
        const foreign = parseIndexText(JSON.stringify({ _meta: { schema: 1, site: "imhentai", exported: "2026-06-02", count: 0, tagCount: 0, delta: true } }) + "\n");
        assert.throws(() => mergeParsedIndexes(parseIndexText(baseText()), foreign), /stored index is nhentai/);
    });

    it("round-trips through serializeIndex and passes parseIndexText's own validation", () => {
        const merged = mergeParsedIndexes(parseIndexText(baseText()), parseIndexText(deltaText()));
        const text = serializeIndex(merged);
        assert.strictEqual(text.includes('"delta":true'), false, "the merged file is a full file, not a delta");
        const reparsed = parseIndexText(text);
        assert.strictEqual(reparsed.meta.count, merged.rows.length);
        assert.strictEqual(reparsed.meta.tagCount, merged.tags.size);
        assert.deepStrictEqual(reparsed.rows, merged.rows);
    });

    it("tolerates empty deltas", () => {
        const empty = parseIndexText(JSON.stringify({ _meta: { schema: 1, site: "nhentai", exported: "2026-06-03", count: 0, tagCount: 0, delta: true } }) + "\n");
        const merged = mergeParsedIndexes(parseIndexText(baseText()), empty);
        assert.strictEqual(merged.rows.length, 2);
    });
});
