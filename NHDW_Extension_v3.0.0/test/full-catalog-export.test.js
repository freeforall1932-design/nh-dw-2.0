// Full-metadata companion catalog export tests (<root>/library/<site>.full.jsonl).
//
// Cross-repo contract with freeforall1932-design/koboldcpp (library-app/librarian.py):
//   line 1: {"_meta":{"schema":1,"kind":"full","site":"<site>","count":N}}
//   lines 2..N+1: {
//     key: "<site>:<id>", id, media_id, title,
//     authors: [...], genres: [...], tags: [...],
//     description: "...", status: "ongoing|completed|unknown",
//     pages, uploaded, thumb_ext, source_url, thumb_path?
//   }

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { parseIndexText } = require("../build/test/library/indexFormat.js");
const {
    FULL_CATALOG_SCHEMA,
    FULL_CATALOG_KIND,
    VECS_CATALOG_KIND,
    fullCatalogFileNameForSite,
    vecsCatalogFileNameForSite,
    isFullCatalogFileName,
    isVecsCatalogFileName,
    isLibrarianCompanionFileName,
    isCatalogIndexFileName,
    sourceUrlForGallery,
    classifyCatalogTags,
    buildFullCatalogEntriesAsync,
    serializeFullCatalog,
    parseFullCatalogText,
} = require("../build/test/library/fullCatalogExport.js");
const {
    isCatalogIndexFileName: cliIsCatalogIndexFileName,
    exportIndexFileToFull,
    exportLibraryDirFullCatalogs,
    writeStageThenPromote,
} = require("../../tools/indexer/export-full.js");

function sha256HexNode(text) {
    return crypto.createHash("sha256").update(String(text), "utf8").digest("hex");
}

function sampleNhentaiJsonl() {
    return [
        JSON.stringify({
            _meta: { schema: 1, site: "nhentai", exported: "2026-12-03", count: 2, tagCount: 8 }
        }),
        JSON.stringify({ _t: 1, id: 1, ns: "artist", n: "asanagi", c: 1 }),
        JSON.stringify({ _t: 1, id: 2, ns: "group", n: "fatalpulse", c: 1 }),
        JSON.stringify({ _t: 1, id: 3, ns: "artist", n: "Asanagi", c: 1 }), // case-duplicate author
        JSON.stringify({ _t: 1, id: 4, ns: "tag", n: "vanilla", c: 2 }),
        JSON.stringify({ _t: 1, id: 5, ns: "tag", n: "sundress", c: 1 }),
        JSON.stringify({ _t: 1, id: 6, ns: "tag", n: "full color", c: 1 }),
        JSON.stringify({ _t: 1, id: 7, ns: "tag", n: "ongoing", c: 1 }),
        JSON.stringify({ _t: 1, id: 8, ns: "language", n: "english", c: 2 }),
        JSON.stringify(["366220", "987654", "Sunny Sundress Story", 24, 1700000000, [1, 2, 3, 4, 5, 8], "webp"]),
        JSON.stringify(["366221", "987655", "Ongoing Color Anthology", 42, 1700005000, [4, 6, 7, 8]]),
    ].join("\n") + "\n";
}

