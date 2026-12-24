// Unit tests for src/library/redrawEndpoint.ts: URL normalization, the
// health-probe handshake, PNG-only enforcement, and request timeouts.
// No network: every call goes through an injected fake fetch.
const assert = require('assert');
const { normalizeRedrawUrl, probeRedraw, redrawImage } = require('../build/test/library/redrawEndpoint.js');

function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function hangingFetch(url, init) {
    return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
        });
    });
}

describe('redrawEndpoint', () => {
    it('normalizeRedrawUrl accepts https and localhost, trims trailing slashes', () => {
        assert.strictEqual(normalizeRedrawUrl('https://redraw.example/'), 'https://redraw.example');
        assert.strictEqual(normalizeRedrawUrl('http://localhost:8188/'), 'http://localhost:8188');
        assert.strictEqual(normalizeRedrawUrl(''), '');
    });

    it('normalizeRedrawUrl rejects plain http, credentials, query and fragments', () => {
        assert.throws(() => normalizeRedrawUrl('http://redraw.example'), /HTTPS/);
        assert.throws(() => normalizeRedrawUrl('https://user:pass@redraw.example'), /credentials/);
        assert.throws(() => normalizeRedrawUrl('https://redraw.example/?x=1'), /query/);
        assert.throws(() => normalizeRedrawUrl('not a url'), /valid Redraw URL/);
    });

    it('probeRedraw accepts a compatible RedrawHarness response and sends the token header', async () => {
        let seenInit = null;
        const fetchImpl = async (url, init) => {
            seenInit = init;
            assert.strictEqual(url, 'https://redraw.example/api/extra/version');
            return jsonResponse({ result: 'RedrawHarness', slot: 'redraw', version: '1.2.3' });
        };
        const info = await probeRedraw('https://redraw.example', 'secret', fetchImpl);
        assert.deepStrictEqual(info, { version: '1.2.3', slot: 'redraw' });
        assert.strictEqual(seenInit.headers['X-Redraw-Token'], 'secret');
        assert.ok(seenInit.signal, 'requests must carry an abort signal (timeout)');
    });

    it('probeRedraw rejects a foreign endpoint', async () => {
        const fetchImpl = async () => jsonResponse({ result: 'SomethingElse', slot: 'redraw', version: '9' });
        await assert.rejects(probeRedraw('https://redraw.example', '', fetchImpl), /not a compatible Redraw slot/);
    });

    it('probeRedraw times out against a server that never answers', async () => {
        await assert.rejects(probeRedraw('https://redraw.example', '', hangingFetch, 25), /timed out/);
    });

    it('redrawImage returns the PNG blob on success', async () => {
        const png = new Blob(['png-bytes'], { type: 'image/png' });
        const fetchImpl = async (url, init) => {
            assert.strictEqual(url, 'https://redraw.example/api/redraw');
            assert.strictEqual(init.method, 'POST');
            assert.ok(init.body, 'the upload body must be present');
            return new Response(png, { status: 200, headers: { 'Content-Type': 'image/png' } });
        };
        const out = await redrawImage('https://redraw.example', new Blob(['img']), new Blob(['mask']), '', fetchImpl);
        assert.strictEqual(await out.text(), 'png-bytes');
    });

    it('redrawImage rejects a non-PNG response', async () => {
        const fetchImpl = async () => new Response('{"error":"nope"}', { status: 200, headers: { 'Content-Type': 'application/json' } });
        await assert.rejects(redrawImage('https://redraw.example', new Blob(['i']), new Blob(['m']), '', fetchImpl), /unexpected file type/);
    });

    it('redrawImage times out against a server that never answers', async () => {
        await assert.rejects(redrawImage('https://redraw.example', new Blob(['i']), new Blob(['m']), '', hangingFetch, 25), /timed out/);
    });
});
