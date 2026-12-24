// Shared batch pipeline (item 32): one storage-free core used by both the
// worker fallback and the offscreen document. These tests drive the core
// through injected IO so chrome.storage / chrome.downloads are never touched.

const assert = require('assert');
const {
    tryParseGalleryText,
    resolveGalleryMetadata,
    runBatchDownload,
    runPagedBatchDownload,
    buildRetryJob,
    cancelGallery,
    isGalleryCancelled,
    resetCancelledGalleries
} = require('../build/test/utils/batchPipeline.js');
const { extractGalleryFromHtml } = require('../build/test/parsing/GalleryEmbed.js');
const { NhentaiRateLimitError } = require('../build/test/shared/utils/apiAuth.js');
const { historyRecords } = require('../build/test/utils/downloadHistory.js');

function gallery(id, pretty) {
    return {
        id: Number(id),
        media_id: String(id),
        title: { english: pretty, japanese: '', pretty: pretty },
        images: { pages: [{ t: 'j', w: 1, h: 1 }] },
        tags: []
    };
}

function fakeParsing() {
    return {
        GetUrl: (id) => 'https://nhentai.net/api/v2/galleries/' + id,
        GetJsonAsync: async (resp) => JSON.parse(await resp.text())
    };
}

function makeHost(overrides) {
    const messages = [];
    const downloads = [];
    const errors = [];
    const host = {
        parsing: fakeParsing(),
        aborted: false,
        getAbortSignal: () => null,
        wasAborted: () => host.aborted,
        messageExtras: () => ({}),
        sendMessage: (payload) => { messages.push(payload); },
        errorCallback: (msg) => { errors.push(String(msg)); },
        progressCallback: () => {},
        fetchUrlFromTab: async () => null,
        fetchImpl: async () => ({ ok: false, status: 404, statusText: 'not found', headers: { get: () => null }, text: async () => '' }),
        newZip: () => ({ files: {} }),
        downloadGallery: async (job) => { downloads.push(job); },
        messages: messages,
        downloads: downloads,
        errors: errors
    };
    return Object.assign(host, overrides || {});
}

describe('batchPipeline helpers', () => {
    it('tryParseGalleryText accepts JSON galleries and HTML embeds', () => {
        const json = gallery(1, 'Json');
        assert.strictEqual(tryParseGalleryText(JSON.stringify(json)).media_id, '1');
        assert.strictEqual(tryParseGalleryText(''), null);
        assert.strictEqual(tryParseGalleryText('not a gallery'), null);
        const embed = String.raw`{\u0022id\u0022:123456,\u0022media_id\u0022:\u0022987654\u0022,\u0022title\u0022:{\u0022english\u0022:\u0022Test Gallery\u0022,\u0022japanese\u0022:\u0022\u0022,\u0022pretty\u0022:\u0022Test Gallery\u0022},\u0022images\u0022:{\u0022pages\u0022:[{\u0022t\u0022:\u0022j\u0022},{\u0022t\u0022:\u0022p\u0022}]},\u0022tags\u0022:[]}`;
        const html = '<html><body><script>window._gallery = JSON.parse("' + embed + '");</script></body></html>';
        assert.ok(extractGalleryFromHtml(html));
        assert.strictEqual(tryParseGalleryText(html).media_id, '987654');
    });

    it('rejects pre-resolved metadata that names a different gallery or site', async () => {
        const host = makeHost();
        for (const candidate of [gallery(22, 'Wrong id'), Object.assign(gallery(11, 'Wrong site'), { site: 'hitomi' })]) {
            await assert.rejects(resolveGalleryMetadata('nhentai:11', {
                galleryMetadata: { 'nhentai:11': candidate }, apiKey: '', host: host, site: 'nhentai'
            }), /metadata.*(?:id|site).*mismatch/i);
        }
        const outcome = await runBatchDownload({
            zip: { files: {} }, allDoujinshis: { '11': 'Requested' }, finalName: 'Batch', downloadAtEnd: true,
            galleryMetadata: { '11': gallery(22, 'Wrong') }, options: { site: 'nhentai', downloadSeparately: true }, host: host
        });
        const summary = host.messages.find((m) => m.action === 'batchSummary');
        assert.strictEqual(summary.failed, 1);
        assert.strictEqual(summary.succeeded, 0);
        assert.strictEqual(host.downloads.length, 0);
        assert.strictEqual(outcome.records.length, 0);
    });

    it('buildRetryJob copies format, tab, template and master folder', () => {
        const job = buildRetryJob(7, { useZip: 'cbz', downloadName: '{id}', archiveMasterFolder: 'NHDW' });
        assert.deepStrictEqual(job, {
            formatOverride: 'cbz',
            tabId: 7,
            nameTemplate: '{id}',
            masterFolder: 'NHDW'
        });
        const raw = buildRetryJob(undefined, { useZip: 'raw', rawMasterFolder: 'Loose' });
        assert.strictEqual(raw.formatOverride, 'raw');
        assert.strictEqual(raw.masterFolder, 'Loose');
        assert.strictEqual(raw.tabId, undefined);
    });
});

