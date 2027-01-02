// Unit tests for src/library/upscaleEndpoint.ts: URL normalization, the
// MangaPictureUpscale identity probe, option validation mirroring the slot's
// field allowlist (callers never send command text), image-only responses,
// and request timeouts. No network: every call uses an injected fake fetch.
const assert = require('assert');
const {
    normalizeUpscaleUrl, probeUpscale, fetchUpscalePresets, upscaleImage, validateUpscaleOptions,
} = require('../build/test/library/upscaleEndpoint.js');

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

const HEALTH = {
    result: 'MangaPictureUpscale', slot: 'manga-picture-upscale', version: '0.1.0',
    ffmpeg_available: true, learned_backend_configured: false, models_bundled: false,
    content_types: ['auto', 'manga', 'manhwa'], image_formats: ['png', 'webp', 'jpg', 'jpeg'],
    max_upload_bytes: 67108864,
};

describe('upscaleEndpoint', () => {
    it('normalizeUpscaleUrl accepts https and localhost, trims trailing slashes', () => {
        assert.strictEqual(normalizeUpscaleUrl('https://upscale.example/'), 'https://upscale.example');
        assert.strictEqual(normalizeUpscaleUrl('http://localhost:5012/'), 'http://localhost:5012');
        assert.strictEqual(normalizeUpscaleUrl(''), '');
    });

    it('normalizeUpscaleUrl rejects plain http, credentials, query and fragments', () => {
        assert.throws(() => normalizeUpscaleUrl('http://upscale.example'), /HTTPS/);
        assert.throws(() => normalizeUpscaleUrl('https://user:pass@upscale.example'), /credentials/);
        assert.throws(() => normalizeUpscaleUrl('https://upscale.example/?x=1'), /query/);
        assert.throws(() => normalizeUpscaleUrl('not a url'), /valid Upscale URL/);
    });

    it('probeUpscale accepts a compatible MangaPictureUpscale response and sends the token header', async () => {
        let seenInit = null;
        const fetchImpl = async (url, init) => {
            seenInit = init;
            assert.strictEqual(url, 'https://upscale.example/api/extra/version');
            return jsonResponse(HEALTH);
        };
        const info = await probeUpscale('https://upscale.example', 'secret', fetchImpl);
        assert.strictEqual(info.slot, 'manga-picture-upscale');
        assert.strictEqual(info.version, '0.1.0');
        assert.strictEqual(info.ffmpegAvailable, true);
        assert.strictEqual(info.learnedBackendConfigured, false);
        assert.strictEqual(info.modelsBundled, false);
        assert.strictEqual(info.maxUploadBytes, 67108864);
        assert.strictEqual(seenInit.headers['X-Manga-Upscale-Token'], 'secret');
        assert.ok(seenInit.signal, 'requests must carry an abort signal (timeout)');
    });

    it('probeUpscale rejects a foreign endpoint and a wrong slot', async () => {
        const foreign = async () => jsonResponse({ result: 'SomethingElse', slot: 'manga-picture-upscale', version: '9' });
        await assert.rejects(probeUpscale('https://upscale.example', '', foreign), /not a compatible Manga Upscale slot/);
        const wrongSlot = async () => jsonResponse({ result: 'MangaPictureUpscale', slot: 'video-enhancer', version: '9' });
        await assert.rejects(probeUpscale('https://upscale.example', '', wrongSlot), /not a compatible Manga Upscale slot/);
    });

    it('probeUpscale times out against a server that never answers', async () => {
        await assert.rejects(probeUpscale('https://upscale.example', '', hangingFetch, 25), /timed out/);
    });

    it('fetchUpscalePresets reads the catalog and capability flags', async () => {
        const fetchImpl = async (url) => {
            assert.strictEqual(url, 'https://upscale.example/api/presets');
            return jsonResponse({
                slot: 'manga-picture-upscale', content_types: ['auto', 'manga', 'manhwa'],
                image_output_formats: ['png', 'webp'], scale_values: [1, 2, 3, 4],
                upscale_models: ['up2x-latest-conservative.pth'], learned_models_runnable: true,
                capabilities: { still_image_upscale: true, strip_slicing: true, upload_download: true },
            });
        };
        const presets = await fetchUpscalePresets('https://upscale.example', '', fetchImpl);
        assert.deepStrictEqual(presets.upscaleModels, ['up2x-latest-conservative.pth']);
        assert.strictEqual(presets.learnedModelsRunnable, true);
        assert.strictEqual(presets.stripSlicing, true);
    });

    it('validateUpscaleOptions mirrors the slot allowlist', () => {
        assert.deepStrictEqual(validateUpscaleOptions({}), {
            contentType: 'auto', scale: 2, format: 'png', upscaleModel: 'none',
        });
        assert.throws(() => validateUpscaleOptions({ scale: 5 }), /scale/);
        assert.throws(() => validateUpscaleOptions({ scale: 2.5 }), /scale/);
        assert.throws(() => validateUpscaleOptions({ format: 'gif' }), /format/);
        assert.throws(() => validateUpscaleOptions({ contentType: 'comic' }), /content type/);
        assert.throws(() => validateUpscaleOptions({ stripHeight: 100, overlap: 100 }), /overlap must be smaller/);
        assert.throws(() => validateUpscaleOptions({ stripHeight: 0 }), /Strip height/);
        assert.throws(() => validateUpscaleOptions({ imageQuality: 0 }), /quality/);
        assert.throws(() => validateUpscaleOptions({ upscaleModel: '../evil.pth' }), /not a path/);
        assert.throws(() => validateUpscaleOptions({ upscaleModel: 'C:\\models\\x.pth' }), /not a path/);
    });

    it('upscaleImage posts multipart file + validated fields only (never a command) and returns image bytes', async () => {
        const fetchImpl = async (url, init) => {
            assert.strictEqual(url, 'https://upscale.example/api/upscale');
            assert.strictEqual(init.method, 'POST');
            assert.strictEqual(init.headers['X-Manga-Upscale-Token'], 'secret');
            // Fighting the fake-fetch/FormData boundary: names must be present
            // and no caller-supplied command/path field may appear.
            const names = [...init.body.entries()].map(([name]) => name).sort();
            assert.deepStrictEqual(names, ['content_type', 'file', 'format', 'overlap', 'scale', 'strip_height', 'upscale_model']);
            assert.strictEqual(init.body.get('scale'), '2');
            assert.strictEqual(init.body.get('strip_height'), '2048');
            assert.strictEqual(init.body.get('upscale_command'), null);
            return new Response(new Blob(['png-bytes'], { type: 'image/png' }), {
                status: 200,
                headers: { 'Content-Type': 'image/png', 'X-Manga-Upscale-Scale': '2', 'X-Manga-Upscale-Model': 'none' },
            });
        };
        const out = await upscaleImage('https://upscale.example', new Blob(['img']), {
            contentType: 'manhwa', scale: 2, format: 'png', stripHeight: 2048, overlap: 64,
        }, 'secret', fetchImpl);
        assert.strictEqual(await out.blob.text(), 'png-bytes');
        assert.strictEqual(out.scale, '2');
        assert.strictEqual(out.model, 'none');
    });

    it('upscaleImage rejects a non-image (JSON) success response', async () => {
        const fetchImpl = async () => jsonResponse({ executed: false });
        await assert.rejects(upscaleImage('https://upscale.example', new Blob(['i']), {}, '', fetchImpl), /unexpected file type/);
    });

    it('upscaleImage surfaces slot errors by status', async () => {
        const tooLarge = async () => jsonResponse({ error: 'upload too large' }, 413);
        await assert.rejects(upscaleImage('https://upscale.example', new Blob(['i']), {}, '', tooLarge), /upload too large/);
        const learnedWithoutBackend = async () => jsonResponse({ error: "learned model 'x.pth' needs an operator-configured upscale_command" }, 400);
        await assert.rejects(
            upscaleImage('https://upscale.example', new Blob(['i']), { upscaleModel: 'x.pth' }, '', learnedWithoutBackend),
            /upscale_command/,
        );
        const unauthorized = async () => new Response('nope', { status: 401 });
        await assert.rejects(
            upscaleImage('https://upscale.example', new Blob(['i']), {}, '', unauthorized),
            /rejected the token\. Enter the token from --token/,
        );
    });

    it('upscaleImage times out against a server that never answers', async () => {
        await assert.rejects(upscaleImage('https://upscale.example', new Blob(['i']), {}, '', hangingFetch, 25), /timed out/);
    });
});
