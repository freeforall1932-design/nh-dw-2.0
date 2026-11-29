// Hitomi second-source mapping (INDEXER_PLAN.md §9 phase 6, "second sources:
// hitomi galleries/<id>.js metadata is the easiest next"). The extension
// ALREADY parses galleries/<id>.js (src/parsing/hitomiHtml.ts); this tool
// produces the SAME data as a §2 index file, metadata only. Contracts:
//  * galleryinfo tags are "name:namespace"; artist/group/character/parody/
//    language/tag map directly, hitomi's female/male fold into the tag
//    namespace WITH the prefix kept, category/series are dropped.
//  * media_id carries the gallery id (hitomi has no media_id; the §2 slot
//    must be a non-empty string). No thumb URL is guessed — covers render
//    the placeholder card until a verified formula lands.
//  * A 404 or junk payload is SKIPPED WITH A COUNT, never fatal, never
//    guessed into a row.
//  * The output parses with the extension's real parseIndexText unchanged.

const assert = require("assert");
const {
    parseHitomiTag,
    hitomiDateToUnix,
    galleryInfoToCard,
    parseGalleryJs,
    buildHitomiIndex,
} = require("../../tools/indexer/hitomi-crawl.js");
const { parseIndexText } = require("../build/test/library/indexFormat.js");

function dictionaryOf(cards, dictionary) {
    return dictionary;
}

describe("parseHitomiTag: name:namespace mapping", () => {
    it("maps the §2 namespaces directly", () => {
        assert.deepStrictEqual(parseHitomiTag("watanuki ron:artist"), { type: "artist", name: "watanuki ron" });
        assert.deepStrictEqual(parseHitomiTag("some circle:group"), { type: "group", name: "some circle" });
        assert.deepStrictEqual(parseHitomiTag("original:parody"), { type: "parody", name: "original" });
        assert.deepStrictEqual(parseHitomiTag("english:language"), { type: "language", name: "english" });
        assert.deepStrictEqual(parseHitomiTag("full color:tag"), { type: "tag", name: "full color" });
    });

    it("folds female/male into the tag namespace with the prefix kept", () => {
        assert.deepStrictEqual(parseHitomiTag("big breasts:female"), { type: "tag", name: "female:big breasts" });
        assert.deepStrictEqual(parseHitomiTag("anal:male"), { type: "tag", name: "male:anal" });
    });

    it("drops category/series (no §2 namespace, like the nhentai mapper)", () => {
        assert.strictEqual(parseHitomiTag("doujinshi:category"), null);
        assert.strictEqual(parseHitomiTag("some series:series"), null);
    });

    it("treats an unknown suffix as a plain tag and keeps the whole name", () => {
        assert.deepStrictEqual(parseHitomiTag("no suffix here"), { type: "tag", name: "no suffix here" });
    });

    it("refuses junk", () => {
        assert.strictEqual(parseHitomiTag(""), null);
        assert.strictEqual(parseHitomiTag(null), null);
        assert.strictEqual(parseHitomiTag(42), null);
    });
});

describe("hitomiDateToUnix", () => {
    it("parses hitomi's '2020-01-01 00:00:00-06' shape (offset honored, not dropped)", () => {
        const unix = hitomiDateToUnix("2020-01-01 00:00:00-06");
        assert.strictEqual(Number.isFinite(unix), true);
        assert.strictEqual(unix, 1577858400, "local midnight -06:00 = 06:00 UTC");
    });

    it("falls back to the date part, then null", () => {
        assert.strictEqual(Number.isFinite(hitomiDateToUnix("2023-05-14")), true);
        assert.strictEqual(hitomiDateToUnix(""), null);
        assert.strictEqual(hitomiDateToUnix("not a date"), null);
        assert.strictEqual(hitomiDateToUnix(42), null);
    });
});