describe('resolveGalleryMetadata', () => {
    it('uses pre-resolved metadata and rejects non-gallery JSON', async () => {
        const host = makeHost();
        const ok = await resolveGalleryMetadata('1', {
            galleryMetadata: { '1': gallery(1, 'Pre') },
            apiKey: '',
            host: host
        });
        assert.strictEqual(ok.ok, true);
        assert.strictEqual(ok.json.title.pretty, 'Pre');

        await assert.rejects(
            resolveGalleryMetadata('9', {
                galleryMetadata: { '9': {} },
                apiKey: '',
                host: host
            }),
            (error) => /not gallery metadata/.test(error.message)
        );
    });

    it('keyed API is tried first and carries Authorization', async () => {
        const calls = [];
        const host = makeHost({
            fetchImpl: async (url, init) => {
                calls.push({ url: String(url), auth: (init && init.headers && init.headers.Authorization) || null });
                return {
                    ok: true,
                    status: 200,
                    statusText: 'OK',
                    headers: { get: () => 'application/json' },
                    text: async () => JSON.stringify(gallery(2, 'Keyed'))
                };
            }
        });
        const result = await resolveGalleryMetadata('2', {
            galleryMetadata: {},
            apiKey: 'test-key-123',
            host: host
        });
        assert.strictEqual(result.ok, true);
        assert.strictEqual(result.json.title.pretty, 'Keyed');
        assert.ok(calls.length >= 1, 'keyed route must hit fetchImpl');
        assert.strictEqual(calls[0].auth, 'Key test-key-123');
        assert.ok(calls[0].url.indexOf('/api/v2/galleries/2') !== -1);
    });

    it('does not bypass a keyed 429 through a tab or fallback request', async () => {
        let calls = 0;
        let tabCalls = 0;
        const host = makeHost({
            fetchImpl: async () => { calls++; return new Response('', { status: 429, headers: { 'retry-after': '120' } }); },
            fetchUrlFromTab: async () => { tabCalls++; return null; }
        });
        await assert.rejects(resolveGalleryMetadata('2', { galleryMetadata: {}, apiKey: 'synthetic', sourceTabId: 7, host }),
            error => error instanceof NhentaiRateLimitError && error.waitMs === 120000);
        assert.strictEqual(calls, 1);
        assert.strictEqual(tabCalls, 0);
    });

    it('keyless fallback fetch has no Authorization header', async () => {
        const calls = [];
        const host = makeHost({
            fetchImpl: async (url, init) => {
                calls.push({ url: String(url), auth: (init && init.headers && (init.headers.Authorization || init.headers.authorization)) || null });
                return {
                    ok: true,
                    status: 200,
                    statusText: 'OK',
                    headers: { get: () => 'application/json' },
                    text: async () => JSON.stringify(gallery(3, 'Keyless'))
                };
            }
        });
        const result = await resolveGalleryMetadata('3', {
            galleryMetadata: {},
            apiKey: '',
            host: host
        });
        assert.strictEqual(result.ok, true);
        assert.ok(calls.every((c) => c.auth === null), 'keyless must never send Authorization, got ' + JSON.stringify(calls));
    });

    it('fallback fetch keeps Authorization when keyed route misses', async () => {
        const calls = [];
        let n = 0;
        const host = makeHost({
            fetchImpl: async (url, init) => {
                n++;
                calls.push({ n: n, auth: (init && init.headers && init.headers.Authorization) || null, redirect: init && init.redirect });
                if (n === 1) {
                    return { ok: false, status: 500, statusText: 'nope', headers: { get: () => null }, text: async () => '' };
                }
                return {
                    ok: true,
                    status: 200,
                    statusText: 'OK',
                    headers: { get: () => 'application/json' },
                    text: async () => JSON.stringify(gallery(4, 'Fallback'))
                };
            }
        });
        const result = await resolveGalleryMetadata('4', {
            galleryMetadata: {},
            apiKey: 'abc',
            host: host
        });
        assert.strictEqual(result.ok, true);
        assert.strictEqual(result.json.title.pretty, 'Fallback');
        assert.ok(calls.length >= 2);
        assert.strictEqual(calls[calls.length - 1].auth, 'Key abc');
        assert.strictEqual(calls[calls.length - 1].redirect, 'error');
    });

    it('HTML second-chance recovers a gallery when JSON parse is empty', async () => {
        const embed = String.raw`{\u0022id\u0022:5,\u0022media_id\u0022:\u00225\u0022,\u0022title\u0022:{\u0022english\u0022:\u0022FromHtml\u0022,\u0022japanese\u0022:\u0022\u0022,\u0022pretty\u0022:\u0022FromHtml\u0022},\u0022images\u0022:{\u0022pages\u0022:[{\u0022t\u0022:\u0022j\u0022}]},\u0022tags\u0022:[]}`;
        const html = '<html><body><script>window._gallery = JSON.parse("' + embed + '");</script></body></html>';
        const host = makeHost({
            parsing: {
                GetUrl: (id) => 'https://nhentai.net/api/v2/galleries/' + id,
                GetJsonAsync: async () => ({})
            },
            fetchImpl: async () => ({
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: { get: () => 'application/json' },
                text: async () => html
            })
        });
        const result = await resolveGalleryMetadata('5', {
            galleryMetadata: {},
            apiKey: '',
            host: host
        });
        assert.strictEqual(result.ok, true);
        assert.strictEqual(result.json.title.pretty, 'FromHtml');
    });

    it('hitomi reads galleries/{id}.js directly (the rendered page has no page list)', async () => {
        const hash = 'a8c650cf5c18d63f50bc15c4b6c26f7f8ca9a62fed49a19896c096e7c81febc4';
        const info = 'var galleryinfo = ' + JSON.stringify({ id: '4203493', title: 'Fixture', files: [{ hash: hash, hasavif: 1, name: '001.png' }] });
        const urls = [];
        let tabCalls = 0;
        const host = makeHost({
            fetchUrlFromTab: async () => { tabCalls++; return null; },
            fetchImpl: async (url, init) => {
                urls.push({ url, init });
                return { ok: true, status: 200, statusText: 'OK', headers: { get: () => 'application/javascript' }, text: async () => info };
            }
        });
        const result = await resolveGalleryMetadata('hitomi:4203493', { galleryMetadata: {}, apiKey: '', sourceTabId: 7, host });
        assert.strictEqual(result.ok, true);
        assert.strictEqual(result.json.id, '4203493');
        assert.strictEqual(result.json.site, 'hitomi');
        assert.strictEqual(result.json.images.pages.length, 1);
        assert.deepStrictEqual(urls.map(u => u.url), ['https://ltn.gold-usergeneratedcontent.net/galleries/4203493.js']);
        assert.strictEqual(urls[0].init.credentials, 'omit');
        assert.strictEqual(tabCalls, 0, 'no tab round-trip needed');
    });

    it('hitomi: a blocked gallery fails at once with a clear reason, no fallback fetches', async () => {
        const info = 'var galleryinfo = ' + JSON.stringify({ id: '4203493', title: 'Blocked', blocked: 1, files: [{ hash: 'a'.repeat(64), hasavif: 1, name: '1.png' }] });
        const urls = [];
        const host = makeHost({
            fetchImpl: async (url) => { urls.push(url); return { ok: true, status: 200, statusText: 'OK', headers: { get: () => null }, text: async () => info }; }
        });
        const result = await resolveGalleryMetadata('hitomi:4203493', { galleryMetadata: {}, apiKey: '', host });
        assert.strictEqual(result.ok, false);
        assert.strictEqual(result.status, 403);
        assert.ok(/blocked on Hitomi/.test(result.statusText));
        assert.strictEqual(urls.length, 1, 'the gallery page is not fetched as a fallback');
    });

    it('hitomi refuses metadata for a different gallery and falls through', async () => {
        const info = 'var galleryinfo = ' + JSON.stringify({ id: '999', title: 'Other', files: [{ hash: 'a'.repeat(64), hasavif: 1, name: '1.png' }] });
        const host = makeHost({
            fetchImpl: async () => ({ ok: true, status: 200, statusText: 'OK', headers: { get: () => null }, text: async () => info })
        });
        const result = await resolveGalleryMetadata('hitomi:4203493', { galleryMetadata: {}, apiKey: '', host });
        assert.strictEqual(result.ok, false, 'a mismatched id is never saved under this gallery');
    });
});

