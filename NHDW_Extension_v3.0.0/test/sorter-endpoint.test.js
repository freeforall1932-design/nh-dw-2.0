// Unit tests for src/library/sorterEndpoint.ts: URL normalization, the
// LibrarySorter identity probe, classify JSON, Mihon sort dry-run (JSON plan)
// vs. backup bytes (headers, never a JSON-as-success), the review queue,
// review-answer validation, and request timeouts. No network: fake fetches.
const assert = require('assert');
const {
    normalizeSorterUrl, probeSorter, classifyImage, sortMihonBackup,
    fetchReviewQueue, submitReviewAnswers, validateReviewAnswers, fetchSorterDoctor,
} = require('../build/test/library/sorterEndpoint.js');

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
    result: 'LibrarySorter', slot: 'library-sorter', version: '1.0.0',
    endpoint: 'https://kobold.example', vision: true, model: 'Qwen3-VL-8B',
    review_category: 'Needs review',
    rules: { kind: 'mihon', buckets: ['Doujin', 'Manga'], default_bucket: 'Manga' },
    capabilities: {
        sort_mihon_backup: true, classify_image: true, review_answers: true,
        media_review: false, second_opinion: false, media_folder_sort: false, upscale: false,
    },
};

describe('sorterEndpoint', () => {
    it('normalizeSorterUrl accepts https and localhost, trims trailing slashes', () => {
        assert.strictEqual(normalizeSorterUrl('https://sorter.example/'), 'https://sorter.example');
        assert.strictEqual(normalizeSorterUrl('http://localhost:5013/'), 'http://localhost:5013');
        assert.strictEqual(normalizeSorterUrl(''), '');
    });

    it('normalizeSorterUrl rejects plain http, credentials, query and fragments', () => {
        assert.throws(() => normalizeSorterUrl('http://sorter.example'), /HTTPS/);
        assert.throws(() => normalizeSorterUrl('https://user:pass@sorter.example'), /credentials/);
        assert.throws(() => normalizeSorterUrl('https://sorter.example/?x=1'), /query/);
        assert.throws(() => normalizeSorterUrl('not a url'), /valid Sorter URL/);
    });

    it('probeSorter accepts a compatible LibrarySorter response and sends the token header', async () => {
        let seenInit = null;
        const fetchImpl = async (url, init) => {
            seenInit = init;
            assert.strictEqual(url, 'https://sorter.example/api/extra/version');
            return jsonResponse(HEALTH);
        };
        const info = await probeSorter('https://sorter.example', 'secret', fetchImpl);
        assert.strictEqual(info.slot, 'library-sorter');
        assert.strictEqual(info.vision, true);
        assert.strictEqual(info.classifyImage, true);
        assert.strictEqual(info.mediaFolderSort, false);
        assert.strictEqual(info.upscale, false);
        assert.strictEqual(info.reviewCategory, 'Needs review');
        assert.deepStrictEqual(info.buckets, ['Doujin', 'Manga']);
        assert.strictEqual(seenInit.headers['X-Library-Sorter-Token'], 'secret');
        assert.ok(seenInit.signal, 'requests must carry an abort signal (timeout)');
    });

    it('probeSorter rejects a foreign endpoint (e.g. the upscale slot)', async () => {
        const fetchImpl = async () => jsonResponse({ result: 'MangaPictureUpscale', slot: 'manga-picture-upscale', version: '0.1.0' });
        await assert.rejects(probeSorter('https://sorter.example', '', fetchImpl), /not a compatible Library Sorter slot/);
    });

    it('probeSorter times out against a server that never answers', async () => {
        await assert.rejects(probeSorter('https://sorter.example', '', hangingFetch, 25), /timed out/);
    });

    it('classifyImage posts the image and normalizes the decision JSON', async () => {
        const fetchImpl = async (url, init) => {
            assert.strictEqual(url, 'https://sorter.example/api/classify');
            assert.ok(init.body.get('file'), 'the image part must be present');
            return jsonResponse({
                bucket: 'Objects', source: 'rule+2nd', confidence: 0.85,
                why: 'three faces visible', needs_review: false, question: '',
                labels: { subject: 'object', tags: ['bezel'] },
            });
        };
        const out = await classifyImage('https://sorter.example', new Blob(['img']), {}, '', fetchImpl);
        assert.strictEqual(out.bucket, 'Objects');
        assert.strictEqual(out.confidence, 0.85);
        assert.deepStrictEqual(out.labels.tags, ['bezel']);
    });

    it('sortMihonBackup dry-run returns the JSON plan (buckets, review questions)', async () => {
        const fetchImpl = async (url, init) => {
            assert.strictEqual(url, 'https://sorter.example/api/sort/mihon');
            assert.strictEqual(init.body.get('dry_run'), '1');
            assert.strictEqual(init.body.get('mode'), 'offline');
            return jsonResponse({
                entries: 3, buckets: { Manga: 2, Doujin: 1 }, review: 1, dry_run: true,
                questions: [{
                    key: '1:abc#3', title: 'Some Title', bucket: 'Doujin',
                    question: 'Keep this in Doujin?', confidence: 0.55,
                    candidates: [{ bucket: 'Manga', p: 0.58, why: 'runner-up reading' }],
                }],
                rules: ['Doujin', 'Manga'],
            });
        };
        const out = await sortMihonBackup('https://sorter.example', new Blob(['tachibk']), { mode: 'offline', dryRun: true }, '', fetchImpl);
        assert.strictEqual(out.kind, 'plan');
        assert.strictEqual(out.summary.review, 1);
        assert.strictEqual(out.summary.questions[0].question, 'Keep this in Doujin?');
        assert.strictEqual(out.summary.questions[0].candidates[0].bucket, 'Manga');
    });

    it('sortMihonBackup without dry-run returns backup bytes + sorter headers', async () => {
        const fetchImpl = async () => new Response(new Blob(['sorted-bytes']), {
            status: 200,
            headers: {
                'Content-Type': 'application/octet-stream',
                'X-Sorter-Buckets': 'Doujin,Manga', 'X-Sorter-Review': '1', 'X-Sorter-Job': 'digest42',
            },
        });
        const out = await sortMihonBackup('https://sorter.example', new Blob(['tachibk']), {}, '', fetchImpl);
        assert.strictEqual(out.kind, 'backup');
        assert.strictEqual(await out.blob.text(), 'sorted-bytes');
        assert.strictEqual(out.reviewHeader, '1');
        assert.strictEqual(out.jobHeader, 'digest42');
    });

    it('sortMihonBackup refuses a JSON body when backup bytes were expected', async () => {
        const fetchImpl = async () => jsonResponse({ executed: false });
        await assert.rejects(
            sortMihonBackup('https://sorter.example', new Blob(['tachibk']), {}, '', fetchImpl),
            /JSON plan instead of backup bytes/,
        );
    });

    it('sortMihonBackup rejects an unknown mode client-side', async () => {
        await assert.rejects(
            sortMihonBackup('https://sorter.example', new Blob(['tachibk']), { mode: 'guess' }, '', async () => { throw new Error('must not fetch'); }),
            /mode must be/,
        );
    });

    it('fetchReviewQueue normalizes pending items', async () => {
        const fetchImpl = async (url, init) => {
            assert.strictEqual(url, 'https://sorter.example/api/review/queue');
            assert.strictEqual(init.body.get('job'), 'digest42');
            return jsonResponse({
                pending: 1, source: 'job-cache', review_category: 'Needs review', reject_bucket: 'Unsorted',
                buckets: ['Doujin', 'Manga'],
                items: [{ key: '1:abc#3', title: 'Some Title', bucket: 'Doujin', question: 'Keep this in Doujin?', candidates: [] }],
            });
        };
        const queue = await fetchReviewQueue('https://sorter.example', new Blob(['sorted']), { job: 'digest42' }, '', fetchImpl);
        assert.strictEqual(queue.pending, 1);
        assert.strictEqual(queue.items[0].key, '1:abc#3');
        assert.strictEqual(queue.source, 'job-cache');
    });

    it('validateReviewAnswers accepts keep/next/bucket rows and batch keys', () => {
        assert.deepStrictEqual(
            validateReviewAnswers([
                { key: 'a', answer: true }, { key: 'b', answer: false },
                { keys: ['c', 'd'], bucket: 'Manhwa / Manhua' },
            ]),
            [{ key: 'a', answer: true }, { key: 'b', answer: false }, { keys: ['c', 'd'], bucket: 'Manhwa / Manhua' }],
        );
        assert.throws(() => validateReviewAnswers([{ answer: true }]), /needs a key/);
        assert.throws(() => validateReviewAnswers([{ key: 'a' }]), /needs an answer/);
        assert.throws(() => validateReviewAnswers('nope'), /must be an array/);
    });

    it('submitReviewAnswers posts answers JSON + file and returns reviewed bytes', async () => {
        const fetchImpl = async (url, init) => {
            assert.strictEqual(url, 'https://sorter.example/api/sort/review');
            assert.deepStrictEqual(JSON.parse(init.body.get('answers')), [{ key: '1:abc#3', answer: false }]);
            return new Response(new Blob(['reviewed']), { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
        };
        const out = await submitReviewAnswers('https://sorter.example', new Blob(['sorted']), [{ key: '1:abc#3', answer: false }], {}, '', fetchImpl);
        assert.strictEqual(await out.blob.text(), 'reviewed');
    });

    it('sorter calls time out against a server that never answers', async () => {
        await assert.rejects(classifyImage('https://sorter.example', new Blob(['i']), {}, '', hangingFetch, 25), /timed out/);
    });

    it('fetchSorterDoctor normalizes checks and keeps all four statuses distinct', async () => {
        const fetchImpl = async (url, init) => {
            assert.strictEqual(url, 'https://sorter.example/api/doctor');
            assert.strictEqual(init.headers['X-Library-Sorter-Token'], 'secret');
            return jsonResponse({
                ok: false, kind: 'media', failures: 1, warnings: 1, checked_at: '2026-12-27T10:00:00+00:00',
                next: 'python3 sorter.py media --limit 5 --dry-run …', source: 'slot',
                checks: [
                    { name: 'endpoint', status: 'FAIL', detail: 'no endpoint configured', hint: 'pass --url http://...' },
                    { name: 'rules', status: 'warn', detail: '2 buckets unreachable', hint: 'edit rules.json' },
                    { name: 'python', status: 'ok', detail: '3.11', hint: '' },
                    { name: 'input', status: 'skip', detail: '', hint: '' },
                    { name: 'mystery', status: 'bogus', detail: 'x', hint: '' },
                    { nope: true },
                ],
            });
        };
        const report = await fetchSorterDoctor('https://sorter.example', 'secret', fetchImpl);
        assert.strictEqual(report.failures, 1);
        assert.strictEqual(report.checkedAt, '2026-12-27T10:00:00+00:00');
        assert.deepStrictEqual(report.checks.map((c) => c.status), ['FAIL', 'warn', 'ok', 'skip', 'unknown']);
        assert.strictEqual(report.checks[0].hint, 'pass --url http://...');
    });

    it('fetchSorterDoctor rejects a misshapen response', async () => {
        const fetchImpl = async () => jsonResponse({ ok: true });
        await assert.rejects(fetchSorterDoctor('https://sorter.example', '', fetchImpl), /invalid doctor response/);
    });

    it('sorter surfaces a 502 model failure with slot words', async () => {
        const fetchImpl = async () => jsonResponse({ error: 'model endpoint unreachable' }, 502);
        await assert.rejects(probeSorter('https://sorter.example', '', fetchImpl), /model endpoint unreachable/);
    });
});
