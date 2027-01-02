// Unit tests for src/library/samplePack.ts (owner spec 2027-01-02): the
// optional-feature gate, the two 1–1000 sliders (start page + pages saved)
// resolved against a title's real length (short titles clamp to a complete
// pack = full download; everything else is a partial pack), filename/shard
// safety, and the chunked pack codec (few pages per chunk file) with
// partial reads by absolute page for both the user and the Librarian.
const assert = require('assert');
const {
    resolveSampleRange, validateSampleId, samplePackShard, samplePackFileName,
    chunkSampleRange, buildSamplePackChunk, buildSamplePackChunks, readSamplePackChunksPage,
    parseSamplePack, readSamplePackPage, SAMPLE_PACK_HEADER_BYTES,
} = require('../build/test/library/samplePack.js');

const enc = (text) => new TextEncoder().encode(text);

describe('samplePack range resolution', () => {
    it('is optional: disabled resolves to no pack', () => {
        assert.strictEqual(resolveSampleRange(20, { enabled: false, startPage: 1, pageCount: 5 }), null);
        assert.strictEqual(resolveSampleRange(0, {}), null);
        assert.strictEqual(resolveSampleRange(undefined, {}), null);
    });

    it('defaults to pages 1–5 when enabled without sliders', () => {
        const range = resolveSampleRange(800, { enabled: true });
        assert.deepStrictEqual(
            { start: range.startPage, end: range.endPage, count: range.pageCount, complete: range.complete, partial: range.partial, range: range.range },
            { start: 1, end: 5, count: 5, complete: false, partial: true, range: '1-5' },
        );
    });

    it('short title: asking for 1000 pages of a 20-page title resolves to a complete pack', () => {
        const range = resolveSampleRange(20, { enabled: true, startPage: 1, pageCount: 1000 });
        assert.strictEqual(range.endPage, 20);
        assert.strictEqual(range.pageCount, 20);
        assert.strictEqual(range.requestedPages, 1000);
        assert.strictEqual(range.complete, true);
        assert.strictEqual(range.partial, false);
        assert.strictEqual(range.range, '1-20');
    });

    it('clamps a tail range to the title end and stays partial', () => {
        const range = resolveSampleRange(20, { enabled: true, startPage: 15, pageCount: 100 });
        assert.strictEqual(range.range, '15-20');
        assert.strictEqual(range.pageCount, 6);
        assert.strictEqual(range.complete, false);
        assert.strictEqual(range.partial, true);
    });

    it('clamps sliders into 1–1000 and rejects non-integers', () => {
        const range = resolveSampleRange(5000, { enabled: true, startPage: 250, pageCount: 250 });
        assert.strictEqual(range.startPage, 250);
        assert.strictEqual(range.requestedPages, 250);
        assert.strictEqual(range.endPage, 499);
        const clamped = resolveSampleRange(5000, { enabled: true, startPage: 5000, pageCount: 5000 });
        assert.strictEqual(clamped.startPage, 1000);
        assert.strictEqual(clamped.requestedPages, 1000);
        assert.strictEqual(clamped.endPage, 1999);
        assert.strictEqual(clamped.pageCount, 1000);
        assert.throws(() => resolveSampleRange(20, { startPage: 1.5 }), /whole number/);
        assert.throws(() => resolveSampleRange(20, { pageCount: NaN }), /whole number/);
    });

    it('start beyond the title resolves to no pack', () => {
        assert.strictEqual(resolveSampleRange(20, { enabled: true, startPage: 80, pageCount: 5 }), null);
    });

    it('full-title exact fit counts as complete; off-by-one does not', () => {
        assert.strictEqual(resolveSampleRange(5, { enabled: true, startPage: 1, pageCount: 5 }).complete, true);
        assert.strictEqual(resolveSampleRange(6, { enabled: true, startPage: 1, pageCount: 5 }).complete, false);
        assert.strictEqual(resolveSampleRange(6, { enabled: true, startPage: 2, pageCount: 5 }).complete, false);
    });
});

describe('samplePack naming', () => {
    it('builds shard + <id>__<range>.pack names', () => {
        assert.strictEqual(samplePackShard('1770135'), '17');
        assert.strictEqual(samplePackFileName('1770135', { startPage: 6, endPage: 10 }), '1770135__6-10.pack');
        assert.throws(() => samplePackFileName('a/b', { startPage: 1, endPage: 5 }), /single path segment/);
        assert.throws(() => validateSampleId('../x'), /single path segment/);
        assert.throws(() => samplePackFileName('42', { startPage: 10, endPage: 5 }), /end >= start/);
    });
});

