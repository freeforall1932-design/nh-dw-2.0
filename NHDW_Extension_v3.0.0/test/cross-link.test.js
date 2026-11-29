// Cross-source title links (INDEXER_PLAN.md §9 phase 6): rows of one
// imported source matched by TITLE to rows of the other imported sources —
// the OFFLINE alternative to the network mirror search. Contracts:
//  * Titles normalize hard (bracketed decoration dropped, diacritics folded,
//    punctuation → space, lowercase); nhentai's "[Group] Title (Author)
//    [English]" matches hitomi's plain "Title".
//  * Only EXACT normalized equality links; junk (<3 chars) never links.
//  * Own-site entries never come back; the result is capped.

const assert = require("assert");
const { normalizeTitle, buildCrossLinks, crossLinksFor } = require("../build/test/library/crossLink.js");

const row = (site, id, title) => ({ site, isSample: false, rows: [[String(id), String(id), title, 20, 1000, []]] });

describe("normalizeTitle", () => {
    it("strips bracketed decoration and folds case/diacritics/punctuation", () => {
        assert.strictEqual(normalizeTitle("[Group] Saki to Natsuki (Author-san) [English]"), "saki to natsuki");
        assert.strictEqual(normalizeTitle("Saké to Natsuki!"), "sake to natsuki");
        assert.strictEqual(normalizeTitle("  Hello-Hello?  "), "hello hello");
        assert.strictEqual(normalizeTitle("Saki to Natsuki"), "saki to natsuki");
    });

    it("returns null for junk", () => {
        assert.strictEqual(normalizeTitle(""), null);
        assert.strictEqual(normalizeTitle("[x] (y)"), null);
        assert.strictEqual(normalizeTitle("ab"), null);
        assert.strictEqual(normalizeTitle(null), null);
        assert.strictEqual(normalizeTitle(42), null);
    });
});

describe("buildCrossLinks + crossLinksFor", () => {
    const sources = [
        row("nhentai", "366220", "[Some Circle] Saki to Natsuki (Artist-san) [English]"),
        row("imhentai", "900001", "Saki to Natsuki"),
        row("hentaiera", "424242", "SAKÍ TO NATSUKI!"),
        row("hitomi", "1088500", "Saki to Natsuki"),
        row("nhentai", "777", "An Unrelated Title"),
        { site: "sample", isSample: true, rows: [[9, 9, "Saki to Natsuki", 5, 0, []]] },
    ];

    function map() {
        return buildCrossLinks(sources);
    }

    it("links the same work across every imported source", () => {
        const links = crossLinksFor(map(), "nhentai", "[Some Circle] Saki to Natsuki (Artist-san) [English]");
        assert.deepStrictEqual(links.map((l) => l.site + ":" + l.id).sort(),
            ["hentaiera:424242", "hitomi:1088500", "imhentai:900001"]);
        for (const link of links) assert.ok(link.site !== "nhentai", "own site never appears");
    });

    it("caps the pointer list and never reads the sample source", () => {
        const links = crossLinksFor(map(), "imhentai", "Saki to Natsuki", 2);
        assert.strictEqual(links.length, 2, "capped");
        assert.ok(links.every((l) => l.site !== "sample"), "sample rows never link");
    });

    it("returns nothing for unknown or junk titles", () => {
        assert.deepStrictEqual(crossLinksFor(map(), "nhentai", "An Unrelated Title"), []);
        assert.deepStrictEqual(crossLinksFor(map(), "nhentai", "ab"), []);
        assert.deepStrictEqual(crossLinksFor(map(), "nhentai", null), []);
    });

    it("a title found only on its own site produces no self-link", () => {
        assert.deepStrictEqual(crossLinksFor(map(), "nhentai", "An Unrelated Title"), []);
    });

    it("deduplicates identical entries", () => {
        const twice = [row("imhentai", "1", "Saki to Natsuki"), row("imhentai", "1", "Saki to Natsuki"), row("nhentai", "366220", "[Some Circle] Saki to Natsuki (A) [English]")];
        const links = crossLinksFor(buildCrossLinks(twice), "nhentai", "Saki to Natsuki");
        assert.strictEqual(links.length, 1);
    });

    it("tolerates junk sources without throwing", () => {
        const links = buildCrossLinks([null, { site: "x", rows: null }, row("nhentai", "1", "Valid Title")]);
        assert.ok(links.get("valid title").length === 1);
    });
});
