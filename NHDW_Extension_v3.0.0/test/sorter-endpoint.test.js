// Unit tests for src/library/sorterEndpoint.ts: URL normalization, the
// LibrarySorter identity probe, classify JSON, Mihon sort dry-run (JSON plan)
// vs. backup bytes (headers, never a JSON-as-success), the review queue,
// review-answer validation, and request timeouts. No network: fake fetches.
const assert = require('assert');
const {
    normalizeSorterUrl, probeSorter, classifyImage, sortMihonBackup,
    fetchReviewQueue, submitReviewAnswers, validateReviewAnswers, fetchSorterDoctor,
    fetchSorterRules, fetchSorterModels, stageSorterReview, validateStagedEntries,
    normalizeStagedEntries, groupStagedAnswers, fetchMediaQueue, stageMediaReview,
    submitMediaReview, recheckMedia,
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

    it('fetchSorterRules normalizes both specs and flattens terms', async () => {
        const fetchImpl = async (url, init) => {
            assert.strictEqual(url, 'https://sorter.example/api/rules');
            assert.strictEqual(init.headers['X-Library-Sorter-Token'], 'secret');
            return jsonResponse({
                mihon: {
                    kind: 'mihon', default_bucket: 'Unsorted', mode: 'auto',
                    buckets: [
                        { name: 'Doujin', description: 'd', priority: 5, any: { tag: ['vanilla'] }, all: [], none: ['gore'] },
                        { name: 'Manga', tags: ['Full Color'] },
                        { nope: true },
                    ],
                },
                media: { buckets: [{ name: 'Objects', any: ['thing'] }], default_bucket: 'Other' },
            });
        };
        const rules = await fetchSorterRules('https://sorter.example', 'secret', fetchImpl);
        assert.strictEqual(rules.mihon.defaultBucket, 'Unsorted');
        assert.strictEqual(rules.mihon.buckets.length, 2);
        assert.deepStrictEqual(rules.mihon.buckets[0].anyTerms, ['tag:vanilla']);
        assert.deepStrictEqual(rules.mihon.buckets[0].explicitTags, []);
        assert.deepStrictEqual(rules.mihon.buckets[1].explicitTags, ['Full Color']);
        assert.strictEqual(rules.media.defaultBucket, 'Other');
    });

    it('fetchSorterModels normalizes endpoint/model/vision', async () => {
        const fetchImpl = async (url) => {
            assert.strictEqual(url, 'https://sorter.example/api/models');
            return jsonResponse({ endpoint: 'https://kobold.example', model: 'Qwen3-VL-8B', vision: true });
        };
        const out = await fetchSorterModels('https://sorter.example', '', fetchImpl);
        assert.deepStrictEqual(out, { endpoint: 'https://kobold.example', model: 'Qwen3-VL-8B', vision: true });
    });

    it('validateStagedEntries accepts slot-page shapes and rejects junk strictly', () => {
        const clean = validateStagedEntries([
            { id: 'k1', label: 'One', kind: 'keep', bucket: 'Keep in current bucket', target: null, before: 'Doujin' },
            { id: 'k2', kind: 'bucket', bucket: 'Manga', target: 'Manga' },
            { path: '/pics/a.png', kind: 'next', bucket: 'Next bucket (runner-up)' },
        ]);
        assert.strictEqual(clean.length, 3);
        assert.strictEqual(clean[2].id, '/pics/a.png');
        assert.strictEqual(clean[2].target, null);
        assert.throws(() => validateStagedEntries([{ kind: 'keep' }]), /needs an id/);
        assert.throws(() => validateStagedEntries([{ id: 'x', kind: 'bogus' }]), /unknown kind/);
        assert.throws(() => validateStagedEntries([{ id: 'x', kind: 'bucket' }]), /needs a target bucket/);
        assert.throws(() => validateStagedEntries('nope'), /must be an array/);
    });

    it('normalizeStagedEntries drops garbled rows instead of throwing (server lists)', () => {
        const out = normalizeStagedEntries([
            { id: 'ok', kind: 'bucket', bucket: 'Manga' },
            { nope: true },
            null,
            { id: 'k', kind: 'keep', bucket: 'Keep' },
        ]);
        assert.strictEqual(out.length, 2);
        assert.strictEqual(out[0].target, 'Manga');
        assert.deepStrictEqual(normalizeStagedEntries(undefined), []);
    });

    it('groupStagedAnswers batches by destination like the slot review page', () => {
        const answers = groupStagedAnswers([
            { id: 'a', label: 'A', kind: 'keep', bucket: 'Keep', target: null, before: 'Doujin' },
            { id: 'b', label: 'B', kind: 'keep', bucket: 'Keep', target: null, before: 'Manga' },
            { id: 'c', label: 'C', kind: 'next', bucket: 'Next', target: null, before: 'Doujin' },
            { id: 'd', label: 'D', kind: 'bucket', bucket: 'Manhwa', target: 'Manhwa', before: 'Doujin' },
            { id: 'e', label: 'E', kind: 'reject', bucket: 'Reject', target: null, before: 'Doujin' },
        ], '_rejected');
        assert.deepStrictEqual(answers, [
            { keys: ['a', 'b'], answer: true },
            { keys: ['c'], answer: false },
            { keys: ['d'], bucket: 'Manhwa' },
            { keys: ['e'], bucket: '_rejected' },
        ]);
    });

    it('stageSorterReview posts {job, staged} JSON and needs a job id', async () => {
        const fetchImpl = async (url, init) => {
            assert.strictEqual(url, 'https://sorter.example/api/review/stage');
            assert.strictEqual(init.headers['Content-Type'], 'application/json');
            const body = JSON.parse(init.body);
            assert.strictEqual(body.job, 'digest123');
            assert.strictEqual(body.staged[0].kind, 'bucket');
            return jsonResponse({ job: 'digest123', staged: 1, saved: true, journal: [{ event: 'stage' }] });
        };
        const out = await stageSorterReview('https://sorter.example', 'digest123', [
            { id: 'k1', label: 'One', kind: 'bucket', bucket: 'Manga', target: 'Manga', before: 'Doujin' },
        ], '', fetchImpl);
        assert.deepStrictEqual(out, { job: 'digest123', staged: 1, saved: true, journal: [{ event: 'stage' }] });
        const mustNotFetch = async () => { throw new Error('must not fetch'); };
        await assert.rejects(stageSorterReview('https://sorter.example', '  ', [], '', mustNotFetch), /needs the sort job id/);
    });

    it('fetchReviewQueue carries staged/resumed for crash resume', async () => {
        const fetchImpl = async () => jsonResponse({
            pending: 2, review_category: 'Needs review', reject_bucket: 'Unsorted', buckets: ['Doujin'],
            source: 'job-cache',
            items: [{ key: '1:a#1', title: 'A', bucket: 'Doujin', question: 'Keep?', confidence: 0.5, candidates: [] }],
            staged: [{ id: '1:a#1', label: 'A', kind: 'bucket', bucket: 'Manga', target: 'Manga', before: 'Doujin' }],
            resumed: true,
        });
        const queue = await fetchReviewQueue('https://sorter.example', new Blob(['b']), { job: 'j1' }, '', fetchImpl);
        assert.strictEqual(queue.resumed, true);
        assert.strictEqual(queue.staged.length, 1);
        assert.strictEqual(queue.staged[0].target, 'Manga');
    });

    it('fetchMediaQueue posts {out} JSON and normalizes items/defaults/staged', async () => {
        const fetchImpl = async (url, init) => {
            assert.strictEqual(url, 'https://sorter.example/api/media/queue');
            assert.strictEqual(init.headers['Content-Type'], 'application/json');
            const body = JSON.parse(init.body);
            assert.strictEqual(body.out, '/home/me/Pictures/sorted');
            return jsonResponse({
                root: '/home/me/Pictures/sorted', pending: 1, buckets: ['Objects', 'Photographs'], reject_bucket: '_rejected',
                items: [{
                    path: '/home/me/Pictures/sorted/Objects/_ambiguous/odd_a.png', name: 'odd_a.png', bucket: 'Objects',
                    question: 'Keep this in Objects?', evidence: 'bezel', confidence: 0.55,
                    candidates: [{ bucket: 'Photographs', p: 0.5, why: 'next best' }],
                    default: { bucket: 'Objects', p: 0.55, keep: true }, model: 'Qwen3-VL', passes: 2,
                }],
                staged: [{ id: 'odd.png', kind: 'bucket', bucket: 'Photographs' }],
                resumed: false, committed: 12, session: 's.json', journal: [], journal_path: 'j.jsonl',
            });
        };
        const queue = await fetchMediaQueue('https://sorter.example', { out: '/home/me/Pictures/sorted' }, 'secret', fetchImpl);
        assert.strictEqual(queue.pending, 1);
        assert.strictEqual(queue.items[0].default.bucket, 'Objects');
        assert.strictEqual(queue.items[0].default.keep, true);
        assert.strictEqual(queue.items[0].candidates[0].bucket, 'Photographs');
        assert.strictEqual(queue.staged[0].target, 'Photographs');
        const mustNotFetch = async () => { throw new Error('must not fetch'); };
        await assert.rejects(fetchMediaQueue('https://sorter.example', { out: '' }, '', mustNotFetch), /sorted folder/);
        await assert.rejects(fetchMediaQueue('https://sorter.example', { out: '/x\ny' }, '', mustNotFetch), /single line/);
    });

    it('stageMediaReview + submitMediaReview post the §4c shapes', async () => {
        const stagedFetch = async (url, init) => {
            assert.strictEqual(url, 'https://sorter.example/api/media/stage');
            const body = JSON.parse(init.body);
            assert.strictEqual(body.out, '/pics/sorted');
            assert.strictEqual(body.staged[0].kind, 'bucket');
            return jsonResponse({ staged: 1, review: 'staged', journal: [] });
        };
        const stagedOut = await stageMediaReview('https://sorter.example', '/pics/sorted', [
            { id: '/pics/sorted/a.png', label: 'a.png', kind: 'bucket', bucket: 'Objects', target: 'Objects', before: 'Other' },
        ], '', stagedFetch);
        assert.strictEqual(stagedOut.review, 'staged');

        const reviewFetch = async (url, init) => {
            assert.strictEqual(url, 'https://sorter.example/api/media/review');
            const body = JSON.parse(init.body);
            assert.strictEqual(body.on_reject, 'reject');
            assert.strictEqual(body.dry_run, true);
            assert.deepStrictEqual(body.answers, [{ keys: ['a.png'], bucket: 'Objects' }]);
            return jsonResponse({ asked: 1, kept: 0, moved: 1, skipped: 0, remaining: 0, staged: 0, session: 's', journal: [] });
        };
        const stats = await submitMediaReview('https://sorter.example', {
            out: '/pics/sorted', answers: [{ keys: ['a.png'], bucket: 'Objects' }], onReject: 'reject', dryRun: true,
        }, '', reviewFetch);
        assert.strictEqual(stats.moved, 1);
        assert.strictEqual(stats.remaining, 0);
        const mustNotFetch = async () => { throw new Error('must not fetch'); };
        await assert.rejects(submitMediaReview('https://sorter.example', { out: '/x', answers: [{ keys: ['a.png'], bucket: 'Objects' }], onReject: 'bogus' }, '', mustNotFetch), /on_reject/);
    });

    it('recheckMedia posts paths and normalizes refreshed items', async () => {
        const fetchImpl = async (url, init) => {
            assert.strictEqual(url, 'https://sorter.example/api/media/recheck');
            const body = JSON.parse(init.body);
            assert.deepStrictEqual(body.paths, ['/pics/a.png']);
            return jsonResponse({
                asked: 1, updated: 1, failed: 0, model: 'Qwen3-VL', remaining: 0,
                items: [{ path: '/pics/a.png', name: 'a.png', bucket: 'Objects', question: 'q', evidence: '', confidence: null, candidates: [], default: null, model: 'Qwen3-VL', passes: 1 }],
                staged: [], journal: [],
            });
        };
        const out = await recheckMedia('https://sorter.example', { out: '/pics', paths: ['/pics/a.png'] }, '', fetchImpl);
        assert.strictEqual(out.updated, 1);
        assert.strictEqual(out.items[0].passes, 1);
        assert.strictEqual(out.items[0].confidence, null);
        const mustNotFetch = async () => { throw new Error('must not fetch'); };
        await assert.rejects(recheckMedia('https://sorter.example', { out: '/pics', limit: 0 }, '', mustNotFetch), /Recheck limit/);
    });
});