describe('samplePack chunking', () => {
    it('splits a resolved range into few-page chunks (1-by-1 when asked)', () => {
        const chunks = chunkSampleRange({ startPage: 1, endPage: 20 }, 3);
        assert.strictEqual(chunks.length, 7);
        assert.deepStrictEqual(chunks.map((c) => c.range), ['1-3', '4-6', '7-9', '10-12', '13-15', '16-18', '19-20']);
        assert.strictEqual(chunks[6].index, 6);
        assert.strictEqual(chunks[6].chunkCount, 7);
        const singles = chunkSampleRange({ startPage: 6, endPage: 8 }, 1);
        assert.deepStrictEqual(singles.map((c) => c.range), ['6-6', '7-7', '8-8']);
        assert.throws(() => chunkSampleRange({ startPage: 1, endPage: 5 }, 0), /positive whole number/);
        assert.throws(() => chunkSampleRange({ startPage: 5, endPage: 1 }), /end >= start/);
    });

    it('max sliders on a 20-page title chunk into a complete download', () => {
        const range = resolveSampleRange(20, { enabled: true, startPage: 1, pageCount: 1000 });
        assert.strictEqual(range.complete, true);
        const blobs = Array.from({ length: 20 }, (_v, i) => enc('p' + (i + 1)));
        const chunks = buildSamplePackChunks('1770135', blobs, range);
        assert.strictEqual(chunks.length, 7);
        assert.strictEqual(chunks[0].fileName, '1770135__1-3.pack');
        assert.strictEqual(chunks[6].fileName, '1770135__19-20.pack');
        const dec = (bytes) => new TextDecoder().decode(bytes);
        assert.strictEqual(dec(readSamplePackChunksPage(chunks, 1)), 'p1');
        assert.strictEqual(dec(readSamplePackChunksPage(chunks, 7)), 'p7');
        assert.strictEqual(dec(readSamplePackChunksPage(chunks, 20)), 'p20');
        assert.strictEqual(readSamplePackChunksPage(chunks, 21), null);
    });

    it('handles the 1000-page slider maximum as 334 few-page chunks', () => {
        const range = resolveSampleRange(5000, { enabled: true, startPage: 1, pageCount: 1000 });
        assert.strictEqual(range.complete, false);
        const blobs = Array.from({ length: 1000 }, (_v, i) => enc('blob-' + i));
        const chunks = buildSamplePackChunks('999', blobs, range, { exts: blobs.map(() => 'jpg') });
        assert.strictEqual(chunks.length, 334);
        assert.strictEqual(chunks[333].range, '1000-1000');
        assert.strictEqual(new TextDecoder().decode(readSamplePackChunksPage(chunks, 1000)), 'blob-999');
        assert.strictEqual(new TextDecoder().decode(readSamplePackChunksPage(chunks, 500)), 'blob-499');
        for (const chunk of chunks) {
            assert.ok(chunk.bytes.length > SAMPLE_PACK_HEADER_BYTES);
        }
    });

    it('rejects blob counts that do not match the resolved range', () => {
        const range = resolveSampleRange(20, { enabled: true, startPage: 1, pageCount: 1000 });
        assert.throws(() => buildSamplePackChunks('42', [enc('only-one')], range), /must match the resolved range/);
        assert.throws(() => buildSamplePackChunk([], { startPage: 1 }), /at least one page/);
        assert.throws(() => readSamplePackChunksPage([{ fileName: 'no-range-here.pack', bytes: enc('x') }], 1), /Cannot read a page range/);
    });
});

describe('samplePack chunk codec', () => {
    it('round-trips a chunk: legacy 128-byte offsets header, pages by absolute number', () => {
        const blobs = [enc('page-six'), enc('page-seven!'), enc('page-eight')];
        const pack = buildSamplePackChunk(blobs, { startPage: 6 }, ['webp', 'webp', 'webp']);
        const parsed = parseSamplePack(pack);
        assert.strictEqual(parsed.indexOff, null);
        assert.strictEqual(parsed.meta.startPage, 6);
        assert.strictEqual(parsed.meta.pageCount, 3);
        assert.deepStrictEqual(parsed.entries.map((e) => e.page), [6, 7, 8]);
        assert.strictEqual(parsed.entries[0].off, SAMPLE_PACK_HEADER_BYTES);
        assert.strictEqual(parsed.entries[0].ext, 'webp');
        assert.strictEqual(new TextDecoder().decode(readSamplePackPage(pack, 7)), 'page-seven!');
        assert.strictEqual(readSamplePackPage(pack, 1), null);
        assert.strictEqual(readSamplePackPage(pack, 9), null);
    });

    it('chunk headers stay within 128 bytes even with large page offsets', () => {
        const big = () => new Uint8Array(1234567);
        const pack = buildSamplePackChunk([big(), big(), big()], { startPage: 1000 }, ['webp', 'webp', 'webp']);
        const parsed = parseSamplePack(pack);
        assert.strictEqual(parsed.entries.length, 3);
        assert.strictEqual(parsed.entries[1].off, 128 + 1234567);
        assert.strictEqual(parsed.entries[2].page, 1002);
    });

    it('rejects empty chunks and too-small inputs', () => {
        assert.throws(() => parseSamplePack(enc('short')), /too small/);
        assert.throws(() => parseSamplePack(new Uint8Array(200)), /no JSON header/);
    });

    it('reads legacy first-128 index headers (tolerant reader shapes)', () => {
        const blob = enc('legacy-page');
        const header = JSON.stringify({ pages: [{ off: 128, len: blob.length, ext: 'png' }] });
        const head = new Uint8Array(128);
        head.set(enc(header), 0);
        const pack = new Uint8Array(128 + blob.length);
        pack.set(head, 0);
        pack.set(blob, 128);
        const parsed = parseSamplePack(pack);
        assert.strictEqual(parsed.indexOff, null);
        assert.strictEqual(parsed.entries[0].ext, 'png');
        assert.strictEqual(new TextDecoder().decode(readSamplePackPage(pack, 1)), 'legacy-page');
    });
});