describe('runBatchDownload', () => {
    it('fails one non-gallery JSON and continues the rest of the batch', async () => {
        const host = makeHost();
        const outcome = await runBatchDownload({
            zip: {},
            allDoujinshis: { '9': 'EmptyJson', '1': 'Good' },
            finalName: 'Batch',
            downloadAtEnd: true,
            galleryMetadata: { '9': {}, '1': gallery(1, 'Good') },
            options: { useZip: 'zip', downloadSeparately: true },
            host: host
        });
        assert.strictEqual(outcome.skipped, 0);
        assert.strictEqual(outcome.records.length, 1);
        // Item 48: a history record carries the COMPOSITE key, which for a
        // default-site job is the same stored key as before ("nhentai:1").
        assert.strictEqual(outcome.records[0].id, 'nhentai:1');
        assert.strictEqual(outcome.failedGalleries.length, 1);
        // The failed id stays bare (it is what the user sees and what the retry
        // payload is keyed by) with the site beside it.
        assert.strictEqual(outcome.failedGalleries[0].id, '9');
        assert.strictEqual(outcome.failedGalleries[0].site, 'nhentai');
        assert.ok(/not gallery metadata/.test(outcome.failedGalleries[0].error));
        const summary = host.messages.find((m) => m.action === 'batchSummary');
        assert.ok(summary);
        assert.strictEqual(summary.succeeded, 1);
        assert.strictEqual(summary.failed, 1);
        assert.strictEqual(summary.total, 2);
        assert.strictEqual(summary.failedKinds.metadata, 1);
        assert.strictEqual(host.downloads.length, 1);
        assert.strictEqual(host.downloads[0].json.title.pretty, 'Good');
        assert.strictEqual(host.downloads[0].gallerySettings.archiveKey, 'nhentai:1');
    });

    it('merged ignore id-suffixes the second title instead of dropping it', async () => {
        const host = makeHost();
        const outcome = await runBatchDownload({
            zip: {},
            allDoujinshis: { '11': 'One', '22': 'Two' },
            finalName: 'Merged',
            downloadAtEnd: true,
            galleryMetadata: { '11': gallery(11, 'Test'), '22': gallery(22, 'Test') },
            options: { useZip: 'zip', downloadSeparately: false, duplicateBehaviour: 'ignore' },
            host: host
        });
        assert.strictEqual(outcome.skipped, 0);
        assert.strictEqual(outcome.clean, true);
        assert.deepStrictEqual(outcome.batchKeys, ['nhentai:11', 'nhentai:22']);
        assert.strictEqual(host.downloads.length, 2);
        assert.strictEqual(host.downloads[0].path, 'Test');
        assert.strictEqual(host.downloads[1].path, 'Test_(22)');
        assert.strictEqual(host.downloads[0].gallerySettings.archiveKey, undefined, 'a shared archive is recorded only when saved');
        assert.strictEqual(host.downloads[1].gallerySettings.archiveKey, 'batch:nhentai:11,nhentai:22');
        const summary = host.messages.find((m) => m.action === 'batchSummary');
        assert.strictEqual(summary.succeeded, 2);
        assert.strictEqual(summary.skipped, 0);
    });

    it('separate ignore counts the dropped duplicate in skipped', async () => {
        const host = makeHost();
        const outcome = await runBatchDownload({
            zip: {},
            allDoujinshis: { '11': 'One', '22': 'Two' },
            finalName: 'Sep',
            downloadAtEnd: true,
            galleryMetadata: { '11': gallery(11, 'Test'), '22': gallery(22, 'Test') },
            options: { useZip: 'zip', downloadSeparately: true, duplicateBehaviour: 'ignore' },
            host: host
        });
        assert.strictEqual(outcome.skipped, 1);
        assert.strictEqual(host.downloads.length, 1);
        const summary = host.messages.find((m) => m.action === 'batchSummary');
        assert.strictEqual(summary.succeeded, 1);
        assert.strictEqual(summary.skipped, 1);
        assert.strictEqual(summary.total, 2);
    });

    it('skips already-downloaded ids with zero downloadGallery calls', async () => {
        const host = makeHost({
            fetchImpl: async () => { throw new Error('must not fetch skipped galleries'); }
        });
        const outcome = await runBatchDownload({
            zip: {},
            allDoujinshis: { '1': 'One', '2': 'Two' },
            finalName: 'Skip',
            downloadAtEnd: true,
            galleryMetadata: { '2': gallery(2, 'Two') },
            options: {
                useZip: 'zip',
                downloadSeparately: true,
                alreadyDownloadedIds: ['1']
            },
            host: host
        });
        assert.strictEqual(outcome.skipped, 1);
        assert.strictEqual(host.downloads.length, 1);
        assert.strictEqual(host.downloads[0].json.id, 2);
        assert.strictEqual(host.messages.filter((m) => m.action === 'batchProgress').length, 1);
    });

    it('skips galleries relayed as composite site keys (item 47)', async () => {
        // historyIds() returns "site:id" keys since 3.8.0; the guard must
        // compose its bare pipeline keys to the same space.
        const host = makeHost({
            fetchImpl: async () => { throw new Error('must not fetch skipped galleries'); }
        });
        const outcome = await runBatchDownload({
            zip: {},
            allDoujinshis: { '1': 'One', '2': 'Two' },
            finalName: 'SkipComposite',
            downloadAtEnd: true,
            galleryMetadata: { '2': gallery(2, 'Two') },
            options: {
                useZip: 'zip',
                downloadSeparately: true,
                alreadyDownloadedIds: ['nhentai:1']
            },
            host: host
        });
        assert.strictEqual(outcome.skipped, 1);
        assert.strictEqual(host.downloads.length, 1);
        assert.strictEqual(host.downloads[0].json.id, 2);
    });

    it('a composite redownload override defeats the composite skip', async () => {
        const host = makeHost({
            fetchImpl: async () => { throw new Error('must not fetch skipped galleries'); }
        });
        const outcome = await runBatchDownload({
            zip: {},
            allDoujinshis: { '1': 'One', '2': 'Two' },
            finalName: 'ForceComposite',
            downloadAtEnd: true,
            galleryMetadata: { '1': gallery(1, 'One'), '2': gallery(2, 'Two') },
            options: {
                useZip: 'zip',
                downloadSeparately: true,
                alreadyDownloadedIds: ['nhentai:1'],
                redownloadIds: ['1']
            },
            host: host
        });
        assert.strictEqual(outcome.skipped, 0);
        assert.strictEqual(host.downloads.length, 2);
    });

    it('a bare redownload override composes with the JOB site (item 63)', async () => {
        // Cards on hentaifox send BARE force ids plus site:"hentaifox"; the
        // skip/force comparison must compose both sides with the job's site or
        // a confirmed fox re-download is still swallowed by the skip.
        const host = makeHost({
            fetchImpl: async () => { throw new Error('must not fetch skipped galleries'); }
        });
        const outcome = await runBatchDownload({
            zip: {},
            allDoujinshis: { '1': 'One', '2': 'Two' },
            finalName: 'FoxForce',
            downloadAtEnd: true,
            galleryMetadata: { '1': gallery(1, 'One'), '2': gallery(2, 'Two') },
            options: {
                useZip: 'zip',
                downloadSeparately: true,
                site: 'hentaifox',
                alreadyDownloadedIds: ['hentaifox:1'],
                redownloadIds: ['1']
            },
            host: host
        });
        assert.strictEqual(outcome.skipped, 0,
            'the bare force id must defeat the fox-site skip');
        assert.strictEqual(host.downloads.length, 2);
        // And without the override the same job still skips the recorded gallery.
        const host2 = makeHost({
            fetchImpl: async () => { throw new Error('must not fetch skipped galleries'); }
        });
        const outcome2 = await runBatchDownload({
            zip: {},
            allDoujinshis: { '1': 'One', '2': 'Two' },
            finalName: 'FoxSkip',
            downloadAtEnd: true,
            galleryMetadata: { '1': gallery(1, 'One'), '2': gallery(2, 'Two') },
            options: {
                useZip: 'zip',
                downloadSeparately: true,
                site: 'hentaifox',
                alreadyDownloadedIds: ['hentaifox:1']
            },
            host: host2
        });
        assert.strictEqual(outcome2.skipped, 1);
        assert.strictEqual(host2.downloads.length, 1);
        assert.strictEqual(host2.downloads[0].json.id, 2);
    });

    it('records the resolved format (not a silent zip default)', async () => {
        const host = makeHost();
        const outcome = await runBatchDownload({
            zip: {},
            allDoujinshis: { '1': 'One' },
            finalName: 'Fmt',
            downloadAtEnd: true,
            galleryMetadata: { '1': gallery(1, 'One') },
            options: { useZip: 'cbz', downloadSeparately: true, archiveMasterFolder: '' },
            host: host
        });
        assert.strictEqual(outcome.records.length, 1);
        assert.ok(outcome.records[0].filename.endsWith('.cbz'), 'record must use cbz, got ' + outcome.records[0].filename);
        assert.strictEqual(host.downloads[0].gallerySettings.useZip, 'cbz');
        const summary = host.messages.find((m) => m.action === 'batchSummary');
        assert.strictEqual(summary.retryJob.formatOverride, 'cbz');
    });

    it('does not send a summary when the job was aborted', async () => {
        const host = makeHost({
            downloadGallery: async () => { host.aborted = true; throw new Error('Download was aborted'); }
        });
        await runBatchDownload({
            zip: {},
            allDoujinshis: { '1': 'One' },
            finalName: 'Abort',
            downloadAtEnd: true,
            galleryMetadata: { '1': gallery(1, 'One') },
            options: { useZip: 'zip', downloadSeparately: true },
            host: host
        });
        assert.ok(!host.messages.some((m) => m.action === 'batchSummary'));
    });

    it('merges host message extras onto broadcasts (offscreen from/queued)', async () => {
        const host = makeHost({
            messageExtras: () => ({ from: 'offscreen', queued: 3 })
        });
        await runBatchDownload({
            zip: {},
            allDoujinshis: { '1': 'One' },
            finalName: 'Extras',
            downloadAtEnd: true,
            galleryMetadata: { '1': gallery(1, 'One') },
            options: { useZip: 'zip', downloadSeparately: true },
            host: host
        });
        const progress = host.messages.find((m) => m.action === 'batchProgress');
        const summary = host.messages.find((m) => m.action === 'batchSummary');
        assert.strictEqual(progress.from, 'offscreen');
        assert.strictEqual(progress.queued, 3);
        assert.strictEqual(summary.from, 'offscreen');
        assert.strictEqual(summary.queued, 3);
    });
});

