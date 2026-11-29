// History merge (INDEXER_PLAN.md §5 History rail, phase 5): ONE list out of
// two stores — the visited log (IndexedDB, "opened this gallery") and the
// download history (chrome.storage.local, "this file finished downloading").
//
// Rules pinned here (tested in test/history-merge.test.js):
//  * The union is keyed by the composite "site:id" (siteKeys rule).
//  * A visited row carries its title/cover/pages/visit counts; a row that is
//    ONLY in the download history still appears — downloaded but never
//    visited is exactly what a queue-paste produces — with no visit data.
//  * The ✓ downloaded flag and the artifact name come ONLY from the download
//    history (the owner's rule: a green check means the file is really there).
//  * Sort: most recently visited first; never-visited rows follow by most
//    recently downloaded; ties break by key so the order is deterministic.
//
// IMPORTANT CONTEXT RULE: pure module — no chrome.*, no document.

import { VisitedEntry } from "../utils/visitedLog";
import { DownloadHistory } from "../utils/downloadHistory";
import { splitGalleryKey } from "../utils/siteKeys";

export interface MergedHistoryRow {
    /** Composite "site:id". */
    key: string;
    site: string;
    id: string;
    /** From the visit; "" when the row is download-history only. */
    title: string;
    cover: string;
    pages: number;
    /** Milliseconds since epoch; null when never visited. */
    lastVisited: number | null;
    visitCount: number;
    /** True only when the download history records this key. */
    downloaded: boolean;
    /** Artifact name as saved ("" when unknown). */
    artifact: string;
    /** When the download record was written; null when not downloaded. */
    downloadedAt: number | null;
}

export function mergeHistoryRows(visits: VisitedEntry[], history: DownloadHistory): MergedHistoryRow[] {
    const map = new Map<string, MergedHistoryRow>();
    for (const entry of Array.isArray(visits) ? visits : []) {
        if (!entry || typeof entry.key !== "string" || entry.key === "") {
            continue;
        }
        map.set(entry.key, {
            key: entry.key,
            site: entry.site,
            id: entry.id,
            title: typeof entry.title === "string" ? entry.title : "",
            cover: typeof entry.cover === "string" ? entry.cover : "",
            // VisitedInput.pages is "unknown page count" nullable; 0 means
            // unknown everywhere else in the library UI.
            pages: Number.isFinite(entry.pages) ? (entry.pages as number) : 0,
            lastVisited: entry.lastVisited,
            visitCount: entry.visitCount,
            downloaded: false,
            artifact: "",
            downloadedAt: null,
        });
    }
    if (history && typeof history === "object") {
        for (const key of Object.keys(history)) {
            const record: any = (history as any)[key];
            if (!record || typeof record !== "object") {
                continue;
            }
            const artifact = typeof record.filename === "string" ? record.filename : "";
            const when = Number.isFinite(record.when) ? record.when : null;
            const existing = map.get(key);
            if (existing) {
                existing.downloaded = true;
                existing.artifact = artifact;
                existing.downloadedAt = when;
                continue;
            }
            const parts = splitGalleryKey(key);
            map.set(key, {
                key: key,
                site: parts.site,
                id: parts.id,
                title: "",
                cover: "",
                pages: 0,
                lastVisited: null,
                visitCount: 0,
                downloaded: true,
                artifact: artifact,
                downloadedAt: when ?? null,
            });
        }
    }
    return Array.from(map.values()).sort((a, b) => {
        const aVisit = a.lastVisited === null ? 0 : a.lastVisited;
        const bVisit = b.lastVisited === null ? 0 : b.lastVisited;
        if (aVisit !== bVisit) return bVisit - aVisit;
        const aDone = a.downloadedAt === null ? 0 : a.downloadedAt;
        const bDone = b.downloadedAt === null ? 0 : b.downloadedAt;
        if (aDone !== bDone) return bDone - aDone;
        return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
}
