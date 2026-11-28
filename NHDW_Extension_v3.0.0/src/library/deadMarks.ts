// Dead marks (INDEXER_PLAN.md §8.3, phase 4c): when a download pipeline
// failure says the SOURCE ITSELF no longer carries the title, the composite
// key lands in this store, and Browse shows the row as "dead on source"
// with a one-click mirror search (mirrorFallback.ts does the searching).
//
// Classification is deliberately conservative — a false "dead" is worse
// than a missed one. Two signals exist, both requiring the site's own 404:
//  * the mirror run EXPLICITLY exhausted ("Mirror fallback found no copy",
//    appended by Downloader's #mirrorExhaustedError) — the search happened
//    and the failure was 404-shaped;
//  * Tailspace's own wording ("Tailspace has no image at the address its
//    page data names") — Tailspace has no mirrors by design.
// Anything else — a 403/503 challenge, a network failure, a single broken
// raw page, or a 404 with the mirror setting off — stays unmarked: the
// user can retry or search mirrors manually, and the row keeps its honor.
//
// Storage: chrome.storage.local, keys only (a few bytes per row, §8.1 fine
// with unlimitedStorage). Union, never deletes except an explicit Clear
// (a purged title can reappear on some mirrors, never on the dead source).
//
// IMPORTANT CONTEXT RULE (same as bookmarkQueue.ts): pure at module scope;
// chrome.storage is only touched inside functions, so the node test build
// imports the pure halves freely.

import { splitGalleryKey, toGalleryKey } from "../utils/siteKeys";

export const DEAD_MARKS_STORAGE = "nhdwDeadGalleries";
/** Keys are composite site:id strings; the cap keeps the store bounded. */
export const DEAD_MARKS_CAP = 2000;

/** Is this failure message the site's "this gallery is gone" answer? */
export function deadSignature(message: unknown): boolean {
    const text = String(message === undefined || message === null ? "" : message);
    if (!/404/.test(text)) return false;
    if (/Mirror fallback found no copy/.test(text)) return true;
    if (/Tailspace has no image at the address/.test(text)) return true;
    return false;
}

/**
 * Normalize one stored key by the siteKeys house rules: a bare id means the
 * default site (legacy convention), an empty site half becomes the default
 * site, and only a non-string or empty key is refused. The result is always
 * a composite "site:id".
 */
export function normalizeDeadMark(key: unknown): string | null {
    if (typeof key !== "string" || key.trim() === "") return null;
    const parts = splitGalleryKey(key);
    if (parts.id === "") return null;
    return parts.site + ":" + parts.id;
}

export function normalizeDeadMarks(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of value) {
        const key = normalizeDeadMark(raw);
        if (key !== null && !seen.has(key)) {
            seen.add(key);
            out.push(key);
        }
    }
    return out.sort((a, b) => a.localeCompare(b));
}

/**
 * Union, capped: insertion order is preserved (oldest marks fall off the
 * FRONT once the cap bites — the most recent survive). Sorting happens at
 * read time (normalizeDeadMarks), never here.
 */
export function mergeDeadMarks(existing: string[], incoming: string[], cap: number = DEAD_MARKS_CAP): string[] {
    const seen = new Set<string>();
    const merged: string[] = [];
    for (const key of [existing, incoming].flat()) {
        const normalized = normalizeDeadMark(key);
        if (normalized !== null && !seen.has(normalized)) {
            seen.add(normalized);
            merged.push(normalized);
        }
    }
    return merged.length > cap ? merged.slice(merged.length - cap) : merged;
}

// ------------------------------------------------------------- storage glue

export function readDeadMarks(): Promise<string[]> {
    return new Promise((resolve) => {
        try {
            chrome.storage.local.get({ [DEAD_MARKS_STORAGE]: [] }, (elems: any) => {
                resolve(normalizeDeadMarks(elems && elems[DEAD_MARKS_STORAGE]));
            });
        } catch (_) {
            resolve([]);
        }
    });
}

export function writeDeadMarks(keys: string[]): void {
    try {
        chrome.storage.local.set({ [DEAD_MARKS_STORAGE]: normalizeDeadMarks(keys) }, () => { /* saved */ });
    } catch (_) { /* session-only */ }
}

/** Fire-and-forget classifier hook: never throws, never blocks the pipeline. */
export function noteDeadCandidates(failed: Array<{ id: string | number; name?: string; error?: string; site?: string }>): void {
    void (async () => {
        const incoming: string[] = [];
        for (const entry of failed || []) {
            if (!entry || entry.id === undefined || entry.id === null) continue;
            if (deadSignature(entry.error)) {
                const site = typeof entry.site === "string" && entry.site !== "" ? entry.site : null;
                const key = normalizeDeadMark(toGalleryKey(entry.id, site));
                if (key !== null) incoming.push(key);
            }
        }
        if (incoming.length === 0) return;
        const existing = await readDeadMarks();
        writeDeadMarks(mergeDeadMarks(existing, incoming));
    })().catch(() => { /* bookkeeping only */ });
}
