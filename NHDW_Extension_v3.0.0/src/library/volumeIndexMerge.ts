// Non-destructive in-memory union of indexes from mounted volumes. Dictionary
// IDs belong to each file, so duplicate galleries merge by (namespace,name),
// not by numeric IDs. The primary volume's order and IDs are retained.

import { GalleryRow, IndexTag, ParsedIndex, ROW } from "./indexFormat";

function stamp(value: string): number { const time = Date.parse(value || ""); return Number.isFinite(time) ? time : 0; }

function richer(a: GalleryRow, b: GalleryRow, aStamp: number, bStamp: number): boolean {
    if (bStamp !== aStamp) return bStamp > aStamp;
    if (b[ROW.UPLOADED] !== a[ROW.UPLOADED]) return b[ROW.UPLOADED] > a[ROW.UPLOADED];
    return (b[ROW.TITLE] || "").length > (a[ROW.TITLE] || "").length;
}

export function mergeVolumeIndexes(indexes: ParsedIndex[]): ParsedIndex | null {
    if (indexes.length === 0) return null;
    if (indexes.length === 1) return indexes[0];
    const site = indexes[0].meta.site;
    if (indexes.some((index) => index.meta.site !== site)) throw new Error("Cannot merge indexes from different sources.");
    const tags = new Map<number, IndexTag>(); const byName = new Map<string, IndexTag>(); const knownCounts = new Map<string, number>(); let next = 0;
    for (const index of indexes) {
        for (const tag of index.tags.values()) {
            const key = tag.ns + "\u0000" + tag.n;
            knownCounts.set(key, Math.max(knownCounts.get(key) || 0, Number.isFinite(tag.c) ? tag.c : 0));
            if (byName.has(key)) continue;
            const fresh = { id: tag.id, ns: tag.ns, n: tag.n, c: 0 };
            if (tags.has(tag.id)) fresh.id = next++;
            tags.set(fresh.id, fresh); byName.set(key, fresh);
            if (fresh.id >= next) next = fresh.id + 1;
        }
    }
    const rows: GalleryRow[] = []; const positions = new Map<string, number>(); const stamps = new Map<string, number>();
    const tagSets = new Map<string, Set<number>>();
    for (const index of indexes) {
        const indexStamp = stamp(index.meta.exported);
        for (const row of index.rows) {
            const id = row[ROW.ID]; const at = positions.get(id);
            const set = tagSets.get(id) || new Set<number>();
            for (const tagId of row[ROW.TAG_IDS]) {
                const tag = index.tags.get(tagId); if (!tag) continue;
                const canonical = byName.get(tag.ns + "\u0000" + tag.n); if (canonical) set.add(canonical.id);
            }
            tagSets.set(id, set);
            if (at === undefined) { positions.set(id, rows.length); stamps.set(id, indexStamp); rows.push(row.slice() as GalleryRow); }
            else if (richer(rows[at], row, stamps.get(id) || 0, indexStamp)) {
                const old = rows[at]; const fresh = row.slice() as GalleryRow;
                if (!fresh[ROW.MEDIA_ID] && old[ROW.MEDIA_ID]) fresh[ROW.MEDIA_ID] = old[ROW.MEDIA_ID];
                if (!fresh[ROW.TITLE] && old[ROW.TITLE]) fresh[ROW.TITLE] = old[ROW.TITLE];
                if (!fresh[ROW.THUMB_EXT] && old[ROW.THUMB_EXT]) fresh[ROW.THUMB_EXT] = old[ROW.THUMB_EXT];
                if (!fresh[ROW.PAGES] && old[ROW.PAGES]) fresh[ROW.PAGES] = old[ROW.PAGES];
                rows[at] = fresh; stamps.set(id, indexStamp);
            }
            else {
                const prev = rows[at];
                if (!prev[ROW.MEDIA_ID] && row[ROW.MEDIA_ID]) prev[ROW.MEDIA_ID] = row[ROW.MEDIA_ID];
                if (!prev[ROW.TITLE] && row[ROW.TITLE]) prev[ROW.TITLE] = row[ROW.TITLE];
                if (!prev[ROW.THUMB_EXT] && row[ROW.THUMB_EXT]) prev[ROW.THUMB_EXT] = row[ROW.THUMB_EXT];
                if (!prev[ROW.PAGES] && row[ROW.PAGES]) prev[ROW.PAGES] = row[ROW.PAGES];
            }
        }
    }
    for (const row of rows) {
        const ids = Array.from(tagSets.get(row[ROW.ID]) || []).sort((a, b) => a - b);
        row[ROW.TAG_IDS] = ids;
        for (const id of ids) { const tag = tags.get(id); if (tag) tag.c++; }
    }
    for (const tag of tags.values()) tag.c = Math.max(tag.c, knownCounts.get(tag.ns + "\u0000" + tag.n) || 0);
    const newest = indexes.slice().sort((a, b) => stamp(b.meta.exported) - stamp(a.meta.exported))[0];
    return { meta: { schema: indexes[0].meta.schema, site, exported: newest.meta.exported, count: rows.length, tagCount: tags.size }, tags, rows };
}
