// Timeout behaviour of the Translator/Librarian Web UI request helpers.
// Regression for: the header-phase timer was only cleared in release(), so a
// caller that used the raw Response kept a live timer that later aborted the
// body and reported "request timed out" for a successful response.
// Fake fetch only: no network, no browser.

const assert = require('assert');
const { webUiRequest, readWebUiJson, readWebUiBlob } = require('../build/test/library/webUiApi.js');

const BASE = 'https://translator.example.test';

// A response whose body reads fail once the request signal aborts, like a real
// fetch body stream does.
function bodyResponse(init, payload) {
    const failIfAborted = () => (init.signal && init.signal.aborted)
        ? Promise.reject(new Error('The operation was aborted.'))
        : Promise.resolve(payload);
    return {
        status: 200,
        headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? 'application/json' : null) },
        json: failIfAborted,
        blob: () => failIfAborted().then(() => new Blob(['zip-bytes'])),
    };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('webUiApi timeouts', () => {
    it('a raw Response read after the header timeout window is not misreported', async () => {
        const fetchImpl = async (_url, init) => bodyResponse(init, { ok: true });
        const response = await webUiRequest(BASE, 'extra/version', { timeoutMs: 30, fetchImpl });
        // The old code aborted the signal here, while nobody was reading yet.
        await sleep(80);
        const data = await readWebUiJson(response, 'Translator');
        assert.deepStrictEqual(data, { ok: true });
    });

    it('a raw Response blob read after the header timeout window succeeds', async () => {
        const fetchImpl = async (_url, init) => bodyResponse(init, {});
        const response = await webUiRequest(BASE, 'extra/version', { timeoutMs: 30, fetchImpl });
        await sleep(80);
        const blob = await readWebUiBlob(response, 'Translator');
        assert.ok(blob.size > 0);
    });

    it('a stalled header phase reports a timeout', async () => {
        const stalled = (_url, init) => new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        });
        await assert.rejects(
            webUiRequest(BASE, 'extra/version', { timeoutMs: 30, fetchImpl: stalled }),
            /request timed out/
        );
    });

    it('a stalled body read reports a timeout', async () => {
        const hangingBody = async (_url, init) => ({
            status: 200,
            headers: { get: () => 'application/json' },
            json: () => new Promise((_resolve, reject) => {
                init.signal.addEventListener('abort', () => reject(new Error('aborted')));
            }),
        });
        const response = await webUiRequest(BASE, 'extra/version', { timeoutMs: 30, fetchImpl: hangingBody });
        await assert.rejects(readWebUiJson(response, 'Translator'), /request timed out/);
    });

    it('an ordinary network failure is not reported as a timeout', async () => {
        const failing = async () => { throw new TypeError('Failed to fetch'); };
        await assert.rejects(
            webUiRequest(BASE, 'extra/version', { timeoutMs: 5000, fetchImpl: failing }),
            /Cannot reach the Translator API/
        );
    });
});