describe('nhentai rate limits in batches', () => {
    afterEach(() => resetCancelledGalleries());
    it('stops at a metadata 429 and puts unattempted titles in the retry list', async () => {
        let requests = 0;
        const host = makeHost({
            fetchImpl: async () => { requests++; return new Response('', { status: 429, headers: { 'retry-after': '120' } }); }
        });
        const outcome = await runBatchDownload({
            zip: {}, allDoujinshis: { '1': 'One', '2': 'Two', '3': 'Three' }, finalName: 'Batch', downloadAtEnd: true,
            options: { apiKey: 'synthetic', site: 'nhentai', downloadSeparately: true, useZip: 'zip' }, host
        });
        assert.strictEqual(requests, 1);
        assert.strictEqual(outcome.rateLimited, true);
        assert.strictEqual(outcome.clean, false);
        assert.strictEqual(outcome.records.length, 0);
        assert.deepStrictEqual(outcome.failedGalleries.map(x => x.id), ['1', '2', '3']);
        assert.match(outcome.failedGalleries[1].error, /Deferred after rate limit/);
        const summary = host.messages.find(m => m.action === 'batchSummary');
        assert.deepStrictEqual([summary.succeeded, summary.failed, summary.skipped, summary.total], [0, 3, 0, 3]);
    });

    it('stops after an archive 429 while retaining completed records and unattempted retries', async () => {
        const downloads = [];
        const host = makeHost({ downloadGallery: async job => {
            downloads.push(job.json.id);
            if (job.json.id === 2) throw new NhentaiRateLimitError('Server archive request', 120000);
        } });
        const outcome = await runBatchDownload({
            zip: {}, allDoujinshis: { '1': 'One', '2': 'Two', '3': 'Three' }, finalName: 'Batch', downloadAtEnd: true,
            galleryMetadata: { '1': gallery(1, 'One'), '2': gallery(2, 'Two'), '3': gallery(3, 'Three') },
            options: { site: 'nhentai', downloadSeparately: true, useZip: 'zip', useServerArchive: true }, host
        });
        assert.deepStrictEqual(downloads, [1, 2]);
        assert.strictEqual(outcome.rateLimited, true);
        assert.deepStrictEqual(outcome.records.map(x => x.id), ['nhentai:1']);
        assert.deepStrictEqual(outcome.failedGalleries.map(x => x.id), ['2', '3']);
        const summary = host.messages.find(m => m.action === 'batchSummary');
        assert.deepStrictEqual([summary.succeeded, summary.failed, summary.skipped, summary.total], [1, 2, 0, 3]);
    });

    it('respects history, forced retries and cancellations after a rate limit', async () => {
        cancelGallery('4', 'nhentai');
        let requests = 0;
        const host = makeHost({ fetchImpl: async () => {
            requests++;
            return new Response('', { status: 429, headers: { 'retry-after': '120' } });
        } });
        const outcome = await runBatchDownload({
            zip: {}, allDoujinshis: { '1': 'One', '2': 'Two', '3': 'Three', '4': 'Four' },
            finalName: 'Batch', downloadAtEnd: true,
            options: { site: 'nhentai', apiKey: 'synthetic', downloadSeparately: true, useZip: 'zip',
                alreadyDownloadedIds: ['nhentai:2', 'nhentai:3'], redownloadIds: ['3'] }, host
        });
        assert.strictEqual(requests, 1);
        assert.strictEqual(outcome.skipped, 1);
        assert.deepStrictEqual(outcome.failedGalleries.map(x => x.id), ['1', '3', '4']);
        assert.match(outcome.failedGalleries[1].error, /Deferred after rate limit/);
        assert.match(outcome.failedGalleries[2].error, /aborted/i);
        assert.strictEqual(isGalleryCancelled('4', 'nhentai'), false, 'the stopped batch consumes its cancellation');
        const retry = makeHost();
        const retried = await runBatchDownload({
            zip: {}, allDoujinshis: { '4': 'Four' }, finalName: 'Retry', downloadAtEnd: true,
            galleryMetadata: { '4': gallery(4, 'Four') },
            options: { site: 'nhentai', downloadSeparately: true, useZip: 'zip' }, host: retry
        });
        assert.strictEqual(retry.downloads.length, 1);
        assert.deepStrictEqual(retried.failedGalleries, []);
    });

    it('never records a partial merged batch after a metadata rate limit', async () => {
        let requests = 0;
        const host = makeHost({ fetchImpl: async () => {
            requests++;
            return new Response('', { status: 429, headers: { 'retry-after': '120' } });
        } });
        const outcome = await runBatchDownload({
            zip: {}, allDoujinshis: { '1': 'One', '2': 'Two', '3': 'Three' },
            finalName: 'Merged', downloadAtEnd: true, galleryMetadata: { '1': gallery(1, 'One') },
            options: { site: 'nhentai', apiKey: 'synthetic', downloadSeparately: false, useZip: 'zip' }, host
        });
        assert.strictEqual(requests, 1);
        assert.strictEqual(host.downloads.length, 1);
        assert.strictEqual(host.downloads[0].zipName, null, 'partial merged contents are not saved');
        assert.strictEqual(outcome.rateLimited, true);
        assert.strictEqual(outcome.clean, false);
        assert.deepStrictEqual(outcome.failedGalleries.map(x => x.id), ['2', '3']);
        assert.deepStrictEqual(historyRecords(outcome, { effectiveSeparate: false, format: 'zip', finalName: 'Merged', archiveMasterFolder: '' }), []);
    });

    it('does not record a merged paged batch when a later listing returns 429', async () => {
        const listings = [];
        const host = makeHost({ fetchImpl: async url => {
            if (String(url).includes('/search')) {
                listings.push(String(url));
                if (String(url).includes('page=2')) return new Response('', { status: 429, headers: { 'retry-after': '120' } });
                return new Response('<a href="/g/11/1/"><div class="caption">One</div></a>', { status: 200 });
            }
            return new Response(JSON.stringify(gallery(11, 'One')), { status: 200, headers: { 'content-type': 'application/json' } });
        } });
        const outcome = await runPagedBatchDownload({
            allDoujinshis: {}, pagesArr: [1, 2, 3], path: 'Merged pages', url: 'https://nhentai.net/search/?q=test',
            options: { site: 'nhentai', downloadSeparately: false, useZip: 'zip' }, host
        });
        assert.strictEqual(listings.length, 2);
        assert.strictEqual(host.downloads.length, 1);
        assert.strictEqual(host.downloads[0].zipName, null);
        assert.strictEqual(outcome.rateLimited, true);
        assert.strictEqual(outcome.clean, false);
        assert.deepStrictEqual(outcome.records, []);
    });

    it('stops a paged job cancelled while fetching instead of requesting later pages', async () => {
        const controller = new AbortController();
        let requests = 0;
        const host = makeHost({
            getAbortSignal: () => controller.signal,
            fetchImpl: async () => {
                requests++;
                controller.abort();
                host.aborted = true;
                throw new DOMException('Cancelled', 'AbortError');
            }
        });
        const outcome = await runPagedBatchDownload({
            allDoujinshis: {}, pagesArr: [1, 2, 3], path: 'Pages', url: 'https://nhentai.net/search/?q=test',
            options: { site: 'nhentai', downloadSeparately: false, useZip: 'zip' }, host
        });
        assert.strictEqual(requests, 1);
        assert.strictEqual(outcome.clean, false);
        assert.deepStrictEqual(outcome.records, []);
    });

    it('does not fall back or continue paged work when a tab fetch is cancelled', async () => {
        const controller = new AbortController();
        let tabCalls = 0;
        let fallbackCalls = 0;
        const host = makeHost({
            getAbortSignal: () => controller.signal,
            fetchUrlFromTab: async () => { tabCalls++; controller.abort(); return null; },
            fetchImpl: async () => { fallbackCalls++; throw new Error('must not run'); }
        });
        const outcome = await runPagedBatchDownload({
            allDoujinshis: {}, pagesArr: [1, 2], path: 'Pages', url: 'https://nhentai.net/search/?q=test', sourceTabId: 4,
            options: { site: 'nhentai', downloadSeparately: true, useZip: 'zip' }, host
        });
        assert.strictEqual(tabCalls, 1);
        assert.strictEqual(fallbackCalls, 0);
        assert.strictEqual(outcome.clean, false);
        assert.deepStrictEqual(outcome.records, []);
    });

    it('does not record a gallery or report a summary when the job aborts at completion', async () => {
        for (const separate of [true, false]) {
            const controller = new AbortController();
            let downloads = 0;
            const host = makeHost({
                getAbortSignal: () => controller.signal,
                downloadGallery: async () => { downloads++; controller.abort(); }
            });
            const outcome = await runBatchDownload({
                zip: {}, allDoujinshis: { '1': 'One', '2': 'Two' }, finalName: 'Batch', downloadAtEnd: true,
                galleryMetadata: { '1': gallery(1, 'One'), '2': gallery(2, 'Two') },
                options: { site: 'nhentai', downloadSeparately: separate, useZip: 'zip' }, host
            });
            assert.strictEqual(downloads, 1);
            assert.strictEqual(outcome.clean, false);
            assert.deepStrictEqual(outcome.records, []);
            assert.deepStrictEqual(outcome.batchKeys, []);
            assert.strictEqual(host.messages.some(m => m.action === 'batchSummary'), false);
        }
    });

    it('does not fetch subsequent listing pages after a listing or archive rate limit', async () => {
        for (const stage of ['listing', 'archive']) {
            const calls = [];
            const host = makeHost({
                fetchImpl: async (url) => {
                    calls.push(String(url));
                    if (String(url).includes('/search')) {
                        if (stage === 'listing') return new Response('', { status: 429, headers: { 'retry-after': '120' } });
                        return new Response('<a href="/g/11/1/"><div class="caption">One</div></a>', { status: 200 });
                    }
                    return new Response(JSON.stringify(gallery(11, 'One')), { status: 200, headers: { 'content-type': 'application/json' } });
                },
                downloadGallery: async () => { throw new NhentaiRateLimitError('Server archive request', 120000); }
            });
            const outcome = await runPagedBatchDownload({
                allDoujinshis: {}, pagesArr: [1, 2], path: 'Pages', url: 'https://nhentai.net/search/?q=test',
                options: { useZip: 'zip', downloadSeparately: true, site: 'nhentai' }, host
            });
            assert.strictEqual(outcome.rateLimited, true, stage);
            assert.strictEqual(outcome.clean, false);
            assert.strictEqual(calls.filter(url => url.includes('/search')).length, 1, stage);
            assert.ok(host.errors.some(e => /not processed/i.test(e)), stage);
        }
    });
});

