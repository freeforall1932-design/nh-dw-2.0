// Unit tests for src/library/sliceHarvest.ts (Phase 8 Slice Builder pack
// IO, LIBRARIAN_AND_MULTIROOT_PLAN §3.1/§3.2): legacy preset mapping,
// site-slug path safety, chunk planning under samples/<site>/<shard>/,
// building chunk files from page blobs (types sniffed into headers),
// partial reads by absolute page, assets-ledger lines, and the slice
// _meta block.
const assert = require('assert');
const {
    samplePackOptionsFromPreset, normalizeSiteSlug, planSlicePack,
    buildSlicePackFiles, readSlicePackPage, buildAssetsLedgerLines,
    buildSliceMeta, sniffImageExt,
} = require('../build/test/library/sliceHarvest.js');
const { parseSamplePack, readSamplePackChunksPage } = require('../build/test/library/samplePack.js');

const enc = (text) => new TextEncoder().encode(text);
const jpgBlob = (text) => new Uint8Array([0xff, 0xd8, 0xff, ...enc(text)]);
const pngBlob = (text) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...enc(text)]);
const webpBlob = (text) => new Uint8Array([...enc('RIFF'), 0, 0, 0, 0, ...enc('WEBP'), ...enc(text)]);
const gifBlob = (text) => new Uint8Array([...enc('GIF8'), ...enc(text)]);

describe('sliceHarvest legacy presets + site slug', () => {
    it('maps the old radio presets onto the sliders', () => {
        assert.deepStrictEqual(samplePackOptionsFromPreset('none'), { enabled: false });
        assert.deepStrictEqual(samplePackOptionsFromPreset('1-5'), { enabled: true, startPage: 1, pageCount: 5 });
        assert.deepStrictEqual(samplePackOptionsFromPreset('6-10'), { enabled: true, startPage: 6, pageCount: 5 });
        assert.deepStrictEqual(samplePackOptionsFromPreset('1-10'), { enabled: true, startPage: 1, pageCount: 10 });
        assert.deepStrictEqual(samplePackOptionsFromPreset('bogus'), { enabled: true, startPage: 1, pageCount: 5 });
        assert.deepStrictEqual(samplePackOptionsFromPreset(undefined), { enabled: true, startPage: 1, pageCount: 5 });
    });

    it('normalizes site slugs and rejects path tricks', () => {
        assert.strictEqual(normalizeSiteSlug(' NHentai '), 'nhentai');
        assert.strictEqual(normalizeSiteSlug('hentai-era_2'), 'hentai-era_2');
        assert.throws(() => normalizeSiteSlug('../evil'), /slug/);
        assert.throws(() => normalizeSiteSlug('a/b'), /slug/);
        assert.throws(() => normalizeSiteSlug('a\\b'), /slug/);
        assert.throws(() => normalizeSiteSlug(''), /slug/);
        assert.throws(() => normalizeSiteSlug(42), /slug/);
    });
});

describe('sliceHarvest pack planning', () => {
    it('is optional: disabled or start-beyond-title plans nothing', () => {
        assert.strictEqual(planSlicePack('nhentai', '366224', 20, { enabled: false }), null);
        assert.strictEqual(planSlicePack('nhentai', '366224', 20, { enabled: true, startPage: 25, pageCount: 5 }), null);
        assert.strictEqual(planSlicePack('nhentai', '366224', 0, { enabled: true }), null);
    });

    it('max sliders on a short title plan the complete download in chunks', () => {
        const plan = planSlicePack('nhentai', '366224', 20, { enabled: true, startPage: 1, pageCount: 1000 });
        assert.strictEqual(plan.complete, true);
        assert.strictEqual(plan.partial, false);
        assert.strictEqual(plan.range.range, '1-20');
        assert.strictEqual(plan.chunks.length, 7);
        assert.strictEqual(plan.chunks[0].relPath, 'samples/nhentai/36/366224__1-3.pack');
        assert.strictEqual(plan.chunks[6].range, '19-20');
        assert.strictEqual(plan.chunks[6].relPath, 'samples/nhentai/36/366224__19-20.pack');
    });

    it('plans a partial pack for an interior range, 1-by-1 when asked', () => {
        const plan = planSlicePack('hitomi', 'abc123', 20, { enabled: true, startPage: 6, pageCount: 5 });
        assert.strictEqual(plan.partial, true);
        assert.deepStrictEqual(plan.chunks.map((c) => c.range), ['6-8', '9-10']);
        const singles = planSlicePack('hitomi', 'abc123', 20, { enabled: true, startPage: 6, pageCount: 5 }, 1);
        assert.strictEqual(singles.chunks.length, 5);
        assert.strictEqual(singles.chunks[4].relPath, 'samples/hitomi/ab/abc123__10-10.pack');
    });

    it('rejects unsafe gallery ids', () => {
        assert.throws(() => planSlicePack('nhentai', '../x', 20, { enabled: true }), /id/i);
    });
});

