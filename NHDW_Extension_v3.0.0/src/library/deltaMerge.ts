// Index delta merge (INDEXER_PLAN.md §9 phase 6): a delta file carries only
// the rows NEW or CHANGED since a base index, and the importer folds it into
// the source it extends instead of replacing it.
//
// Semantics pinned here (tested in test/delta-merge.test.js):
//  * Merge is INSERT-OR-REPLACE by gallery id: a delta row wins over the
//    base row (the delta was built from newer data), a row the delta does
//    not mention keeps its base place and position in the row order.
//  * The tag dictionary unions by (ns, n): a tag the base already knows
//    keeps its id, delta-only tags get fresh ids appended; every delta
//    row's tag_ids are remapped through that dictionary — a delta's own
//    ids are never trusted to match the base's.
//  * Counts are recomputed from the merged rows (the house rule: dictionary
//    counts are computed, never trusted).
//  * A delta must name the SAME site as the base, or the merge refuses.
//
// IMPORTANT CONTEXT RULE: pure module — no chrome.*, no document.

import { GalleryRow, IndexFormatError, IndexMeta, IndexTag, ParsedIndex, ROW, serializeIndex } from "./indexFormat";

export function mergeParsedIndexes(base: ParsedIndex, delta: ParsedIndex): ParsedIndex {
    if (!base || !delta) {
        throw new IndexFormatError("delta merge needs both the base and the delta index");
    }
    if (base.meta.site !== delta.meta.site) {
        throw new IndexFormatError("delta is for " + delta.meta.site + " but the stored index is " + base.meta.site);
    }

    // --- dictionary: base ids stay, delta tags join by (ns, n) -------------
    const byKey = new Map<string, IndexTag>();
    let nextId = 0;
    for (const tag of base.tags.values()) {
        byKey.set(tag.ns + "\u0000" + tag.n, tag);
        if (tag.id >= nextId) nextId = tag.id + 1;
    }
    const tags = new Map<number, IndexTag>();
    for (const tag of base.tags.values()) {
        tags.set(tag.id, { id: tag.id, ns: tag.ns, n: tag.n, c: 0 });
    }
    const remap = new Map<number, number>();
    for (const tag of delta.tags.values()) {
        const key = tag.ns + "\u0000" + tag.n;
        const existing = byKey.get(key);
        if (existing !== undefined) {
            remap.set(tag.id, existing.id);
            continue;
        }
        const fresh: IndexTag = { id: nextId, ns: tag.ns, n: tag.n, c: 0 };
        nextId++;
        byKey.set(key, fresh);
        tags.set(fresh.id, fresh);
        remap.set(tag.id, fresh.id);
    }

    // --- rows: base order preserved, delta rows insert-or-replace ----------
    const rowIndex = new Map<string, number>(); // id -> position in rows
    const rows: GalleryRow[] = [];
    for (const row of base.rows) {
        rowIndex.set(row[ROW.ID], rows.length);
        rows.push(row);
    }
    for (const row of delta.rows) {
        const tagIds = Array.from(new Set(row[ROW.TAG_IDS]
            .map((tagId) => remap.get(tagId))
            .filter((tagId): tagId is number => tagId !== undefined)))
            .sort((a, b) => a - b);
        const merged: GalleryRow = [row[ROW.ID], row[ROW.MEDIA_ID], row[ROW.TITLE], row[ROW.PAGES], row[ROW.UPLOADED], tagIds];
        const thumbExt = row[ROW.THUMB_EXT];
        if (thumbExt) merged.push(thumbExt);
        const at = rowIndex.get(row[ROW.ID]);
        if (at === undefined) {
            rowIndex.set(row[ROW.ID], rows.length);
            rows.push(merged);
        } else {
            rows[at] = merged;
        }
    }

    // --- counts recomputed, never trusted ----------------------------------
    const usage = new Map<number, number>();
    for (const row of rows) {
        for (const tagId of row[ROW.TAG_IDS]) {
            usage.set(tagId, (usage.get(tagId) || 0) + 1);
        }
    }
    for (const tag of tags.values()) {
        tag.c = usage.get(tag.id) || 0;
    }
    // A tag nobody uses anymore is dropped, so the chip sidebar never offers
    // an empty filter.
    for (const [id, tag] of Array.from(tags.entries())) {
        if (tag.c === 0) tags.delete(id);
    }

    const meta: IndexMeta = {
        schema: base.meta.schema,
        site: base.meta.site,
        exported: new Date().toISOString().slice(0, 10),
        count: rows.length,
        tagCount: tags.size,
    };
    return { meta, tags, rows };
}

/** Fold a delta into the base and return the full §2 text to store. */
export function applyDeltaText(baseText: string, deltaText: string, parse: (text: string) => ParsedIndex): string {
    return serializeIndex(mergeParsedIndexes(parse(baseText), parse(deltaText)));
}