describe('runPagedBatchDownload', () => {
    it('parses listing HTML and downloads every card', async () => {
        const host = makeHost({
            fetchImpl: async (url) => {
                const page = /page=([0-9]+)/.exec(String(url));
                const n = page ? page[1] : '1';
                const id = n === '1' ? '11' : '22';
                const title = n === '1' ? 'One' : 'Two';
                return {
                    ok: true,
                    status: 200,
                    text: async () => '<a href="/g/' + id + '/1/"><div class="caption">' + title + '</div></a>'
                };
            }
        });
        // Metadata for the cards parsed out of the listing.
        const originalDownload = host.downloadGallery;
        host.downloadGallery = async (job) => originalDownload(job);
        // Galleries are resolved via fetchImpl too if listing parse yields ids
        // without galleryMetadata. Stub metadata fetch after listing HTML.
        const listing = host.fetchImpl;
        host.fetchImpl = async (url, init) => {
            if (String(url).indexOf('/search') !== -1) return listing(url, init);
            const idMatch = /galleries\/([0-9]+)/.exec(String(url));
            const id = idMatch ? idMatch[1] : '0';
            return {
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: { get: () => 'application/json' },
                text: async () => JSON.stringify(gallery(id, id === '11' ? 'One' : 'Two'))
            };
        };
        const outcome = await runPagedBatchDownload({
            allDoujinshis: {},
            pagesArr: [1, 2],
            path: 'Pages',
            url: 'https://nhentai.net/search/?q=test',
            options: { useZip: 'zip', downloadSeparately: true, downloadName: '{pretty}' },
            host: host
        });
        assert.strictEqual(host.downloads.length, 2);
        assert.strictEqual(outcome.records.length, 2);
        assert.strictEqual(outcome.clean, true);
        assert.deepStrictEqual(outcome.failedGalleries, []);
    });

    it('aggregates failedGalleries across listing pages', async () => {
        const host = makeHost();
        const listing = async (url) => {
            const page = /page=([0-9]+)/.exec(String(url));
            const n = page ? page[1] : '1';
            const id = n === '1' ? '11' : '99';
            const title = n === '1' ? 'Good' : 'Bad';
            return {
                ok: true,
                status: 200,
                text: async () => '<a href="/g/' + id + '/1/"><div class="caption">' + title + '</div></a>'
            };
        };
        host.fetchImpl = async (url, init) => {
            if (String(url).indexOf('/search') !== -1) return listing(url, init);
            const idMatch = /galleries\/([0-9]+)/.exec(String(url));
            const id = idMatch ? idMatch[1] : '0';
            if (id === '99') {
                return {
                    ok: true,
                    status: 200,
                    statusText: 'OK',
                    headers: { get: () => 'application/json' },
                    text: async () => '{}'
                };
            }
            return {
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: { get: () => 'application/json' },
                text: async () => JSON.stringify(gallery(id, 'Good'))
            };
        };
        const outcome = await runPagedBatchDownload({
            allDoujinshis: {},
            pagesArr: [1, 2],
            path: 'Pages',
            url: 'https://nhentai.net/search/?q=test',
            options: { useZip: 'zip', downloadSeparately: true, downloadName: '{pretty}' },
            host: host
        });
        assert.strictEqual(host.downloads.length, 1);
        assert.strictEqual(outcome.records.length, 1);
        assert.strictEqual(outcome.failedGalleries.length, 1);
        assert.strictEqual(outcome.failedGalleries[0].id, '99');
        assert.ok(/not gallery metadata/.test(outcome.failedGalleries[0].error));
    });

    it('composes the paged-walk history guard with the JOB site (item 71)', async () => {
        // The paged walk (the panel's range block) is reachable for the default
        // site only today — getGalleries is nhentai-only — so a wrong identity
        // here would be latent, not live. Pin it anyway: the skip guard must
        // compose the job's site, so a "hitomi" walk can never be masked by a
        // same-numbered default-site record, and a bare recorded id must never
        // mask a non-default gallery.
        const listing = '<a href="/g/11/1/"><div class="caption">One</div></a>';
        const listingHost = () => makeHost({
            fetchImpl: async () => ({
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: { get: () => 'text/html' },
                text: async () => listing
            })
        });
        const composite = listingHost();
        const skippedOutcome = await runPagedBatchDownload({
            allDoujinshis: {},
            pagesArr: [1],
            path: 'Pages',
            url: 'https://hitomi.la/search.html?q=test',
            options: {
                useZip: 'zip',
                downloadSeparately: true,
                site: 'hitomi',
                alreadyDownloadedIds: ['hitomi:11']
            },
            host: composite
        });
        assert.strictEqual(skippedOutcome.skipped, 1, 'a hitomi:<id> record skips that hitomi gallery');
        assert.strictEqual(composite.downloads.length, 0);

        const bare = listingHost();
        const bareOutcome = await runPagedBatchDownload({
            allDoujinshis: {},
            pagesArr: [1],
            path: 'Pages',
            url: 'https://hitomi.la/search.html?q=test',
            options: {
                useZip: 'zip',
                downloadSeparately: true,
                site: 'hitomi',
                alreadyDownloadedIds: ['11']
            },
            host: bare
        });
        assert.strictEqual(bareOutcome.skipped, 0,
            'a bare default-site record must not skip a hitomi gallery');
    });
});

