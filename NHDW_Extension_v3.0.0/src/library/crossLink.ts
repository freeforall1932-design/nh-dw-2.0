// Cross-source title matching (INDEXER_PLAN.md §9 phase 6): rows of one
// imported source matched by TITLE to rows of the other imported sources,
// so a dead-or-missing title has an offline "also on <site>" pointer — the
// mirror SEARCH (mirrorFallback) needs the network and a guess; this uses
// the indexes the user already holds. Metadata only: the map carries ids,
// titles and sites, never images.
//
// Matching rules (deliberately strict — a wrong link is worse than none):
//  * Titles normalize hard: bracketed segments ([group], (author), [deco])
//    are decoration, not identity; then lowercase, fold diacritics, drop
//    punctuation/symbols, collapse whitespace.
//  * Only EXACT normalized equality links. "same words, different order"
//    stays unmatched until it matters in practice.
//  * A normalized title under 3 characters is junk and never links.
//
// IMPORTANT CONTEXT RULE: pure module — no chrome.*, no document.

import { GalleryRow } from "./indexFormat";

export interface CrossLinkEntry {
    site: string;
    id: string;
    title: string;
}

/** normTitle -> entries across every source that carries it. */
export type CrossLinkMap = Map<string, CrossLinkEntry[]>;

export function normalizeTitle(title: unknown): string | null {
    if (typeof title !== "string") return null;
    const stripped = title
        .replace(/\[[^\]]*\]/g, " ")   // [group] / [decoration]
        .replace(/\([^)]*\)/g, " ")   // (artist) / (language)
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "") // fold diacritics
        .toLowerCase()
        .replace(/[\p{P}\p{S}]/gu, " ") // punctuation and symbols → space
        .replace(/\s+/g, " ")
        .trim();
    if (stripped.length < 3) return null;
    return stripped;
}

export interface CrossLinkSourceInput {
    site: string;
    isSample?: boolean;
    rows: GalleryRow[];
}

/** One pass over every source's rows; same work either way, so callers
    rebuild the map after each index import/merge and never per render. */
export function buildCrossLinks(sources: CrossLinkSourceInput[]): CrossLinkMap {
    const map: CrossLinkMap = new Map();
    for (const source of Array.isArray(sources) ? sources : []) {
        if (!source || typeof source.site !== "string" || source.isSample || !Array.isArray(source.rows)) {
            continue;
        }
        for (const row of source.rows) {
            if (!row || typeof row[2] !== "string") continue;
            const key = normalizeTitle(row[2]);
            if (key === null) continue;
            let entries = map.get(key);
            if (entries === undefined) {
                entries = [];
                map.set(key, entries);
            }
            entries.push({ site: source.site, id: String(row[0]), title: row[2] });
        }
    }
    return map;
}

/** The other-site pointers for one row: own-site entries drop (a title is
    not a link to itself), rows capped so a matching title on many sites
    cannot flood the row. */
export function crossLinksFor(map: CrossLinkMap, ownSite: string, title: unknown, cap: number = 3): CrossLinkEntry[] {
    const key = normalizeTitle(title);
    if (key === null) return [];
    const entries = map.get(key);
    if (!entries) return [];
    const others: CrossLinkEntry[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
        if (entry.site === ownSite) continue;
        const dedupe = entry.site + ":" + entry.id;
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        others.push(entry);
        if (others.length >= cap) break;
    }
    return others;
}
