// Unit tests for src/library/taxonomy.ts: §3.4c taxonomy.json normalization,
// picture-sidecar tags, rules-spec term flattening (mirroring the slot's
// _terms/bucket_tags), and chip merging. Pure functions — empty/garbled
// input must yield empty lists, never throw (the Browse bar stays empty
// until an operator-host sorted folder provides a taxonomy).
const assert = require('assert');
const {
    normalizeTaxonomy, normalizeSidecarTags, flattenRuleTerms, termValue,
    bucketChipTags, chipsFromRulesSpec, mergeTaxonomyChips,
} = require('../build/test/library/taxonomy.js');

describe('taxonomy', () => {
    it('normalizeTaxonomy parses the §3.4c taxonomy.json shape', () => {
        const chips = normalizeTaxonomy({
            version: 1, mode: 'auto', default_bucket: 'Other',
            buckets: [
                { bucket: 'Scenery', priority: 20, description: 'places', catch_all: false, tags: ['scenery', 'landscape'] },
                { bucket: 'Other', priority: 0, description: '', catch_all: true, tags: [] },
            ],
        });
        assert.strictEqual(chips.length, 2);
        assert.deepStrictEqual(chips[0], {
            bucket: 'Scenery', description: 'places', tags: ['scenery', 'landscape'], catchAll: false, priority: 20,
        });
        assert.strictEqual(chips[1].catchAll, true);
    });

    it('normalizeTaxonomy tolerates garbled input and accepts name-keyed buckets', () => {
        assert.deepStrictEqual(normalizeTaxonomy(null), []);
        assert.deepStrictEqual(normalizeTaxonomy({}), []);
        assert.deepStrictEqual(normalizeTaxonomy({ buckets: 'nope' }), []);
        const chips = normalizeTaxonomy({ buckets: [{ name: 'Objects', tags: ['thing', 42, 'Thing'] }, null, { tags: ['x'] }] });
        assert.strictEqual(chips.length, 1);
        assert.deepStrictEqual(chips[0].tags, ['thing']);
    });

    it('normalizeSidecarTags reads bucket, bucket_tags and tags', () => {
        assert.deepStrictEqual(normalizeSidecarTags({
            bucket: 'Scenery', bucket_tags: ['scenery', 'landscape'], tags: ['scenery', 'rain'],
        }), { bucket: 'Scenery', bucketTags: ['scenery', 'landscape'], tags: ['scenery', 'rain'] });
        assert.strictEqual(normalizeSidecarTags(null), null);
        assert.strictEqual(normalizeSidecarTags({}), null);
    });

    it('flattenRuleTerms mirrors the slot _terms() shapes', () => {
        assert.deepStrictEqual(flattenRuleTerms('vanilla'), ['vanilla']);
        assert.deepStrictEqual(flattenRuleTerms(['a', 'b', 3]), ['a', 'b']);
        assert.deepStrictEqual(
            flattenRuleTerms({ tag: ['vanilla', 'english'], misc: 'solo' }),
            ['tag:vanilla', 'tag:english', 'solo'],
        );
        assert.deepStrictEqual(flattenRuleTerms(undefined), []);
        assert.strictEqual(termValue('tag:vanilla'), 'vanilla');
        assert.strictEqual(termValue('vanilla'), 'vanilla');
    });

    it('bucketChipTags prefers explicit tags, else derives value halves + bucket name', () => {
        assert.deepStrictEqual(bucketChipTags('Manga', { tags: ['Vanilla', 'vanilla'] }), ['vanilla']);
        assert.deepStrictEqual(
            bucketChipTags('Scenery', { any: ['tag:landscape', 'rain'], all: ['tag:street'] }),
            ['landscape', 'rain', 'street', 'scenery'],
        );
        assert.deepStrictEqual(bucketChipTags('Objects', {}), ['objects']);
    });

    it('chipsFromRulesSpec derives chips from a normalized sorter rules spec', () => {
        const chips = chipsFromRulesSpec({
            buckets: [
                { name: 'Doujin', description: 'd', priority: 10, explicitTags: [], anyTerms: ['tag:vanilla'], allTerms: [] },
                { name: 'Manga', description: '', priority: 0, explicitTags: ['Full Color'], anyTerms: [], allTerms: [] },
            ],
        });
        assert.strictEqual(chips.length, 2);
        assert.deepStrictEqual(chips[0].tags, ['vanilla', 'doujin']);
        assert.deepStrictEqual(chips[1].tags, ['full color']);
        assert.deepStrictEqual(chipsFromRulesSpec(null), []);
    });

    it('mergeTaxonomyChips dedupes by bucket and unions tags', () => {
        const merged = mergeTaxonomyChips(
            [{ bucket: 'A', description: '', tags: ['x'], catchAll: false, priority: 1 }],
            [{ bucket: 'A', description: 'later', tags: ['y', 'X'], catchAll: true, priority: 9 }],
        );
        assert.strictEqual(merged.length, 1);
        assert.deepStrictEqual(merged[0].tags, ['x', 'y']);
        assert.strictEqual(merged[0].catchAll, true);
        assert.strictEqual(merged[0].priority, 1);
    });
});
