// Phase 12 prototype tests (LIBRARIAN_AND_MULTIROOT_PLAN.md §7.3):
// Pure adapter seam between nh-dw-2.0 / Nhdw.Desktop and Hitomi-Downloader
// (https://github.com/freeforall1932-design/Hitomi-Downloader, main @ 15ddfe53):
//   1. Canonical site:id task-key mapping across Hitomi-Downloader extractors
//   2. Completed-only history import (.jsonl & JSON) + local-wins merge
//   3. Loopback-guarded hitomi_server.api job request builder + flag-safe CLI argv

const assert = require("assert");
const {
    mapHitomiTaskKey,
    parseHitomiHistoryExport,
    hitomiTasksToHistory,
    mergeHitomiHistory,
    buildHitomiServerJobRequest,
    buildHitomiCliArgv,
} = require("../build/test/library/hitomiBridge.js");

describe("Hitomi-Downloader task -> canonical site:id mapper", () => {
    it("maps core gallery extractors (nhentai, hitomi, nhentai_com, asmhentai, mrm, luscious, hf, ehen/exhen, tailspace)", () => {
        assert.strictEqual(
            mapHitomiTaskKey({ type: "nhentai", url: "https://nhentai.net/g/366224/" }),
            "nhentai:366224"
        );
        assert.strictEqual(
            mapHitomiTaskKey({ type: "hitomi", url: "https://hitomi.la/galleries/2543210.html" }),
            "hitomi:2543210"
        );
        assert.strictEqual(
            mapHitomiTaskKey({ type: "hitomi", url: "https://hitomi.la/reader/2543210.html#1" }),
            "hitomi:2543210"
        );
        assert.strictEqual(
            mapHitomiTaskKey({ type: "nhentai_com", url: "https://nhentai.com/en/comic/sunny-sundress-story?page=1" }),
            "nhentai_com:sunny-sundress-story"
        );
        assert.strictEqual(
            mapHitomiTaskKey({ type: "asmhentai", url: "https://asmhentai.com/g/412345/" }),
            "asmhentai:412345"
        );
        assert.strictEqual(
            mapHitomiTaskKey({ type: "mrm", url: "https://myreadingmanga.info/author-sample-work-eng/" }),
            "mrm:author-sample-work-eng"
        );
        assert.strictEqual(
            mapHitomiTaskKey({ type: "luscious", url: "https://www.luscious.net/albums/album-title_491234/" }),
            "luscious:491234"
        );
        assert.strictEqual(
            mapHitomiTaskKey({ type: "hf", url: "https://www.hentai-foundry.com/pictures/user/ArtistName/74069/Work" }),
            "hf:74069"
        );
        assert.strictEqual(
            mapHitomiTaskKey({ type: "exhen", url: "https://exhentai.org/g/2901234/356dfa74ce/" }),
            "exhen:2901234"
        );
        assert.strictEqual(
            mapHitomiTaskKey({ url: "https://tailspace.com/c/Scale%20Train" }),
            "tailspace:Scale%20Train"
        );
    });

    it("falls back to URL hostname inference when type is absent and rejects junk or colons", () => {
        assert.strictEqual(
            mapHitomiTaskKey({ url: "https://hentaifox.com/gallery/99887/" }),
            "hentaifox:99887"
        );
        assert.strictEqual(
            mapHitomiTaskKey({ url: "https://imhentai.xxx/gallery/887766/" }),
            "imhentai:887766"
        );
        assert.strictEqual(mapHitomiTaskKey(null), null);
        assert.strictEqual(mapHitomiTaskKey({ type: "nhentai", url: "not-a-gallery" }), null);
        assert.strictEqual(mapHitomiTaskKey({ type: "bad:site", id: "123" }), null);
    });
});

