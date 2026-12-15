const assert = require("assert");
const { normalizeTranslatorUrl, normalizeTranslatorToken, translatorApiUrl, probeTranslator } = require("../build/test/library/translatorEndpoint.js");

function response(status, value, contentType = "application/json") {
    return {
        status,
        ok: status >= 200 && status < 300,
        headers: { get: () => contentType },
        async json() {
            if (contentType.includes("html")) throw new SyntaxError("unexpected HTML");
            return value;
        }
    };
}

const version = { result: "MangaTranslator", version: "1.0.0", slot: "translator" };

describe("Translator Web UI / API endpoint", () => {
    it("normalizes Web UI and API URLs without losing a reverse-proxy prefix", () => {
        assert.strictEqual(normalizeTranslatorUrl(""), "");
        assert.strictEqual(normalizeTranslatorUrl("  https://translator.example.com/  "), "https://translator.example.com");
        assert.strictEqual(normalizeTranslatorUrl("https://translator.example.com/api/info"), "https://translator.example.com");
        assert.strictEqual(normalizeTranslatorUrl("https://translator.example.com/api/extra/version"), "https://translator.example.com");
        assert.strictEqual(normalizeTranslatorUrl("https://translator.example.com/api/start/"), "https://translator.example.com");
        assert.strictEqual(normalizeTranslatorUrl("https://translator.example.com/prefix/api/library/translate"), "https://translator.example.com/prefix");
        assert.strictEqual(normalizeTranslatorUrl("https://translator.example.com/prefix/api/library/search"), "https://translator.example.com/prefix");
        assert.strictEqual(normalizeTranslatorUrl("https://translator.example.com/prefix/"), "https://translator.example.com/prefix");
        assert.strictEqual(normalizeTranslatorUrl("http://localhost:5002/api"), "http://localhost:5002");
        assert.strictEqual(normalizeTranslatorUrl("http://127.0.0.1:5002/"), "http://127.0.0.1:5002");
        assert.strictEqual(normalizeTranslatorUrl("http://[::1]:5002/api/info"), "http://[::1]:5002");
        assert.strictEqual(translatorApiUrl("https://translator.example.com/prefix/api/info"), "https://translator.example.com/prefix/api/extra/version");
    });

    it("rejects unsafe or credential-bearing URLs and remote plain HTTP", () => {
        for (const value of [
            "javascript:alert(1)", "file:///tmp/translator", "ftp://translator.example.com", "not a url",
            "https://user:password@translator.example.com", "https://translator.example.com?token=secret",
            "https://translator.example.com/#token", "http://translator.example.com:5002",
            "http://192.168.1.20:5002", "https://translator.example.com\\@evil.example"
        ]) {
            assert.throws(() => normalizeTranslatorUrl(value), /Translator|HTTP|HTTPS|query|credentials/i, value);
        }
    });

    it("accepts optional header-safe tokens and refuses line breaks or non-ASCII values", () => {
        assert.strictEqual(normalizeTranslatorToken(""), "");
        assert.strictEqual(normalizeTranslatorToken("  fixture-token  "), "fixture-token");
        assert.strictEqual(normalizeTranslatorToken("token with spaces"), "token with spaces");
        for (const value of ["bad\nheader", "bad\rheader", "bad\u0000header", "tökén", "x".repeat(2049)]) {
            assert.throws(() => normalizeTranslatorToken(value), /token.*printable ASCII/i);
        }
    });

    it("uses the fast version route and sends the optional token only as a header", async () => {
        const calls = [];
        const result = await probeTranslator("https://translator.example.com/prefix/api", async (url, init) => {
            calls.push({ url, init });
            return response(200, version);
        }, { token: "fixture-token" });
        assert.strictEqual(calls.length, 1);
        assert.strictEqual(calls[0].url, "https://translator.example.com/prefix/api/extra/version");
        assert.strictEqual(calls[0].init.method, "GET");
        assert.strictEqual(calls[0].init.credentials, "omit");
        assert.strictEqual(calls[0].init.redirect, "error");
        assert.strictEqual(calls[0].init.headers.Accept, "application/json");
        assert.strictEqual(calls[0].init.headers["X-Translator-Token"], "fixture-token");
        assert.strictEqual(calls[0].init.headers["bypass-tunnel-reminder"], undefined);
        assert.deepStrictEqual(result, { slot: "translator", mode: "translator", version: "1.0.0", legacy: false, modelConfigured: null, render: null, pillow: null });
    });

    it("rejects a Librarian URL instead of claiming it can translate", async () => {
        await assert.rejects(probeTranslator("https://librarian.example.com", async () => response(200, { result: "MangaTranslator", version: "1.0.0", slot: "librarian" })), /Librarian slot.*search-only/i);
    });

    it("falls back to /api/info only for older servers returning 404", async () => {
        const calls = [];
        const result = await probeTranslator("https://translator.example.com", async (url, init) => {
            calls.push({ url, init });
            return calls.length === 1 ? response(404, {}) : response(200, { mode: "translator", endpoint: "https://model.example.com", render: true, pillow: true });
        }, { token: "fixture-token" });
        assert.deepStrictEqual(calls.map((call) => call.url), ["https://translator.example.com/api/extra/version", "https://translator.example.com/api/info"]);
        assert.ok(calls.every((call) => call.init.headers["X-Translator-Token"] === "fixture-token"));
        assert.deepStrictEqual(result, { slot: "translator", mode: "translator", version: null, legacy: true, modelConfigured: true, render: true, pillow: true });
        await assert.rejects(probeTranslator("https://librarian.example.com", async (url) => url.endsWith("extra/version") ? response(404, {}) : response(200, { mode: "librarian" })), /Librarian slot.*search-only/i);
    });

    it("does not send unsupported LocalTunnel headers or retry auth failures", async () => {
        let headers;
        await probeTranslator("https://example.loca.lt", async (_url, init) => {
            headers = init.headers;
            return response(200, version);
        });
        assert.strictEqual(headers["bypass-tunnel-reminder"], undefined);
        const calls = [];
        await assert.rejects(probeTranslator("https://translator.example.com", async (url) => { calls.push(url); return response(401, {}); }), /HTTP 401.*Enter the token/i);
        assert.strictEqual(calls.length, 1, "401 must not trigger the legacy fallback");
        await assert.rejects(probeTranslator("https://translator.example.com", async () => response(401, {}), { token: "wrong" }), /HTTP 401.*Check the token/i);
        await assert.rejects(probeTranslator("https://translator.example.com", async () => response(403, {})), /HTTP 403.*access was denied/i);
    });

    it("reports wrong model URLs, tunnel HTML and CORS/network failures honestly", async () => {
        await assert.rejects(probeTranslator("https://translator.example.com", async () => response(404, {})), /HTTP 404.*Translator Web UI/i);
        await assert.rejects(probeTranslator("https://translator.example.com", async () => response(200, {}, "text/html")), /did not return JSON/i);
        await assert.rejects(probeTranslator("https://translator.example.com", async () => response(200, { result: "KoboldCpp", llm: true, vision: true })), /did not return a Translator API response/i);
        await assert.rejects(probeTranslator("https://translator.example.com", async () => { throw new TypeError("Failed to fetch"); }), /network or CORS/i);
    });

    it("aborts a hung request or response body and reports a timeout", async () => {
        await assert.rejects(probeTranslator("https://translator.example.com", async (_url, init) => new Promise((_resolve, reject) => {
            init.signal.addEventListener("abort", () => reject(new Error("aborted")));
        }), 15), /timed out/i);
        await assert.rejects(probeTranslator("https://translator.example.com", async (_url, init) => ({
            status: 200, ok: true, headers: { get: () => "application/json" },
            json: () => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))))
        }), 15), /timed out/i);
    });
});