describe("Full-metadata librarian catalog export (<site>.full.jsonl)", () => {
    it("names <site>.full.jsonl & <site>.vecs.jsonl cleanly and filters library/ filenames accurately", () => {
        assert.strictEqual(FULL_CATALOG_SCHEMA, 1);
        assert.strictEqual(FULL_CATALOG_KIND, "full");
        assert.strictEqual(VECS_CATALOG_KIND, "vecs");
        assert.strictEqual(fullCatalogFileNameForSite("nhentai"), "nhentai.full.jsonl");
        assert.strictEqual(vecsCatalogFileNameForSite("nhentai"), "nhentai.vecs.jsonl");

        assert.strictEqual(isFullCatalogFileName("nhentai.full.jsonl"), true);
        assert.strictEqual(isFullCatalogFileName("nhentai.vecs.jsonl"), false);
        assert.strictEqual(isFullCatalogFileName("nhentai.jsonl"), false);
        assert.strictEqual(isFullCatalogFileName("nhentai.full.jsonl.tmp"), false);

        assert.strictEqual(isVecsCatalogFileName("nhentai.vecs.jsonl"), true);
        assert.strictEqual(isVecsCatalogFileName("nhentai.full.jsonl"), false);
        assert.strictEqual(isVecsCatalogFileName("nhentai.jsonl"), false);
        assert.strictEqual(isVecsCatalogFileName("nhentai.vecs.jsonl.tmp"), false);

        assert.strictEqual(isLibrarianCompanionFileName("nhentai.full.jsonl"), true);
        assert.strictEqual(isLibrarianCompanionFileName("nhentai.vecs.jsonl"), true);
        assert.strictEqual(isLibrarianCompanionFileName("nhentai.jsonl"), false);

        // Canonical 4-class check across both browser and CLI helpers:
        for (const fn of [isCatalogIndexFileName, cliIsCatalogIndexFileName]) {
            assert.strictEqual(fn("nhentai.jsonl"), true, "<site>.jsonl must be parsed");
            assert.strictEqual(fn("nhentai.full.jsonl"), false, "<site>.full.jsonl must be skipped");
            assert.strictEqual(fn("nhentai.vecs.jsonl"), false, "<site>.vecs.jsonl must be skipped");
            assert.strictEqual(fn("nhentai.jsonl.tmp"), false, "*.tmp must be skipped");
            assert.strictEqual(fn("nhentai.full.jsonl.tmp"), false, "*.full.jsonl.tmp must be skipped");
            assert.strictEqual(fn("nhentai.vecs.jsonl.tmp"), false, "*.vecs.jsonl.tmp must be skipped");
            assert.strictEqual(fn("visual-tags"), false, "subdirectory names must be skipped");
        }

        // Also guard parseIndexText directly against 0-row companion headers:
        assert.throws(
            () => parseIndexText(JSON.stringify({ _meta: { schema: 1, kind: "full", site: "nhentai", count: 0 } }) + "\n"),
            /companion "full" file is for librarian\.py/
        );
        assert.throws(
            () => parseIndexText(JSON.stringify({ _meta: { schema: 1, kind: "vecs", site: "nhentai", dim: 384 } }) + "\n"),
            /companion "vecs" file is for librarian\.py/
        );
    });

    it("dedupes artist/group into authors, separates genre-classified tags, and infers status", () => {
        const parsed = parseIndexText(sampleNhentaiJsonl());
        const first = classifyCatalogTags([1, 2, 3, 4, 5, 8], parsed.tags, ["doujinshi"]);
        assert.deepStrictEqual(first.authors, ["asanagi", "fatalpulse"]);
        assert.deepStrictEqual(first.genres, ["doujinshi", "vanilla"]);
        assert.deepStrictEqual(first.tags, ["vanilla", "sundress", "english"]);
        assert.strictEqual(first.status, "unknown");

        const second = classifyCatalogTags([4, 6, 7, 8], parsed.tags);
        assert.deepStrictEqual(second.genres, ["vanilla", "full color"]);
        assert.strictEqual(second.status, "ongoing");
    });

    it("builds and round-trips <site>.full.jsonl with exact VLM thumb_path sha256 and visual-tags key parity", async () => {
        const parsed = parseIndexText(sampleNhentaiJsonl());
        const entries = await buildFullCatalogEntriesAsync(parsed, {
            sha256Hex: sha256HexNode,
            enrichments: {
                "nhentai:366220": {
                    categories: ["doujinshi"],
                    description: "Opening chapter in summer.",
                    status: "completed",
                }
            }
        });
        assert.strictEqual(entries.length, 2);

        const expectedThumbUrl0 = "https://t.nhentai.net/galleries/987654/thumb.webp";
        assert.strictEqual(entries[0].key, "nhentai:366220");
        assert.strictEqual(entries[0].id, "366220");
        assert.strictEqual(entries[0].media_id, "987654");
        assert.deepStrictEqual(entries[0].authors, ["asanagi", "fatalpulse"]);
        assert.deepStrictEqual(entries[0].genres, ["doujinshi", "vanilla"]);
        assert.strictEqual(entries[0].description, "Opening chapter in summer.");
        assert.strictEqual(entries[0].status, "completed");
        assert.strictEqual(entries[0].pages, 24);
        assert.strictEqual(entries[0].uploaded, 1700000000);
        assert.strictEqual(entries[0].thumb_ext, "webp");
        assert.strictEqual(entries[0].source_url, "https://nhentai.net/g/366220/");
        assert.strictEqual(entries[0].thumb_path, "thumbs/" + sha256HexNode(expectedThumbUrl0));

        // 6-element row defaults thumb_ext to "jpg" on nhentai so thumbs/<sha256> matches librarian.py cover_thumb_url()
        const expectedThumbUrl1 = "https://t.nhentai.net/galleries/987655/thumb.jpg";
        assert.strictEqual(entries[1].key, "nhentai:366221");
        assert.strictEqual(entries[1].thumb_ext, "jpg");
        assert.strictEqual(entries[1].status, "ongoing");
        assert.strictEqual(entries[1].description, "");
        assert.strictEqual(entries[1].thumb_path, "thumbs/" + sha256HexNode(expectedThumbUrl1));

        const text = serializeFullCatalog("nhentai", entries);
        const lines = text.trim().split("\n");
        assert.strictEqual(lines.length, 3);
        assert.deepStrictEqual(JSON.parse(lines[0]), {
            _meta: { schema: 1, kind: "full", site: "nhentai", count: 2 }
        });

        const roundTripped = parseFullCatalogText(text);
        assert.strictEqual(roundTripped.meta.kind, "full");
        assert.strictEqual(roundTripped.meta.count, 2);
        assert.strictEqual(roundTripped.entries[0].key, "nhentai:366220");
    });

    it("resolves source_url across built-in and bridged sites and computes non-nhentai thumb_path from cover URLs", async () => {
        assert.strictEqual(sourceUrlForGallery("hitomi", "1088500"), "https://hitomi.la/galleries/1088500.html");
        assert.strictEqual(sourceUrlForGallery("tailspace", "Scale%20Train"), "https://tailspace.com/c/Scale%20Train");
        assert.strictEqual(sourceUrlForGallery("hentaifox", "99887"), "https://hentaifox.com/gallery/99887/");
        assert.strictEqual(sourceUrlForGallery("imhentai", "887766"), "https://imhentai.xxx/gallery/887766/");

        const tailspaceIndex = parseIndexText([
            JSON.stringify({ _meta: { schema: 1, site: "tailspace", exported: "2026-12-03", count: 1, tagCount: 1 } }),
            JSON.stringify({ _t: 1, id: 1, ns: "artist", n: "Conductor", c: 1 }),
            JSON.stringify(["Scale%20Train", "101", "Scale Train", 18, 1700010000, [1], "webp"]),
        ].join("\n") + "\n");

        const coverUrl = "https://pics.tailspace.com/comics/101/thumbnail-2x.webp";
        const entries = await buildFullCatalogEntriesAsync(tailspaceIndex, {
            sha256Hex: sha256HexNode,
            enrichments: {
                "tailspace:Scale%20Train": {
                    coverUrl,
                    thumbPath: "../escape-attempt.jpg", // unsafe relative path must be rejected in favor of safe sha256 coverUrl
                }
            }
        });
        assert.strictEqual(entries[0].key, "tailspace:Scale%20Train");
        assert.strictEqual(entries[0].source_url, "https://tailspace.com/c/Scale%20Train");
        assert.strictEqual(entries[0].thumb_path, "thumbs/" + sha256HexNode(coverUrl));
    });
});