describe("Hitomi-Downloader history export parser & local-wins merge", () => {
    it("imports only completed tasks from JSONL or JSON payloads and ignores incomplete/failed/reading rows", () => {
        const jsonl = [
            JSON.stringify({
                type: "nhentai",
                url: "https://nhentai.net/g/366224/",
                title: "[Artist] Wholesome Story [English]",
                dir: "E:\\Hitomi\\[Artist] Wholesome Story [English].cbz",
                complete: true,
                timestamp: 1700001234
            }),
            JSON.stringify({
                type: "hitomi",
                url: "https://hitomi.la/galleries/112233.html",
                title: "Incomplete Orange Task",
                complete: false,
                status: "incomplete",
                timestamp: 1700002000
            }),
            JSON.stringify({
                type: "mrm",
                url: "https://myreadingmanga.info/sweet-memory/",
                title: "Sweet Memory",
                filenames: ["D:/Archive/Sweet Memory/0001.jpg", "D:/Archive/Sweet Memory/0002.jpg"],
                status: "done",
                timestamp: 1700003000000 // ms epoch also normalized cleanly
            }),
            "{ malformed json line tolerated"
        ].join("\n");

        const parsed = parseHitomiHistoryExport(jsonl);
        assert.strictEqual(parsed.skippedMalformed, 1);
        assert.strictEqual(parsed.records.length, 3);

        const history = hitomiTasksToHistory(parsed.records, 1700009999000);
        assert.deepStrictEqual(Object.keys(history).sort(), ["mrm:sweet-memory", "nhentai:366224"]);
        assert.strictEqual(history["nhentai:366224"].filename, "[Artist] Wholesome Story [English].cbz");
        assert.strictEqual(history["nhentai:366224"].when, 1700001234000);
        assert.strictEqual(history["mrm:sweet-memory"].filename, "Sweet Memory");
        assert.strictEqual(history["mrm:sweet-memory"].when, 1700003000000);
    });

    it("imports pretty-printed JSON envelopes and single objects without treating lines as JSONL", () => {
        const task = {
            type: "nhentai", url: "https://nhentai.net/g/123/", complete: true, title: "Example"
        };
        const envelope = parseHitomiHistoryExport(JSON.stringify({ tasks: [task] }, null, 2));
        assert.deepStrictEqual(envelope, { records: [task], skippedMalformed: 0 });
        const single = parseHitomiHistoryExport(JSON.stringify(task, null, 2));
        assert.deepStrictEqual(single, { records: [task], skippedMalformed: 0 });
        const array = parseHitomiHistoryExport(JSON.stringify([task], null, 2));
        assert.deepStrictEqual(array, { records: [task], skippedMalformed: 0 });
        const jsonl = parseHitomiHistoryExport(JSON.stringify(task) + "\n{ malformed\n" + JSON.stringify(task));
        assert.deepStrictEqual(jsonl, { records: [task, task], skippedMalformed: 1 });
    });

    it("merges Hitomi history non-destructively (local records win, never deletes)", () => {
        const local = {
            "nhentai:366224": { filename: "LocalCopy.cbz", when: 1700000000000 }
        };
        const incoming = {
            "nhentai:366224": { filename: "HitomiCopy.cbz", when: 1700005000000 },
            "hitomi:2543210": { filename: "HitomiOnly.cbz", when: 1700006000000 }
        };
        const outcome = mergeHitomiHistory(local, incoming);
        assert.strictEqual(outcome.addedCount, 1);
        assert.strictEqual(outcome.merged["nhentai:366224"].filename, "LocalCopy.cbz", "local record must win");
        assert.strictEqual(outcome.merged["hitomi:2543210"].filename, "HitomiOnly.cbz");
    });
});

describe("Hitomi-Downloader sidecar dispatch builders (hitomi_server.api & hitomi_cli)", () => {
    it("builds loopback-only hitomi_server.api requests and refuses remote origins", () => {
        const req = buildHitomiServerJobRequest("http://127.0.0.1:29575/", [
            "https://nhentai.net/g/366224/",
            "https://hitomi.la/galleries/2543210.html"
        ], {
            webKey: "secret-local-key",
            outputDir: "E:\\NHDW\\downloads"
        });
        assert.strictEqual(req.url, "http://127.0.0.1:29575/api/tasks");
        assert.strictEqual(req.headers["X-Web-Key"], "secret-local-key");
        const body = JSON.parse(req.body);
        assert.deepStrictEqual(body.urls, [
            "https://nhentai.net/g/366224/",
            "https://hitomi.la/galleries/2543210.html"
        ]);
        assert.strictEqual(body.dir, "E:\\NHDW\\downloads");

        assert.throws(
            () => buildHitomiServerJobRequest("https://evil.example.com:29575", ["https://nhentai.net/g/1/"]),
            /loopback/i,
            "must refuse non-loopback endpoints so webKey/cookies never leave the machine"
        );
    });

    it("builds shell-free ArgumentList arrays for hitomi_cli and rejects flag-injection strings", () => {
        const argv = buildHitomiCliArgv(
            ["https://nhentai.net/g/366224/", "https://myreadingmanga.info/work-slug/"],
            { outputDir: "D:\\Manga Volume", cookiesFile: "D:\\cookies.txt" }
        );
        assert.deepStrictEqual(argv, [
            "--dir", "D:\\Manga Volume",
            "--cookies", "D:\\cookies.txt",
            "--",
            "https://nhentai.net/g/366224/",
            "https://myreadingmanga.info/work-slug/"
        ]);

        assert.throws(
            () => buildHitomiCliArgv(["--malicious-flag"]),
            /valid http/i
        );
    });
});