// Backlog item 33: the format a job RESOLVES to must be the same value the
// Downloader is told, the value the history record is written with and the
// value a retry re-sends. Before this was one decision made in three places
// from three inputs, so a caller that omits the per-job override could get a
// record saying ".zip" for a ".cbz"/".pdf"/raw artifact - which breaks
// verify-before-skip into a permanent re-download loop.
describe('job format contract (item 33)', () => {
    const CASES = [
        { sent: 'zip', resolved: 'zip', recordSuffix: '.zip' },
        { sent: 'cbz', resolved: 'cbz', recordSuffix: '.cbz' },
        { sent: 'pdf', resolved: 'pdf', recordSuffix: '.pdf' },
        { sent: 'raw', resolved: 'raw', recordSuffix: '/001.jpg' },
        // A stored setting left over from before PDF replaced the folder mode.
        { sent: 'folder', resolved: 'pdf', recordSuffix: '.pdf' },
        // A caller that sends no format at all: still ONE decision, and the
        // Downloader is told it instead of being left to guess.
        { sent: undefined, resolved: 'zip', recordSuffix: '.zip' }
    ];

    for (const testCase of CASES) {
        const label = testCase.sent === undefined ? 'no format sent' : 'format "' + testCase.sent + '"';
        it('record, Downloader settings and retry job all agree for ' + label, async () => {
            const host = makeHost();
            const outcome = await runBatchDownload({
                zip: {},
                allDoujinshis: { '1': 'One' },
                finalName: 'Contract',
                downloadAtEnd: true,
                galleryMetadata: { '1': gallery(1, 'One') },
                options: { useZip: testCase.sent, downloadSeparately: true, downloadName: '{pretty}', archiveMasterFolder: '' },
                host: host
            });

            assert.strictEqual(host.downloads.length, 1);
            // The Downloader receives the already-resolved format, so it never
            // normalizes a second time and can never disagree with the record.
            assert.strictEqual(host.downloads[0].gallerySettings.useZip, testCase.resolved,
                'the Downloader must be told the resolved format');

            assert.strictEqual(outcome.records.length, 1);
            assert.ok(outcome.records[0].filename.endsWith(testCase.recordSuffix),
                'record must use the resolved format, got ' + outcome.records[0].filename);

            const summary = host.messages.find((m) => m.action === 'batchSummary');
            assert.ok(summary, 'a batch summary must be sent');
            assert.strictEqual(summary.retryJob.formatOverride, testCase.resolved,
                'a retry must re-send the same format the job actually used');
        });
    }

    it('never hands a raw value the Downloader would re-normalize differently', async () => {
        const host = makeHost();
        await runBatchDownload({
            zip: {},
            allDoujinshis: { '1': 'One' },
            finalName: 'Legacy',
            downloadAtEnd: true,
            galleryMetadata: { '1': gallery(1, 'One') },
            options: { useZip: 'folder', downloadSeparately: true, archiveMasterFolder: '' },
            host: host
        });
        assert.strictEqual(host.downloads[0].gallerySettings.useZip, 'pdf');
        assert.strictEqual(host.downloads[0].gallerySettings.useZip.indexOf('folder'), -1,
            'the retired folder value must not survive into the Downloader settings');
    });
});

// ---------------------------------------------------------------------------
// Item 48: one download job per site
//
// A job payload carries ONE site (`BatchJobOptions.site`). Everything that
// touches a persistent store inside the pipeline must therefore compose the
// composite key with that site, while file names and `{id}` tokens keep using
// the bare id the user recognises. These tests pin both halves, because only
// the combination makes a non-nhentai queue row downloadable:
//   * the right adapter resolves the metadata (not the nhentai route),
//   * the history/bookmark key is "hitomi:1234" and never "nhentai:1234",
//   * the artifact name is still built from the bare id.
// ---------------------------------------------------------------------------