describe('sliceHarvest pack building + partial reads', () => {
    it('sniffs image types from magic bytes (jpg fallback)', () => {
        assert.strictEqual(sniffImageExt(jpgBlob('a')), 'jpg');
        assert.strictEqual(sniffImageExt(pngBlob('a')), 'png');
        assert.strictEqual(sniffImageExt(webpBlob('a')), 'webp');
        assert.strictEqual(sniffImageExt(gifBlob('a')), 'gif');
        assert.strictEqual(sniffImageExt(enc('plain text')), 'jpg');
        assert.strictEqual(sniffImageExt(new Uint8Array(0)), 'jpg');
    });

    it('builds chunk files whose headers carry sniffed types and absolute pages', () => {
        const plan = planSlicePack('nhentai', '366224', 20, { enabled: true, startPage: 6, pageCount: 5 });
        const blobs = [pngBlob('p6'), pngBlob('p7'), pngBlob('p8'), pngBlob('p9'), pngBlob('p10')];
        const files = buildSlicePackFiles('nhentai', '366224', blobs, plan.range);
        assert.strictEqual(files.length, 2);
        assert.strictEqual(files[0].relPath, plan.chunks[0].relPath);
        assert.ok(files[0].blob instanceof Blob);
        assert.strictEqual(files[0].blob.size, files[0].bytes.byteLength);
        const parsed = parseSamplePack(files[0].bytes);
        assert.deepStrictEqual(parsed.entries.map((e) => [e.page, e.ext]), [[6, 'png'], [7, 'png'], [8, 'png']]);
    });

    it('partial-reads the same bytes by absolute page (Preview/Librarian)', async () => {
        const plan = planSlicePack('nhentai', '366224', 20, { enabled: true, startPage: 6, pageCount: 5 });
        const blobs = [pngBlob('p6'), pngBlob('p7'), pngBlob('p8'), pngBlob('p9'), pngBlob('p10')];
        const files = buildSlicePackFiles('nhentai', '366224', blobs, plan.range);
        const page9 = await readSlicePackPage(files, 9).arrayBuffer();
        assert.deepStrictEqual(new Uint8Array(page9), blobs[3]);
        assert.deepStrictEqual(readSamplePackChunksPage(files, 7), blobs[1]);
        assert.strictEqual(readSlicePackPage(files, 5), null);
        assert.strictEqual(readSlicePackPage(files, 11), null);
    });

    it('rejects blob counts that do not match the resolved range', () => {
        const plan = planSlicePack('nhentai', '366224', 20, { enabled: true, startPage: 6, pageCount: 5 });
        assert.throws(
            () => buildSlicePackFiles('nhentai', '366224', [pngBlob('only')], plan.range),
            /match the resolved range/,
        );
    });
});

describe('sliceHarvest assets ledger + slice meta', () => {
    it('writes one ledger line per chunk with coverage and size', () => {
        const plan = planSlicePack('nhentai', '366224', 20, { enabled: true, startPage: 6, pageCount: 5 });
        const blobs = [1, 2, 3, 4, 5].map((n) => pngBlob('p' + n));
        const files = buildSlicePackFiles('nhentai', '366224', blobs, plan.range);
        const lines = buildAssetsLedgerLines(plan, files).trim().split('\n').map((l) => JSON.parse(l));
        assert.strictEqual(lines.length, 2);
        assert.deepStrictEqual(
            lines.map(({ path, site, id, startPage, endPage, complete, partial }) => ({ path, site, id, startPage, endPage, complete, partial })),
            [
                { path: 'samples/nhentai/36/366224__6-8.pack', site: 'nhentai', id: '366224', startPage: 6, endPage: 8, complete: false, partial: true },
                { path: 'samples/nhentai/36/366224__9-10.pack', site: 'nhentai', id: '366224', startPage: 9, endPage: 10, complete: false, partial: true },
            ],
        );
        assert.ok(lines.every((l) => l.bytes > 128));
        assert.throws(() => buildAssetsLedgerLines(plan, files.slice(1)), /chunk count/);
    });

    it('builds the §3.2 slice meta with defaults, tag cleanup, and clamped sliders', () => {
        const meta = buildSliceMeta({
            id: 'english-vanilla',
            includeTags: [' english ', 'Vanilla', 'english', ''],
            excludeTags: ['netorare'],
            pack: { enabled: true, startPage: 6, pageCount: 5 },
            nowIso: '2027-01-02T00:00:00.000Z',
        });
        assert.deepStrictEqual(meta, {
            id: 'english-vanilla',
            label: 'english-vanilla',
            includeTags: ['english', 'Vanilla'],
            excludeTags: ['netorare'],
            assets: { thumbs: true, pack: { enabled: true, startPage: 6, pageCount: 5 } },
            updatedAt: '2027-01-02T00:00:00.000Z',
        });
        const clamped = buildSliceMeta({ id: 'x1', pack: { startPage: 0, pageCount: 5000 } });
        assert.deepStrictEqual(clamped.assets.pack, { enabled: false, startPage: 1, pageCount: 1000 });
        assert.strictEqual(clamped.assets.thumbs, true);
        assert.throws(() => buildSliceMeta({ id: 'x1', pack: { startPage: 1.5 } }), /whole number/);
    });
});
