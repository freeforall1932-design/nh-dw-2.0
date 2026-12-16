const assert = require("assert");
const { File } = require("buffer");
const { normalizeTranslatorUrl, normalizeLibrarianUrl, probeLibrarian } = require("../build/test/library/translatorEndpoint.js");
const { searchLibrarian, fetchLibrarianThumbnail, librarianThumbKey } = require("../build/test/library/librarianEndpoint.js");
const { startLibraryTranslation, startUploadTranslation, getTranslationStatus, downloadTranslationFile, normalizeLibraryKeys, safeUploadFileName, safeOutputName } = require("../build/test/library/translatorJobs.js");

function json(status, value) { return { status, headers: { get: () => "application/json" }, async json() { return value; } }; }
function blob(status, value = "result", type = "text/plain") { return { status, headers: { get: () => type }, async blob() { return new Blob([value], { type }); }, async json() { return { error: "not found" }; } }; }

describe("manual Translator jobs and separate Librarian API", () => {
    it("keeps separate URLs and tokens, and rejects a Translator URL in the Librarian slot", async () => {
        assert.strictEqual(normalizeTranslatorUrl("https://translator.example/api/start"), "https://translator.example");
        assert.strictEqual(normalizeLibrarianUrl("https://librarian.example/api/library/search"), "https://librarian.example");
        const calls = [];
        await assert.rejects(probeLibrarian("https://translator.example", async (url, init) => { calls.push({ url, init }); return json(200, { result: "MangaTranslator", slot: "translator" }); }, { token: "librarian-token" }), /Translator slot.*Librarian Web UI/i);
        assert.strictEqual(calls[0].init.headers["X-Translator-Token"], "librarian-token");
        assert.ok(!calls[0].url.includes("token="));
    });

    it("searches with encoded spaces and exact tags, then fetches a nested thumbnail using only the Librarian token", async () => {
        const calls = [];
        const fetcher = async (url, init) => {
            calls.push({ url, init });
            if (url.includes("/search")) return json(200, { count: 1, items: [{ key: "Series/thumb.jpg", title: "Series Title", tags: ["vanilla"], thumb: "Series/thumb.jpg", nsfw: "safe", has_translation: true }] });
            return blob(200, "image", "image/jpeg");
        };
        const result = await searchLibrarian("https://librarian.example/prefix", { q: "two words", tag: "exact tag", nsfw: "safe", token: "lib-token" }, fetcher);
        assert.strictEqual(result.items[0].hasTranslation, true);
        assert.ok(calls[0].url.includes("q=two%20words"));
        assert.ok(calls[0].url.includes("tag=exact%20tag"));
        assert.ok(!calls[0].url.includes("+"));
        assert.strictEqual(librarianThumbKey(result.items[0]), "Series/thumb.jpg");
        const image = await fetchLibrarianThumbnail("https://librarian.example/prefix", result.items[0], "lib-token", fetcher);
        assert.strictEqual(image.size, 5);
        assert.ok(calls[1].url.endsWith("/api/library/thumb?key=Series%2Fthumb.jpg"));
        assert.ok(calls.every((call) => call.init.headers["X-Translator-Token"] === "lib-token" && call.init.credentials === "omit" && call.init.redirect === "error"));
    });

    it("starts library jobs only with explicit keys, sends JSON to Translator and caps at 200", async () => {
        const calls = [];
        const fetcher = async (url, init) => { calls.push({ url, init }); return json(200, { id: "job-1" }); };
        assert.deepStrictEqual(normalizeLibraryKeys([" A ", "A", "", null, "B"]), ["A", "B"]);
        await assert.rejects(startLibraryTranslation("https://translator.example", { keys: [] }, fetcher), /Select at least one/i);
        await assert.rejects(startLibraryTranslation("https://translator.example", { keys: Array.from({ length: 201 }, (_, i) => String(i)) }, fetcher), /at most 200/i);
        assert.strictEqual(calls.length, 0);
        const id = await startLibraryTranslation("https://translator.example/prefix", { keys: ["Series", "Series", "Other"], to: "id", scope: "full", render: true, token: "translator-token" }, fetcher);
        assert.strictEqual(id, "job-1");
        assert.strictEqual(calls[0].url, "https://translator.example/prefix/api/library/translate");
        assert.strictEqual(calls[0].init.method, "POST");
        assert.strictEqual(calls[0].init.headers["X-Translator-Token"], "translator-token");
        assert.deepStrictEqual(JSON.parse(calls[0].init.body), { keys: ["Series", "Other"], to: "id", scope: "full", render: true });
    });

    it("uploads only explicitly supplied files, makes stems ASCII-safe and never sets a manual multipart boundary", async () => {
        const calls = [];
        const fetcher = async (url, init) => { calls.push({ url, init }); return json(200, { id: "upload-1" }); };
        const files = [new File(["a"], "My Page.png", { type: "image/png" }), new File(["b"], "My Page.png", { type: "image/png" })];
        assert.strictEqual(safeUploadFileName("../My Page.png"), "My_Page.png");
        const id = await startUploadTranslation("https://translator.example", { files, to: "en", token: "upload-token" }, fetcher);
        assert.strictEqual(id, "upload-1");
        assert.strictEqual(calls[0].url, "https://translator.example/api/start");
        assert.strictEqual(calls[0].init.headers["Content-Type"], undefined);
        assert.strictEqual(calls[0].init.headers["X-Translator-Token"], "upload-token");
        assert.deepStrictEqual(calls[0].init.body.getAll("files").map((file) => file.name), ["My_Page.png", "My_Page_2.png"]);
        assert.strictEqual(calls[0].init.body.get("to"), "en");
        assert.strictEqual(calls[0].init.body.get("render"), "false");
        await assert.rejects(startUploadTranslation("https://translator.example", { files: [new File(["x"], "secret.txt")] }, fetcher), /images or PDFs only/i);
    });

    it("polls status, filters unsafe output names and downloads authenticated result bytes", async () => {
        const calls = [];
        const fetcher = async (url, init) => {
            calls.push({ url, init });
            if (url.includes("/status")) return json(200, { id: "job-1", state: "done-errors", to: "id", files: [{ name: "page.png", state: "done", pages: 2, segments: 3, error: null, outputs: ["safe.txt", "../escape.txt", "safe.json"] }, { name: "bad.pdf", state: "error", error: "failed", outputs: [] }], log: ["finished"] });
            return blob(200, "translated");
        };
        const status = await getTranslationStatus("https://translator.example", "job-1", "translator-token", fetcher);
        assert.strictEqual(status.state, "done-errors");
        assert.deepStrictEqual(status.files[0].outputs, ["safe.txt", "safe.json"]);
        assert.strictEqual(status.files[1].error, "failed");
        assert.strictEqual(safeOutputName("../escape.txt"), null);
        const output = await downloadTranslationFile("https://translator.example", "job-1", "safe.txt", "translator-token", fetcher);
        assert.strictEqual(output.name, "safe.txt");
        assert.strictEqual(output.blob.size, 10);
        assert.ok(calls[1].url.endsWith("/api/file?id=job-1&name=safe.txt"));
        assert.ok(calls.every((call) => call.init.headers["X-Translator-Token"] === "translator-token"));
        await assert.rejects(downloadTranslationFile("https://translator.example", "job-1", "../escape.txt", "translator-token", fetcher), /unsafe/i);
    });

    it("uses exact nested thumbnail keys with spaces before legacy fallbacks", async () => {
        const calls = [];
        const item = { key: "Series X/thumb.jpg", thumb: "Series X/thumb.jpg" };
        const fetcher = async (url) => { calls.push(new URL(url).searchParams.get("key")); return calls.length === 1 ? blob(200, "image", "image/jpeg") : blob(404); };
        assert.strictEqual(librarianThumbKey(item), "Series X/thumb.jpg");
        assert.strictEqual((await fetchLibrarianThumbnail("https://librarian.example", item, "", fetcher)).size, 5);
        assert.deepStrictEqual(calls, ["Series X/thumb.jpg"]);
        assert.strictEqual(librarianThumbKey({ key: "../escape.jpg", thumb: "../escape.jpg" }), "");
    });

    it("tries safe nested thumbnail candidates and reports older-server filename limitations", async () => {
        const calls = [];
        const fetcher = async (url) => { calls.push(url); return blob(404); };
        await assert.rejects(fetchLibrarianThumbnail("https://librarian.example", { key: "Series", thumb: "Series/cover.jpg" }, "", fetcher), /thumbnail path/i);
        assert.deepStrictEqual(calls.map((url) => new URL(url).searchParams.get("key")), ["Series/cover.jpg", "Series", "cover.jpg"]);
        await assert.rejects(fetchLibrarianThumbnail("https://librarian.example", { key: "Series Name/thumb.jpg", thumb: "Series Name/thumb.jpg" }, "", fetcher), /spaces or Unicode/i);
        const fallbackCalls = [];
        const legacy = async (url) => { const key = new URL(url).searchParams.get("key"); fallbackCalls.push(key); return key === "cover.jpg" ? blob(200, "legacy", "image/jpeg") : blob(404); };
        assert.strictEqual((await fetchLibrarianThumbnail("https://librarian.example", { key: "Series", thumb: "Series/cover.jpg" }, "", legacy)).size, 6);
        assert.deepStrictEqual(fallbackCalls, ["Series/cover.jpg", "Series", "cover.jpg"]);
    });

    it("reports the current server's output filename-decoding limitation instead of silently failing", async () => {
        await assert.rejects(downloadTranslationFile("https://translator.example", "job-1", "Series Name.txt", "translator-token", async () => blob(404)), /Web UI does not decode spaces/i);
    });
});