function hitomiPage(id, title) {
    // The `var galleryinfo = {...}` document the adapter's extractor reads
    // (src/parsing/hitomiHtml.ts): files[] with hash + name per page. Live it
    // is served as galleries/{id}.js; the extractor also finds it inside HTML.
    const info = {
        id: Number(id),
        title: title,
        files: [{ hash: 'f'.repeat(64), name: '01.webp', haswebp: 1, width: 100, height: 200 }]
    };
    return '<html><body><script>var galleryinfo = ' + JSON.stringify(info) + ';</script></body></html>';
}

describe('item 48 — a per-site job', () => {
    const HITOMI_ID = '60001';

    function hitomiHost(overrides) {
        return makeHost(Object.assign({
            fetchImpl: async (url) => {
                if (String(url).indexOf('hitomi.la/galleries/' + HITOMI_ID) !== -1) {
                    return {
                        ok: true,
                        status: 200,
                        statusText: 'OK',
                        headers: { get: () => 'text/html' },
                        text: async () => hitomiPage(HITOMI_ID, 'Hitomi Title')
                    };
                }
                return { ok: false, status: 404, statusText: 'not found', headers: { get: () => null }, text: async () => '' };
            }
        }, overrides || {}));
    }

    it('resolves metadata through the job site\'s adapter, not the nhentai route', async () => {
        const host = hitomiHost();
        const outcome = await runBatchDownload({
            zip: {},
            allDoujinshis: { [HITOMI_ID]: 'Hitomi Title' },
            finalName: 'SiteJob',
            downloadAtEnd: true,
            galleryMetadata: {},
            options: { useZip: 'zip', downloadSeparately: true, site: 'hitomi' },
            host: host
        });
        assert.strictEqual(outcome.failedGalleries.length, 0, JSON.stringify(host.errors));
        assert.strictEqual(host.downloads.length, 1);
        const json = host.downloads[0].json;
        assert.strictEqual(json.site, 'hitomi', 'the resolved gallery must carry its site for the Downloader');
        assert.strictEqual(json.title.pretty, 'Hitomi Title');
        assert.strictEqual(outcome.records[0].id, 'hitomi:' + HITOMI_ID,
            'the history record is filed under the hitomi key, not nhentai:<id>');
    });

    it('keeps the artifact name on the bare id', async () => {
        const host = hitomiHost();
        await runBatchDownload({
            zip: {},
            allDoujinshis: { [HITOMI_ID]: 'Hitomi Title' },
            finalName: 'SiteJob',
            downloadAtEnd: true,
            galleryMetadata: {},
            options: { useZip: 'cbz', downloadSeparately: true, site: 'hitomi', downloadName: '{pretty} - {id}' },
            host: host
        });
        // cleanName() replaces spaces for the on-disk path, so compare that.
        assert.strictEqual(host.downloads[0].path, 'Hitomi_Title_-_' + HITOMI_ID,
            'a {id} token must print the gallery id, never "hitomi:1234"');
    });

    it('never skip-checks a hitomi row against an nhentai record (and vice versa)', async () => {
        // Same numeric id on two sites: the store keys must not collide.
        const crossSite = hitomiHost();
        const notSkipped = await runBatchDownload({
            zip: {},
            allDoujinshis: { [HITOMI_ID]: 'Hitomi Title' },
            finalName: 'CrossSite',
            downloadAtEnd: true,
            galleryMetadata: {},
            options: { useZip: 'zip', downloadSeparately: true, site: 'hitomi', alreadyDownloadedIds: ['nhentai:' + HITOMI_ID] },
            host: crossSite
        });
        assert.strictEqual(notSkipped.skipped, 0, 'an nhentai record must not skip a hitomi gallery');
        assert.strictEqual(crossSite.downloads.length, 1);

        const sameSite = hitomiHost({ fetchImpl: async () => { throw new Error('must not fetch a skipped gallery'); } });
        const skipped = await runBatchDownload({
            zip: {},
            allDoujinshis: { [HITOMI_ID]: 'Hitomi Title' },
            finalName: 'SameSite',
            downloadAtEnd: true,
            galleryMetadata: {},
            options: { useZip: 'zip', downloadSeparately: true, site: 'hitomi', alreadyDownloadedIds: ['hitomi:' + HITOMI_ID] },
            host: sameSite
        });
        assert.strictEqual(skipped.skipped, 1, 'the hitomi record is the one that skips it');
    });

    it('reads a recorded bare id as the DEFAULT site, never as this job\'s site (item 71)', async () => {
        // Legacy (pre-3.8.0) history entries are bare ids, and they mean
        // nhentai. Composing them with the job's site made an old record mask
        // a same-numbered gallery on another site - the exact collision the
        // composite keys exist to prevent, on the live per-site job path.
        const host = hitomiHost();
        const legacy = await runBatchDownload({
            zip: {},
            allDoujinshis: { [HITOMI_ID]: 'Hitomi Title' },
            finalName: 'LegacyBare',
            downloadAtEnd: true,
            galleryMetadata: {},
            options: { useZip: 'zip', downloadSeparately: true, site: 'hitomi', alreadyDownloadedIds: [HITOMI_ID] },
            host: host
        });
        assert.strictEqual(legacy.skipped, 0, 'a bare (nhentai) record must not skip a hitomi gallery');
        assert.strictEqual(host.downloads.length, 1);

        const defaultSite = hitomiHost({ fetchImpl: async () => { throw new Error('must not fetch a skipped gallery'); } });
        const skipped = await runBatchDownload({
            zip: {},
            allDoujinshis: { [HITOMI_ID]: 'Default Title' },
            finalName: 'DefaultBare',
            downloadAtEnd: true,
            galleryMetadata: {},
            options: { useZip: 'zip', downloadSeparately: true, alreadyDownloadedIds: [HITOMI_ID] },
            host: defaultSite
        });
        assert.strictEqual(skipped.skipped, 1, 'the same bare record still skips the default-site gallery');
    });

    it('names the failure with its site, and the retry job remembers it', async () => {
        const host = hitomiHost({
            fetchImpl: async () => ({ ok: false, status: 503, statusText: 'busy', headers: { get: () => 'text/html' }, text: async () => '' })
        });
        await runBatchDownload({
            zip: {},
            allDoujinshis: { [HITOMI_ID]: 'Hitomi Title' },
            finalName: 'FailJob',
            downloadAtEnd: true,
            galleryMetadata: {},
            options: { useZip: 'zip', downloadSeparately: true, site: 'hitomi' },
            host: host
        });
        const summary = host.messages.find((m) => m.action === 'batchSummary');
        assert.strictEqual(summary.failedGalleries.length, 1);
        assert.strictEqual(summary.failedGalleries[0].id, HITOMI_ID, 'the user-facing id stays bare');
        assert.strictEqual(summary.failedGalleries[0].site, 'hitomi', 'the failure carries its site');
        assert.strictEqual(summary.retryJob.site, 'hitomi', 'a retry must come back to the same site');
    });

    it('writes no site field for a default-site job, so nhentai payloads are unchanged', async () => {
        const host = makeHost({
            fetchImpl: async () => ({ ok: false, status: 503, statusText: 'busy', headers: { get: () => 'text/html' }, text: async () => '' })
        });
        await runBatchDownload({
            zip: {},
            allDoujinshis: { '9': 'Nine' },
            finalName: 'DefaultJob',
            downloadAtEnd: true,
            galleryMetadata: {},
            options: { useZip: 'zip', downloadSeparately: true },
            host: host
        });
        const summary = host.messages.find((m) => m.action === 'batchSummary');
        assert.strictEqual(summary.retryJob.site, undefined);
        assert.strictEqual(summary.failedGalleries[0].site, 'nhentai', 'the effective site is still reported');
        const explicit = buildRetryJob(3, { useZip: 'zip', site: 'nhentai' });
        assert.strictEqual(explicit.site, undefined);
    });

    it('resolveGalleryMetadata takes the job site for a bare key and the key itself for a composite one', async () => {
        const calls = [];
        const host = makeHost({
            fetchImpl: async (url) => {
                calls.push(String(url));
                return { ok: true, status: 200, statusText: 'OK', headers: { get: () => 'text/html' }, text: async () => hitomiPage('70007', 'Bare') };
            }
        });
        const bare = await resolveGalleryMetadata('70007', { galleryMetadata: {}, apiKey: '', host: host, site: 'hitomi' });
        assert.strictEqual(bare.ok, true);
        assert.strictEqual(calls[0], 'https://ltn.gold-usergeneratedcontent.net/galleries/70007.js',
            'a bare key with a job site must use that site\'s adapter URL');
        assert.strictEqual(bare.json.site, 'hitomi');

        calls.length = 0;
        const composite = await resolveGalleryMetadata('hitomi:70007', { galleryMetadata: {}, apiKey: '', host: host, site: 'nhentai' });
        assert.strictEqual(composite.ok, true);
        assert.strictEqual(calls[0], 'https://ltn.gold-usergeneratedcontent.net/galleries/70007.js',
            'a composite key wins over a contradicting job site');
    });

    describe('item 45 — cancelGallery', () => {
        beforeEach(() => {
            resetCancelledGalleries();
        });

        it('cancelGallery records cancelled key and checks both bare and composite', () => {
            assert.strictEqual(isGalleryCancelled('12345'), false);
            cancelGallery('12345', 'nhentai');
            assert.strictEqual(isGalleryCancelled('12345'), true);
            assert.strictEqual(isGalleryCancelled('12345', 'nhentai'), true);
            resetCancelledGalleries();
            assert.strictEqual(isGalleryCancelled('12345'), false);
        });

        it('skips a pre-cancelled gallery and continues the batch', async () => {
            cancelGallery('2');
            const host = makeHost();
            const outcome = await runBatchDownload({
                zip: {},
                allDoujinshis: { '1': 'One', '2': 'Two', '3': 'Three' },
                finalName: 'Batch',
                downloadAtEnd: true,
                galleryMetadata: {
                    '1': gallery(1, 'One'),
                    '2': gallery(2, 'Two'),
                    '3': gallery(3, 'Three')
                },
                options: { useZip: 'zip', downloadSeparately: true },
                host: host
            });

            assert.strictEqual(host.downloads.length, 2);
            assert.strictEqual(host.downloads[0].displayName, 'One');
            assert.strictEqual(host.downloads[1].displayName, 'Three');
            assert.strictEqual(outcome.failedGalleries.length, 1);
            assert.strictEqual(outcome.failedGalleries[0].id, '2');
            assert.strictEqual(outcome.failedGalleries[0].error, 'Download was aborted');
        });

        it('a cancel on one site never cancels the same id on another (PR #48 review)', () => {
            // Composite keys are the identity contract (item 47/48): the same
            // number on two sites is two different galleries. A bare-id mark
            // would let cancelling the hitomi row silently kill an in-flight
            // nhentai batch entry with the same number.
            cancelGallery('12345', 'hitomi');
            assert.strictEqual(isGalleryCancelled('12345', 'hitomi'), true);
            assert.strictEqual(isGalleryCancelled('12345', 'nhentai'), false,
                'the nhentai gallery with the same number must not be cancelled');
            assert.strictEqual(isGalleryCancelled('12345'), false,
                'a bare check means the DEFAULT site and must not match a hitomi cancel');
        });

        it('skipping consumes the cancel mark, so the next job re-downloads it (PR #48 review)', async () => {
            // The cancel belonged to ONE job. A mark that survives it makes the
            // gallery undownloadable for the lifetime of the document/worker -
            // the row's Retry and "Retry failed" would fail instantly forever.
            cancelGallery('2');
            const host = makeHost();
            const first = await runBatchDownload({
                zip: {},
                allDoujinshis: { '2': 'Two' },
                finalName: 'Batch',
                downloadAtEnd: true,
                galleryMetadata: { '2': gallery(2, 'Two') },
                options: { useZip: 'zip', downloadSeparately: true },
                host: host
            });
            assert.strictEqual(first.failedGalleries.length, 1, 'the first job skips the cancelled gallery');
            assert.strictEqual(isGalleryCancelled('2', 'nhentai'), false,
                'the skip must consume the mark instead of keeping it forever');

            const retryHost = makeHost();
            const second = await runBatchDownload({
                zip: {},
                allDoujinshis: { '2': 'Two' },
                finalName: 'Batch',
                downloadAtEnd: true,
                galleryMetadata: { '2': gallery(2, 'Two') },
                options: { useZip: 'zip', downloadSeparately: true },
                host: retryHost
            });
            assert.strictEqual(retryHost.downloads.length, 1,
                'the retry job downloads the previously cancelled gallery');
            assert.strictEqual(second.failedGalleries.length, 0);
        });
    });
});