describe("Node CLI tools/indexer/export-full.js (stage-then-promote & --library-dir)", () => {
    it("rejects path-like source slugs in direct and directory exports before writing outside the library", () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nhdw-full-export-"));
        try {
            const libDir = path.join(tmpRoot, "library");
            fs.mkdirSync(libDir);
            const compactPath = path.join(libDir, "input.jsonl");
            for (const site of ["../escaped", "../../escaped", "nested/site", "nested\\site", ".", "..", "nhentai:other"]) {
                fs.writeFileSync(compactPath, JSON.stringify({ _meta: { schema: 1, site, count: 0 } }) + "\n");
                assert.throws(() => exportIndexFileToFull({ inPath: compactPath }), /invalid.*source slug/i, site);
                assert.throws(() => exportLibraryDirFullCatalogs({ rootDir: tmpRoot }), /invalid.*source slug/i, site);
            }
            assert.deepStrictEqual(fs.readdirSync(tmpRoot), ["library"]);
            assert.deepStrictEqual(fs.readdirSync(libDir), ["input.jsonl"]);
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    it("accepts safe dotted slugs and skips non-primary companion kinds", () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nhdw-full-export-"));
        try {
            const libDir = path.join(tmpRoot, "library");
            fs.mkdirSync(libDir);
            const input = path.join(libDir, "input.jsonl");
            fs.writeFileSync(input, JSON.stringify({ _meta: { schema: 1, site: "custom.site-2", count: 0 } }) + "\n");
            const result = exportIndexFileToFull({ inPath: input });
            assert.strictEqual(result.site, "custom.site-2");
            assert.strictEqual(result.outPath, path.join(libDir, "custom.site-2.full.jsonl"));
            assert.strictEqual(exportLibraryDirFullCatalogs({ rootDir: tmpRoot, siteFilter: "custom.site-2" }).exported.length, 1);
            fs.writeFileSync(input, JSON.stringify({ _meta: { schema: 1, kind: "vecs", site: "custom.site-2" } }) + "\n");
            assert.throws(() => exportIndexFileToFull({ inPath: input }), /not a compact/i);
            assert.strictEqual(exportLibraryDirFullCatalogs({ rootDir: tmpRoot }).exported.length, 0);
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    it("uses distinct exclusive staging names and cleans its own temp when promotion fails", () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nhdw-full-export-"));
        const target = path.join(tmpRoot, "nhentai.full.jsonl");
        const realOpen = fs.openSync;
        const realFsync = fs.fsyncSync;
        const opened = [];
        fs.openSync = function (file, flags, ...rest) {
            if (String(file).endsWith(".tmp")) opened.push({ file: String(file), flags });
            return realOpen.call(this, file, flags, ...rest);
        };
        try {
            writeStageThenPromote(target, "first", true);
            writeStageThenPromote(target, "second", true);
            assert.strictEqual(opened.length, 4);
            assert.strictEqual(new Set(opened.map((entry) => entry.file)).size, 4);
            for (const entry of opened) {
                assert.ok(entry.file.includes("." + process.pid + "."), entry.file);
                assert.strictEqual(entry.flags, "wx");
            }
            assert.deepStrictEqual(fs.readdirSync(tmpRoot).sort(), ["nhentai.full.jsonl", "nhentai.full.jsonl.gz"]);
            fs.fsyncSync = () => { throw new Error("simulated fsync failure"); };
            assert.throws(() => writeStageThenPromote(target, "do not replace"), /simulated fsync failure/);
            assert.strictEqual(fs.readFileSync(target, "utf8"), "second");
            assert.deepStrictEqual(fs.readdirSync(tmpRoot).sort(), ["nhentai.full.jsonl", "nhentai.full.jsonl.gz"]);
            let fsyncs = 0;
            fs.fsyncSync = (fd) => {
                if (++fsyncs === 2) throw new Error("simulated gzip fsync failure");
                return realFsync.call(fs, fd);
            };
            assert.throws(() => writeStageThenPromote(target, "do not replace either", true), /simulated gzip fsync failure/);
            assert.strictEqual(fs.readFileSync(target, "utf8"), "second");
            assert.strictEqual(require("zlib").gunzipSync(fs.readFileSync(target + ".gz")).toString(), "second");
            assert.deepStrictEqual(fs.readdirSync(tmpRoot).sort(), ["nhentai.full.jsonl", "nhentai.full.jsonl.gz"]);
        } finally {
            fs.openSync = realOpen;
            fs.fsyncSync = realFsync;
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    it("writes via *.tmp stage-then-promote, leaves <site>.jsonl untouched, and enriches from cards.jsonl", () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nhdw-full-export-"));
        try {
            const libDir = path.join(tmpRoot, "library");
            fs.mkdirSync(libDir, { recursive: true });
            const compactPath = path.join(libDir, "nhentai.jsonl");
            const originalCompact = sampleNhentaiJsonl();
            fs.writeFileSync(compactPath, originalCompact, "utf8");

            const cardsPath = path.join(tmpRoot, "nhentai-all.cards.jsonl");
            fs.writeFileSync(cardsPath, [
                JSON.stringify({
                    id: 366220,
                    description: "Card-level synopsis for embeddings",
                    tags: [
                        { id: 99, type: "category", name: "manga" },
                        { id: 1, type: "artist", name: "asanagi" },
                    ]
                })
            ].join("\n") + "\n", "utf8");

            const outPath = path.join(libDir, "nhentai.full.jsonl");
            const result = exportIndexFileToFull({
                inPath: compactPath,
                cardsPath,
                outPath,
            });
            assert.strictEqual(result.count, 2);
            assert.strictEqual(fs.existsSync(outPath), true);
            assert.strictEqual(fs.existsSync(outPath + ".tmp"), false, "*.tmp staging file must be promoted/renamed");
            assert.strictEqual(fs.readFileSync(compactPath, "utf8"), originalCompact, "<site>.jsonl must stay untouched");

            const parsed = parseFullCatalogText(fs.readFileSync(outPath, "utf8"));
            assert.strictEqual(parsed.meta.site, "nhentai");
            assert.strictEqual(parsed.meta.kind, "full");
            assert.strictEqual(parsed.entries[0].description, "Card-level synopsis for embeddings");
            assert.ok(parsed.entries[0].genres.includes("manga"), "category tag from cards.jsonl must enrich genres");

            // Also verify --library-dir batch scan skips *.full.jsonl, *.vecs.jsonl, and *.tmp
            fs.writeFileSync(
                path.join(libDir, "nhentai.vecs.jsonl"),
                JSON.stringify({ _meta: { schema: 1, kind: "vecs", dim: 4, blob: "v1" } }) + "\n"
                    + JSON.stringify({ key: "nhentai:366220", vec: [0.5, 0.5, 0.5, 0.5] }) + "\n",
                "utf8"
            );
            fs.writeFileSync(path.join(libDir, "nhentai.vecs.jsonl.tmp"), "partial", "utf8");
            const batch = exportLibraryDirFullCatalogs({ rootDir: tmpRoot });
            assert.strictEqual(batch.exported.length, 1);
            assert.strictEqual(batch.exported[0].site, "nhentai");

            // Verify writeStageThenPromote overwrites cleanly
            writeStageThenPromote(outPath, fs.readFileSync(outPath, "utf8"));
            assert.strictEqual(fs.existsSync(outPath + ".tmp"), false);
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });
});
