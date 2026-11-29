// Shared queue-start plumbing (phase 5): groupIdsBySite and startQueueDownload
// with injected deps — the ONE pipeline the slim panel and the library Queue
// manager both call. Contracts pinned here:
//  * ONE JOB PER SITE (item 48): a job payload carries a single site; the
//    default site's job carries no site field (the house convention).
//  * fromQueue marks rows downloading BEFORE the first byte, with composite
//    ids (a bare id would mark the wrong row once two sites share a number).
//  * "queued" responses count separately from started ones, and the notices
//    keep the "already downloaded skipped" suffix to the very end.

const assert = require("assert");
const { groupIdsBySite, startQueueDownload } = require("../build/test/library/queueStart.js");

function fakeSettings() {
    return {
        format: "zip", outputMode: "separate", masterFolder: true,
        masterFolderName: "NHDW", storedTemplate: "", template: "{title}",
        singleTemplate: "{title}"
    };
}

function makeDeps(responses) {
    const sent = [];
    const notices = [];
    const deps = {
        send: (message) => {
            sent.push(message);
            // The response queue models JOB replies only; the pre-flight mark
            // is acknowledged out-of-band so it never consumes a job's reply.
            if (message.action === "bookmarkMarkDownloading") {
                return Promise.resolve({ result: "success" });
            }
            const reply = responses && responses.length > 0 ? responses.shift() : { result: "started" };
            return Promise.resolve(reply === undefined ? { result: "started" } : reply);
        },
        notice: (text, isError) => notices.push({ text, isError: isError === true }),
        resolveTabId: () => Promise.resolve(42),
        readListSettings: () => Promise.resolve(fakeSettings())
    };
    return { deps, sent, notices };
}

describe("groupIdsBySite: per-site job payloads (item 48)", () => {
    it("splits composite keys onto their own sites, bare ids onto the default site", () => {
        const groups = groupIdsBySite(["nhentai:1", "1", "imhentai:9", "imhentai:10", "tailspace:Scale Train"]);
        assert.strictEqual(groups.length, 3);
        const bySite = new Map(groups.map((g) => [g.site, g.titles]));
        assert.deepStrictEqual(bySite.get("nhentai"), { "1": "1" });
        assert.deepStrictEqual(bySite.get("imhentai"), { "9": "9", "10": "10" });
        assert.deepStrictEqual(bySite.get("tailspace"), { "Scale Train": "Scale Train" });
    });

    it("returns nothing for an empty paste", () => {
        assert.deepStrictEqual(groupIdsBySite([]), []);
    });
});

describe("startQueueDownload: the shared pipeline", () => {
    it("sends one job per site with the list-mode settings and one-file-per-title", async () => {
        const { deps, sent, notices } = makeDeps();
        await startQueueDownload(deps, [{ site: "nhentai", titles: { "1": "1" } }], false);
        assert.strictEqual(sent.length, 1);
        assert.strictEqual(sent[0].action, "downloadAllDoujinshis");
        assert.strictEqual(sent[0].separate, true);
        assert.strictEqual(sent[0].masterFolder, "NHDW");
        assert.strictEqual(sent[0].nameTemplate, "{title}");
        assert.strictEqual(sent[0].formatOverride, "zip");
        assert.strictEqual(sent[0].tabId, 42);
        assert.strictEqual(sent[0].site, undefined, "the default site carries no site field");
        assert.deepStrictEqual(notices[0].text, "Downloading 1 title.");
    });

    it("marks rows downloading with composite ids before the job starts (fromQueue)", async () => {
        const { deps, sent } = makeDeps();
        await startQueueDownload(deps, [
            { site: "nhentai", titles: { "1": "1" } },
            { site: "imhentai", titles: { "9": "9" } },
        ], true);
        assert.deepStrictEqual(sent[0], { action: "bookmarkMarkDownloading", ids: ["nhentai:1", "imhentai:9"] });
        assert.strictEqual(sent[1].site, undefined, "the default site's job names no site");
        assert.strictEqual(sent[1].finalName, "bookmarks");
        assert.strictEqual(sent[2].site, "imhentai", "a foreign site's job names its site");
    });

    it("refuses to send an empty job and says so", async () => {
        const { deps, sent, notices } = makeDeps();
        await startQueueDownload(deps, [], false);
        assert.strictEqual(sent.length, 0);
        assert.strictEqual(notices[0].text, "Nothing to download.");
        assert.strictEqual(notices[0].isError, true);
    });

    it("reports queued-behind-the-running-download for the all-queued case", async () => {
        const { deps, notices } = makeDeps([{ result: "queued" }]);
        await startQueueDownload(deps, [{ site: "nhentai", titles: { "1": "1", "2": "2" } }], true);
        assert.strictEqual(notices[0].text, "2 titles queued behind the download already running.");
    });

    it("names the cross-site case and any unanswered sites", async () => {
        const { deps, notices } = makeDeps([{ result: "queued" }, null]);
        await startQueueDownload(deps, [
            { site: "nhentai", titles: { "1": "1" } },
            { site: "imhentai", titles: { "9": "9" } },
        ], true, 2);
        assert.strictEqual(notices[0].text,
            "Downloading 2 titles across 2 sites, one file each. 1 queued behind the running download. 1 site(s) could not be started. (2 already downloaded skipped)");
        assert.strictEqual(notices[0].isError, true, "a site that could not be started is an error worth seeing");
    });

    it("fails loudly when the worker never answers at all", async () => {
        const { deps, notices } = makeDeps([null, null]);
        await startQueueDownload(deps, [
            { site: "nhentai", titles: { "1": "1" } },
            { site: "imhentai", titles: { "9": "9" } },
        ], true);
        assert.strictEqual(notices[0].text, "The extension worker did not answer. Reopen the panel and try again.");
        assert.strictEqual(notices[0].isError, true);
    });
});