describe('batch regressions: naming and archive provenance', () => {
    it('terminates when the generated duplicate name and first suffix already exist', async () => {
        for (const separate of [true, false]) {
            const host = makeHost();
            const outcome = await runBatchDownload({
                zip: {},
                allDoujinshis: { '11': 'One', '22': 'Two', '33': 'Three', '44': 'Four' },
                finalName: 'Batch', downloadAtEnd: true,
                galleryMetadata: {
                    '11': gallery(11, 'Test'),
                    '22': gallery(22, 'Test (44)'),
                    '33': gallery(33, 'Test (44) (2)'),
                    '44': gallery(44, 'Test')
                },
                options: { useZip: 'zip', downloadSeparately: separate, duplicateBehaviour: 'rename' },
                host
            });
            assert.strictEqual(host.downloads.length, 4);
            assert.deepStrictEqual(host.downloads.map((job) => job.path), [
                'Test', 'Test_(44)', 'Test_(44)_(2)', 'Test_(44)_(3)'
            ]);
            assert.strictEqual(outcome.failedGalleries.length, 0);
        }
    });

    it('passes independent per-gallery identity only for explicit, non-conflicting jobs', async () => {
        const cases = [
            { key: '42', site: 'nhentai', expected: { site: 'nhentai', id: '42' } },
            { key: 'nhentai:42', site: undefined, expected: { site: 'nhentai', id: '42' } },
            { key: '42', site: undefined, expected: null },
            { key: '42', site: 'hitomi', expected: null },
            { key: 'nhentai:42', site: 'hitomi', expected: null }
        ];
        for (const c of cases) {
            const host = makeHost();
            await runBatchDownload({
                zip: {}, allDoujinshis: { [c.key]: 'Fixture' }, finalName: 'Batch', downloadAtEnd: true,
                galleryMetadata: { '42': gallery(42, 'Fixture') },
                options: { useZip: 'zip', downloadSeparately: true, site: c.site, useServerArchive: true },
                host
            });
            assert.strictEqual(host.downloads.length, 1);
            assert.deepStrictEqual(host.downloads[0].gallerySettings.archiveIdentity, c.expected, c.key + '/' + c.site);
        }
    });
});