describe("galleryInfoToCard + buildHitomiIndex", () => {
    const GALLERY_JS = (info) => "var galleryinfo = " + JSON.stringify(info) + ";";

    const info = {
        id: 1088500,
        title: "Title With Bits",
        japanese_title: "日本語",
        language: "english",
        date: "2023-05-14 12:00:00-06",
        files: [{ width: 1280, height: 1810, imagehash: "abc", hash: "def", hasThumb: true },
                { width: 1280, height: 1810, imagehash: "ghi", hash: "jkl", hasThumb: true }],
        tags: ["watanuki ron:artist", "big breasts:female", "original:parody", "english:language", "full color:tag"],
    };

    it("maps one gallery into a schema-1 index the extension parses unchanged", () => {
        const text = buildHitomiIndex(["1088500"], () => parseGalleryJs(GALLERY_JS(info)), "hitomi");
        const parsed = parseIndexText(text);
        assert.strictEqual(parsed.meta.site, "hitomi");
        assert.strictEqual(parsed.meta.count, 1);
        assert.strictEqual(parsed.rows.length, 1);
        const row = parsed.rows[0];
        assert.strictEqual(row[0], "1088500");
        assert.strictEqual(row[1], "1088500", "media_id carries the gallery id (the §2 slot must be non-empty)");
        assert.strictEqual(row[2], "Title With Bits");
        assert.strictEqual(row[3], 2, "pages = files.length");
        assert.strictEqual(Number.isFinite(row[4]) && row[4] > 0, true, "uploaded parsed from hitomi's date");
        const tags = Array.from(parsed.tags.values());
        assert.strictEqual(tags.length, 5, "artist + female-folded tag + parody + language + tag, deduped");
        const names = tags.map((tag) => tag.n);
        assert.ok(names.indexOf("female:big breasts") !== -1, "the hitomi female prefix survives");
        assert.ok(tags.every((tag) => ["artist", "tag", "parody", "language"].indexOf(tag.ns) !== -1));
        assert.ok(row[5].every((id) => parsed.tags.has(id)), "every tag id resolves in the dictionary");
    });

    it("skips 404s and junk payloads with counts, never fatally", () => {
        const stats = { skippedCards: 0, mappedCards: 0, notFound: 0, duplicateCards: 0, droppedTagIds: new Set(), seenIds: new Set() };
        const text = buildHitomiIndex(["1", "2", "3"], (id) => {
            if (id === "1") throw new Error("404");
            if (id === "2") return null; // junk payload
            return info;
        }, "hitomi", stats);
        const parsed = parseIndexText(text);
        assert.strictEqual(parsed.rows.length, 1);
        assert.strictEqual(stats.notFound, 1);
        assert.strictEqual(stats.skippedCards, 1);
    });

    it("dedupes repeated ids and reuses dictionary ids across galleries", () => {
        const stats = { skippedCards: 0, mappedCards: 0, notFound: 0, duplicateCards: 0, droppedTagIds: new Set(), seenIds: new Set() };
        const text = buildHitomiIndex(["1", "1"], () => info, "hitomi", stats);
        const parsed = parseIndexText(text);
        assert.strictEqual(parsed.rows.length, 1);
        assert.strictEqual(stats.duplicateCards, 1);
        const second = JSON.parse(JSON.stringify(info));
        second.id = 2;
        second.title = "Second";
        const text2 = buildHitomiIndex(["1", "2"], () => null, "hitomi"); // nothing
        void text2;
        const stats2 = { skippedCards: 0, mappedCards: 0, notFound: 0, duplicateCards: 0, droppedTagIds: new Set(), seenIds: new Set() };
        const text3 = buildHitomiIndex(["1", "2"], (id) => (id === "1" ? info : second), "hitomi", stats2);
        const parsed3 = parseIndexText(text3);
        assert.strictEqual(parsed3.rows.length, 2);
        // "watanuki ron:artist" appears in both rows and shares ONE dictionary id.
        const firstTags = parsed3.rows[0][5], secondTags = parsed3.rows[1][5];
        const shared = firstTags.filter((id) => secondTags.indexOf(id) !== -1);
        assert.ok(shared.length >= 1, "common tags share one dictionary id");
        assert.strictEqual(new Set(firstTags).size, firstTags.length, "no duplicate tag ids in a row");
    });

    it("parseGalleryJs reads the exact var-assignment shape", () => {
        assert.deepStrictEqual(parseGalleryJs(GALLERY_JS(info)).id, 1088500);
        assert.strictEqual(parseGalleryJs("var other = {}"), null);
        assert.strictEqual(parseGalleryJs(""), null);
        assert.strictEqual(parseGalleryJs(null), null);
    });

    it("a gallery with no files is skipped, not mapped", () => {
        const stats = { skippedCards: 0, mappedCards: 0, notFound: 0, duplicateCards: 0, droppedTagIds: new Set(), seenIds: new Set() };
        const text = buildHitomiIndex(["9"], () => ({ id: 9, title: "No files", files: [] }), "hitomi", stats);
        const parsed = parseIndexText(text);
        assert.strictEqual(parsed.meta.count, 0);
        assert.strictEqual(stats.skippedCards, 1);
    });
});
