// Library tab (INDEXER_PLAN.md §5, Phase 1): a full-tab dashboard opened with
// chrome.tabs.create, same pattern as chapters.html. Five rail sections —
// Browse (the offline index), Bookmarks, History, Queue, Settings.
//
// Phase 1 scope: shell + Mihon-style rail + index import (§2 format, OPFS
// storage) + grid/list Browse with tag-chip AND filtering on bundled sample
// data. Bookmarks/History/Queue are stubs that move out of the panel later
// (§4); Send-to-queue is disabled until Phase 3.
//
// DOM discipline: every value from an imported index reaches the page via
// createElement + textContent — an imported file is untrusted input, never
// innerHTML.

import {
    GalleryRow,
    IndexFormatError,
    IndexMeta,
    IndexTag,
    ParsedIndex,
    TAG_NAMESPACES,
    namespaceLabel,
    parseIndexText,
    ROW,
    serializeIndex,
    TagNamespace,
} from "./indexFormat";
import { buildCrossLinks, CrossLinkMap, crossLinksFor } from "./crossLink";
import { mergeParsedIndexes } from "./deltaMerge";
import {
    InvertedIndex,
    SortMode,
    buildInvertedIndex,
    countByTag,
    filterRows,
    sortRowPositions,
} from "./invertedIndex";
import { buildSampleIndex } from "./sampleIndex";
import {
    deleteIndexFile,
    hasFullCatalogFile,
    libraryUsageEstimate,
    loadAllIndexes,
    saveFullCatalogFile,
    saveIndexFile,
} from "./libraryStore";
import {
    FullCatalogEnrichment,
    buildFullCatalogEntriesAsync,
    serializeFullCatalog,
} from "./fullCatalogExport";
import { normalizeTranslatorToken, normalizeTranslatorUrl, probeTranslator, TRANSLATOR_TOKEN_STORAGE, TRANSLATOR_TOKEN_URL_STORAGE, TRANSLATOR_URL_STORAGE } from "./translatorEndpoint";
import { composeGalleryKey, toGalleryKey } from "../utils/siteKeys";
import { clearVisits, listAllVisits, VisitedEntry } from "../utils/visitedLog";
import { DOWNLOAD_HISTORY_KEY } from "../utils/downloadHistory";
import type { BookmarkCandidate } from "../utils/bookmarkQueue";
import { candidateFromGalleryRow, chunkArray, SEND_CHUNK } from "./sendQueue";
import { WATCHES_STORAGE, WATCH_AUTO_REFRESH_STORAGE, WATCH_LAST_AUTO_REFRESH_STORAGE, isAutoRefreshDue, Watch, createWatch, sanitizeWatchList } from "./watches";
import { refreshWatch } from "./watchRefresh";
import { chooseDataRoot, clearDataRoot, dataRootStatus, DOWNLOAD_TO_ROOT_STORAGE, downloadToRootFlag, regrantDataRoot } from "./dataRoot";
import { DEAD_MARKS_STORAGE, mergeDeadMarks, normalizeDeadMarks, readDeadMarks, writeDeadMarks } from "./deadMarks";
import { buildMirrorSearchUrl } from "../utils/mirrorFallback";
import { API_KEY_STORAGE } from "../utils/apiAuth";
import { BYPASS_SAVE_AS_STORAGE } from "../background/downloadControl";
import { CACHE_CAP_STORAGE, DEFAULT_CACHE_MB, normalizeThumbMode, THUMB_MODE_STORAGE, ThumbMode } from "./thumbLru";
import {
    BookmarkItem,
    BookmarkState,
    SITE_FILTER_ALL,
    bookmarkFilterSites,
    bookmarkSelectionKeys,
    bookmarkSiteCounts,
    emptyBookmarkState,
    normalizeBookmarkSiteFilter,
    normalizeBookmarkState,
    parseGalleryInput,
    planBookmarkDownload
} from "../utils/bookmarkQueue";
import {
    BOOKMARK_PAGE_SIZE,
    BOOKMARK_QUERY_DEFAULTS,
    BookmarkQuery,
    bookmarkIsDownloaded,
    bookmarkQuerySummary,
    chunkBookmarkRows,
    isDefaultBookmarkQuery,
    nextBookmarkChunkSize,
    normalizeBookmarkQuery,
    queryBookmarks
} from "../utils/bookmarkFilters";
import { readListSettings } from "../utils/listSettings";
import { getActiveNhentaiTabId } from "../preview/activeTabGallery";
import { groupIdsBySite, QueueStartDeps, startQueueDownload } from "./queueStart";
import { BookmarkRowDeps, buildBookmarkRow, statusLabel } from "./queueRows";
import { BackupDeps, exportBackupFile, importBackupFile, importHitomiHistoryFile } from "./backupIO";
import { mergeHistoryRows, MergedHistoryRow } from "./historyMerge";
import {
    cacheStats,
    clearThumbCache,
    ensureCachedThumb,
    getThumbCapBytes,
    getThumbMode,
    hostGrantHint,
    pruneToCap,
    resolveCachedThumb,
    setThumbCapMb,
    setThumbMode,
} from "./thumbCache";

// ---------------------------------------------------------------- state

const WINDOW_STEP = 200; // same windowed rendering as the panel bookmark list
const VISITED_WINDOW = 200; // History rows per window (same pattern)

interface SourceState {
    meta: IndexMeta;
    tags: Map<number, IndexTag>;
    rows: GalleryRow[];
    inverted: InvertedIndex;
    counts: Map<number, number>;
    /** Tag ids ticked in the sidebar for this source (AND semantics). */
    activeChips: Set<number>;
    isSample: boolean;
}

let sources: SourceState[] = [];
let viewMode: "grid" | "list" = "grid";
let sortMode: SortMode = "newest";
let titleQuery = "";
let sourceFilter = ""; // "" = all sources, else a source slug
let shownCount = 0;
let avgMbPerPage = 45;
let sendingQueue = false; // one Send-to-queue run at a time (§8.9 chunked writes)
let thumbMode: ThumbMode = "cached"; // thumbnail source choice (loaded at boot)
let watches: Watch[] = []; // §6 saved tag combinations (storage-glued below)
let refreshBusy = false; // one watch refresh at a time — sequential by design
const watchDraft = { site: "", tagIds: new Set<number>() }; // Settings watch builder
let deadMarks: Set<string> = new Set(); // §8.3 composite keys the source no longer carries
let crossLinks: CrossLinkMap = new Map(); // §9 phase 6: title → other sources' rows
const selection = new Set<string>(); // composite keys, siteKeys.ts convention

function $(id: string): HTMLElement {
    const el = document.getElementById(id);
    if (!el) throw new Error("library.html is missing #" + id);
    return el;
}

// ------------------------------------------------------------- helpers

function buildSourceState(parsed: ParsedIndex, isSample: boolean): SourceState {
    const inverted = buildInvertedIndex(parsed.rows);
    return {
        meta: parsed.meta,
        tags: parsed.tags,
        rows: parsed.rows,
        inverted,
        counts: countByTag(inverted),
        activeChips: new Set<number>(),
        isSample,
    };
}

function totalRows(): number {
    let total = 0;
    for (const source of sources) total += source.rows.length;
    return total;
}

function formatDate(unix: number): string {
    const d = new Date(unix * 1000);
    return Number.isFinite(unix) && unix > 0 ? d.toISOString().slice(0, 10) : "—";
}

function formatSize(pages: number): string {
    const mb = pages * avgMbPerPage;
    if (mb >= 1024) return "≈ " + (mb / 1024).toFixed(1) + " GB";
    return "≈ " + Math.round(mb) + " MB";
}

/** Tier-3 thumbs are derived per source, never stored (INDEXER_PLAN.md §2). */
function coverUrl(site: string, mediaId: string, thumbExt?: string): string | null {
    if (site === "nhentai" && mediaId) {
        return "https://t.nhentai.net/galleries/" + mediaId + "/thumb." + (thumbExt || "jpg");
    }
    return null; // "sample" and future sources render the placeholder card
}

function placeholderInitials(title: string): string {
    const words = title.replace(/\[.*?\]/g, "").trim().split(/\s+/).filter((w) => w.length > 0);
    if (words.length === 0) return "·";
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[1][0]).toUpperCase();
}

/** §8.8 thumb cache: best-effort background fetch+store for next time. A
    failed fetch (host not granted, offline) changes nothing on screen. */
function queueThumbCache(url: string): void {
    void ensureCachedThumb(url).catch(() => { /* best-effort, never load-bearing */ });
}

/** Thumbnail source wiring (cache-first): in "cached" mode a hit serves the
    OPFS object URL directly — instant, and works with no internet; a miss
    loads live once and queues the background cache. In "live" mode every
    cover comes from the site and the cache is neither read nor written. */
function wireThumbSource(img: HTMLImageElement, url: string): void {
    if (thumbMode === "live") {
        img.src = url;
        return;
    }
    void (async () => {
        let objectUrl: string | null = null;
        try {
            objectUrl = await resolveCachedThumb(url);
        } catch (_) {
            objectUrl = null;
        }
        if (!img.isConnected) return;
        if (objectUrl) {
            img.src = objectUrl;
            return;
        }
        img.src = url;
        queueThumbCache(url);
    })();
}

// ------------------------------------------------------------- view model

interface RowRef {
    sourceIdx: number;
    rowIdx: number;
}

function computeView(): RowRef[] {
    const words = titleQuery.toLowerCase().split(/\s+/).filter((w) => w !== "");
    const refs: RowRef[] = [];
    sources.forEach((source, sourceIdx) => {
        if (sourceFilter !== "" && source.meta.site !== sourceFilter) return;
        const positions = filterRows(source.rows, source.inverted, {
            tagIds: Array.from(source.activeChips),
            titleWords: words,
        });
        sortRowPositions(positions, source.rows, sortMode);
        for (const rowIdx of positions) refs.push({ sourceIdx, rowIdx });
    });
    if (sortMode !== "title") return refs;
    // Cross-source title sort: merge the per-source runs. Rows stay tuples.
    return refs.sort((a, b) => {
        const ra = sources[a.sourceIdx].rows[a.rowIdx];
        const rb = sources[b.sourceIdx].rows[b.rowIdx];
        return ra[ROW.TITLE].localeCompare(rb[ROW.TITLE]);
    });
}

// ------------------------------------------------------------- rendering

function renderNotice(): void {
    const notice = $("libraryNotice");
    const sample = sources.some((s) => s.isSample);
    if (sample) {
        notice.textContent = "Showing the bundled sample library so the controls can be tried — import a real index file in Settings whenever one exists.";
        notice.classList.add("notice");
        notice.classList.remove("hint");
    } else {
        const parts = sources.map((s) => s.meta.site + " (" + s.rows.length.toLocaleString() + " titles)");
        notice.textContent = "Loaded " + parts.join(", ");
        notice.classList.remove("notice");
        notice.classList.add("hint");
    }
}

function renderChips(): void {
    const sidebar = $("chipSidebar");
    sidebar.textContent = "";
    sources.forEach((source, sourceIdx) => {
        const head = document.createElement("h3");
        head.textContent = source.meta.site + (source.isSample ? " · sample" : "");
        sidebar.appendChild(head);
        for (const ns of TAG_NAMESPACES) {
            const tagIds = Array.from(source.tags.keys()).filter((id) => source.tags.get(id)!.ns === ns);
            if (tagIds.length === 0) continue;
            const groupTitle = document.createElement("p");
            groupTitle.className = "chipGroupTitle";
            groupTitle.textContent = namespaceLabel(ns as TagNamespace);
            sidebar.appendChild(groupTitle);
            tagIds.sort((a, b) => source.tags.get(a)!.n.localeCompare(source.tags.get(b)!.n));
            for (const tagId of tagIds) {
                const tag = source.tags.get(tagId)!;
                const chip = document.createElement("button");
                chip.type = "button";
                chip.className = "chip" + (source.activeChips.has(tagId) ? " chipOn" : "");
                chip.textContent = tag.n + " · " + (source.counts.get(tagId) || 0).toLocaleString();
                chip.title = "Filter this source by " + tag.n + " (click again to clear)";
                chip.addEventListener("click", () => {
                    if (source.activeChips.has(tagId)) source.activeChips.delete(tagId);
                    else source.activeChips.add(tagId);
                    shownCount = WINDOW_STEP;
                    renderChips();
                    renderResults();
                });
                sidebar.appendChild(chip);
            }
        }
    });
    if (sidebar.children.length === 0) {
        const empty = document.createElement("p");
        empty.className = "hint";
        empty.textContent = "No tags — the loaded index carries none.";
        sidebar.appendChild(empty);
    }
}

function coverElement(site: string, mediaId: string, thumbExt: string | undefined, title: string, small: boolean): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = (small ? "coverSmall" : "cover") + " coverBox";
    const url = coverUrl(site, mediaId, thumbExt);
    if (url) {
        const img = document.createElement("img");
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        img.alt = "";
        img.addEventListener("load", () => wrap.classList.add("coverLoaded"));
        img.addEventListener("error", () => {
            img.remove();
            wrap.dataset.fallback = "1";
            wrap.textContent = placeholderInitials(title);
        });
        wireThumbSource(img, url);
        wrap.appendChild(img);
        const initials = document.createElement("span");
        initials.textContent = placeholderInitials(title);
        initials.setAttribute("aria-hidden", "true");
        wrap.appendChild(initials);
        return wrap;
    }
    wrap.textContent = placeholderInitials(title);
    return wrap;
}

function tagChipRow(source: SourceState, row: GalleryRow, max: number): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "rowTags";
    const tagIds = row[ROW.TAG_IDS].slice(0, max);
    for (const tagId of tagIds) {
        const tag = source.tags.get(tagId);
        if (!tag) continue;
        const chip = document.createElement("span");
        chip.className = "miniChip";
        chip.textContent = tag.n;
        wrap.appendChild(chip);
    }
    return wrap;
}

function rowKey(source: SourceState, row: GalleryRow): string {
    return composeGalleryKey(source.meta.site, row[ROW.ID]);
}

function renderResults(): void {
    const newKeys = new Set<string>();
    for (const watch of watches) {
        for (const key of watch.newKeys) newKeys.add(key);
    }
    const refs = computeView();
    const meta = $("resultsMeta");
    meta.textContent = refs.length === 0
        ? "Nothing matches the current filters."
        : "Showing " + Math.min(shownCount, refs.length).toLocaleString() + " of " + refs.length.toLocaleString() + " titles";
    const list = $("results");
    list.textContent = "";
    list.className = viewMode === "grid" ? "cardGrid" : "rowsList";

    const window_ = refs.slice(0, shownCount);
    for (const ref of window_) {
        const source = sources[ref.sourceIdx];
        const row = source.rows[ref.rowIdx];
        const key = rowKey(source, row);
        const card = document.createElement("div");
        card.className = viewMode === "grid" ? "card" : "row";

        const select = document.createElement("input");
        select.type = "checkbox";
        select.className = "rowSelect";
        select.checked = selection.has(key);
        select.setAttribute("aria-label", "Select " + row[ROW.TITLE]);
        select.addEventListener("change", () => {
            if (select.checked) selection.add(key);
            else selection.delete(key);
            renderSelectionBar();
        });
        card.appendChild(select);

        card.appendChild(coverElement(source.meta.site, row[ROW.MEDIA_ID], row[ROW.THUMB_EXT], row[ROW.TITLE], viewMode === "list"));

        const body = document.createElement("div");
        body.className = viewMode === "grid" ? "cardBody" : "rowBody";
        const title = document.createElement("p");
        title.className = viewMode === "grid" ? "cardTitle" : "rowTitle";
        title.textContent = row[ROW.TITLE];
        body.appendChild(title);
        if (newKeys.has(key)) {
            const badge = document.createElement("span");
            badge.className = "newChip";
            badge.textContent = "NEW";
            badge.title = "New since the last " + (watches.find((w) => w.newKeys.indexOf(key) !== -1) || { label: "watch" }).label + " refresh";
            body.appendChild(badge);
        }
        if (deadMarks.has(key)) {
            // §8.3: the source answered "gone" (all-pages 404, mirrors
            // exhausted) for this title. Flag it, and offer the mirror
            // search instead of a silent ghost row.
            const dead = document.createElement("span");
            dead.className = "deadChip";
            dead.textContent = "dead on source";
            dead.title = "A download attempt got the site's own not-found answer for every page and the mirror chain found no copy";
            body.appendChild(dead);
            const search = document.createElement("button");
            search.type = "button";
            search.className = "secondary";
            search.textContent = "Search mirrors";
            search.title = "Open this title's search on the sibling sites mirrorFallback knows";
            search.addEventListener("click", () => {
                const url = buildMirrorSearchUrl(source.meta.site, row[ROW.TITLE]);
                if (url) {
                    try { chrome.tabs.create({ url }); } catch (_) { window.open(url, "_blank"); }
                } else {
                    search.disabled = true;
                    search.title = "No mirror search is known for " + source.meta.site;
                }
            });
            body.appendChild(search);
        }
        // §9 phase 6: the same title on another imported source — an OFFLINE
        // pointer built from the indexes already held, unlike the network
        // mirror search. Click jumps to that source with the title searched.
        for (const link of crossLinksFor(crossLinks, source.meta.site, row[ROW.TITLE])) {
            const chip = document.createElement("button");
            chip.type = "button";
            chip.className = "miniChip crossChip";
            chip.textContent = "\u2194 " + link.site;
            chip.title = "This title is also in the " + link.site + " index (matched by title): jump there";
            chip.addEventListener("click", () => {
                sourceFilter = link.site;
                titleQuery = link.title;
                ($("titleSearch") as HTMLInputElement).value = link.title;
                ($("sourceFilter") as HTMLSelectElement).value = link.site;
                renderAll();
            });
            body.appendChild(chip);
        }
        if (viewMode === "list") body.appendChild(tagChipRow(source, row, 4));
        const line = document.createElement("p");
        line.className = "hint";
        line.textContent = source.meta.site + " · " + row[ROW.PAGES] + " pages · " + formatDate(row[ROW.UPLOADED]) + " · id " + row[ROW.ID];
        body.appendChild(line);
        if (viewMode === "grid") body.appendChild(tagChipRow(source, row, 3));
        card.appendChild(body);

        list.appendChild(card);
    }

    const more = $("showMore") as HTMLButtonElement;
    more.hidden = refs.length <= shownCount;
    more.textContent = "Show " + Math.min(WINDOW_STEP, Math.max(0, refs.length - shownCount)) + " more";
    renderSelectionBar();
}

function renderSelectionBar(): void {
    let titles = 0;
    let pages = 0;
    sources.forEach((source) => {
        for (const row of source.rows) {
            if (selection.has(rowKey(source, row))) {
                titles++;
                pages += row[ROW.PAGES];
            }
        }
    });
    const bar = $("selectionInfo");
    bar.textContent = titles === 0
        ? "Nothing selected."
        : titles.toLocaleString() + " selected — " + pages.toLocaleString() + " pages — " + formatSize(pages) + " at " + avgMbPerPage + " MB/page (rough)";
    const send = $("sendQueue") as HTMLButtonElement;
    send.disabled = sendingQueue || titles === 0;
    send.textContent = sendingQueue ? "Sending…" : "Send to queue";
    send.title = titles === 0
        ? "Select titles first"
        : "Bookmark the selection into the existing queue — the panel's Bookmark tab then downloads them (Item 48 splits mixed sources per site)";
}

// Send-to-queue (phase 3): the selection goes to the worker as bookmarkAdd
// candidates, in SEND_CHUNK-sized messages (§8.9 — never one giant storage
// write). The worker owns the store exactly as for a card's Bookmark click.
async function sendSelectionToQueue(): Promise<void> {
    if (sendingQueue || selection.size === 0) return;
    const candidates: BookmarkCandidate[] = [];
    sources.forEach((source) => {
        const tagNameOf = (tagId: number) => {
            const tag = source.tags.get(tagId);
            return tag ? tag.n : undefined;
        };
        for (const row of source.rows) {
            if (selection.has(rowKey(source, row))) {
                candidates.push(candidateFromGalleryRow(source.meta.site, row, tagNameOf));
            }
        }
    });
    if (candidates.length === 0) return;
    const info = $("selectionInfo");
    sendingQueue = true;
    renderSelectionBar();
    let added = 0;
    let duplicates = 0;
    let failed = 0;
    const chunks = chunkArray(candidates, SEND_CHUNK);
    for (let i = 0; i < chunks.length; i++) {
        info.textContent = "Sending " + candidates.length.toLocaleString() + " titles to the queue — batch " + (i + 1) + " of " + chunks.length + "…";
        try {
            const response = await new Promise<any>((resolve, reject) => {
                try {
                    chrome.runtime.sendMessage({ action: "bookmarkAdd", items: chunks[i] }, (reply: any) => {
                        let error: string | null = null;
                        try {
                            const lastError = chrome.runtime.lastError;
                            error = lastError && typeof lastError.message === "string" ? lastError.message : null;
                        } catch (_) { /* no runtime */ }
                        if (error) reject(new Error(error));
                        else resolve(reply);
                    });
                } catch (error) {
                    reject(error);
                }
            });
            if (response && response.result === "success") {
                added += Array.isArray(response.added) ? response.added.length : 0;
                duplicates += Array.isArray(response.duplicates) ? response.duplicates.length : 0;
            } else {
                failed += 1;
            }
        } catch (_) {
            failed += 1;
        }
    }
    sendingQueue = false;
    renderSelectionBar();
    if (failed === 0) {
        info.textContent = "Queue updated: " + added.toLocaleString() + " added" +
            (duplicates > 0 ? ", " + duplicates.toLocaleString() + " already in the queue (kept as-is)" : "") +
            ". Download them from the panel's Bookmark tab.";
    } else {
        info.textContent = "Queue updated with problems: " + added.toLocaleString() + " added, " +
            failed.toLocaleString() + " batch(es) refused — reopen the panel and check its Bookmark tab.";
    }
}

// ------------------------------------------------------------- watches

function loadWatches(): Promise<void> {
    return new Promise((resolve) => {
        try {
            chrome.storage.local.get({ [WATCHES_STORAGE]: [] }, (elems: any) => {
                watches = sanitizeWatchList(elems && elems[WATCHES_STORAGE]);
                resolve();
            });
        } catch (_) {
            watches = [];
            resolve();
        }
    });
}

function saveWatches(): void {
    try {
        chrome.storage.local.set({ [WATCHES_STORAGE]: watches }, () => { /* saved */ });
    } catch (_) { /* session-only */ }
}

function findSourceForSite(site: string): SourceState | null {
    for (const source of sources) {
        if (source.meta.site === site && !source.isSample) return source;
    }
    return null;
}

/** One sequential watch refresh (§6): engine → merge → OPFS save → badges. */
async function refreshOneWatch(watch: Watch): Promise<void> {
    const status = $("watchStatus");
    const source = findSourceForSite(watch.site);
    if (!source) {
        status.textContent = "The " + watch.site + " index is not imported — refresh needs the real index (the sample never refreshes).";
        return;
    }
    const apiKey = await new Promise<string>((resolve) => {
        try {
            chrome.storage.local.get({ [API_KEY_STORAGE]: "" }, (elems: any) => resolve(typeof elems[API_KEY_STORAGE] === "string" ? elems[API_KEY_STORAGE] : ""));
        } catch (_) {
            resolve("");
        }
    });
    status.textContent = "Refreshing " + watch.label + " (" + watch.site + ") — newest first, one tag at a time…";
    const outcome = await refreshWatch(watch, { site: source.meta.site, rows: source.rows, tags: source.tags }, {
        apiKey: apiKey || undefined,
        fetchImpl: typeof fetch === "function" ? fetch.bind(window) : undefined,
    });
    // Replace the source with the merged state and persist it.
    const meta: IndexMeta = {
        schema: source.meta.schema,
        site: source.meta.site,
        exported: source.meta.exported,
        count: outcome.rows.length,
        tagCount: outcome.tags.size,
    };
    const parsed: ParsedIndex = { meta, tags: outcome.tags, rows: outcome.rows };
    sources[sources.indexOf(source)] = buildSourceState(parsed, false);
    try {
        await saveIndexFile(meta.site, serializeIndex(parsed));
        if (await hasFullCatalogFile(meta.site)) {
            await exportFullCatalogForParsed(parsed);
        }
    } catch (error: any) {
        status.textContent = "Refresh merged in memory but saving failed: " + (error && error.message ? error.message : String(error));
    }
    watch.lastRefresh = Date.now();
    watch.lastError = outcome.stopped ? outcome.lines.join(" ") : "";
    watch.newKeys = outcome.newKeys;
    saveWatches();
    renderAll();
    renderSourceList();
    status.textContent = watch.label + ": " + outcome.lines.join(" · ");
}

async function refreshAllWatches(): Promise<void> {
    if (refreshBusy) return;
    refreshBusy = true;
    renderWatchBar();
    try {
        for (const watch of watches) {
            await refreshOneWatch(watch);
        }
    } finally {
        refreshBusy = false;
        renderWatchBar();
    }
}

function renderWatchBar(): void {
    const bar = $("watchBar");
    bar.textContent = "";
    const title = document.createElement("p");
    title.className = "chipGroupTitle";
    title.textContent = "Watches — saved tag combinations, refreshed newest-first";
    bar.appendChild(title);
    if (watches.length === 0) {
        const empty = document.createElement("p");
        empty.className = "hint";
        empty.textContent = "None yet — create one in Settings, e.g. vanilla + english on nhentai, then Refresh all walks each tag's newest listings and stops at what the index already knows.";
        bar.appendChild(empty);
    }
    for (const watch of watches) {
        const row = document.createElement("div");
        row.className = "watchRow";
        const label = document.createElement("span");
        label.className = "watchLabel";
        const fresh = watch.newKeys.length;
        label.textContent = watch.label + " · " + watch.site + (fresh > 0 ? " · " + fresh.toLocaleString() + " new" : "");
        row.appendChild(label);
        const refresh = document.createElement("button");
        refresh.type = "button";
        refresh.className = "secondary";
        refresh.textContent = "Refresh";
        refresh.disabled = refreshBusy || !findSourceForSite(watch.site);
        refresh.title = findSourceForSite(watch.site) ? "Walk this watch's tags newest-first and merge the new titles" : "Import the " + watch.site + " index first";
        refresh.addEventListener("click", () => {
            void (async () => {
                refreshBusy = true;
                renderWatchBar();
                try {
                    await refreshOneWatch(watch);
                } finally {
                    refreshBusy = false;
                    renderWatchBar();
                }
            })();
        });
        row.appendChild(refresh);
        if (fresh > 0) {
            const clear = document.createElement("button");
            clear.type = "button";
            clear.className = "secondary";
            clear.textContent = "Clear new";
            clear.title = "The new marks were seen — forget them until the next refresh";
            clear.addEventListener("click", () => {
                watch.newKeys = [];
                saveWatches();
                renderWatchBar();
                renderResults();
            });
            row.appendChild(clear);
        }
        if (watch.lastError) {
            const warn = document.createElement("p");
            warn.className = "bad";
            warn.textContent = watch.lastError;
            row.appendChild(warn);
        } else if (watch.lastRefresh) {
            const when = document.createElement("p");
            when.className = "hint";
            when.textContent = "Last refreshed " + new Date(watch.lastRefresh).toISOString().slice(0, 16).replace("T", " ");
            row.appendChild(when);
        }
        bar.appendChild(row);
    }
    const actions = document.createElement("div");
    actions.className = "buttons";
    const refreshAll = document.createElement("button");
    refreshAll.type = "button";
    refreshAll.textContent = "Refresh all";
    refreshAll.disabled = refreshBusy || watches.length === 0;
    refreshAll.title = "Sequential by design: one tag listing at a time, never parallel (§6)";
    refreshAll.addEventListener("click", () => {
        void refreshAllWatches();
    });
    actions.appendChild(refreshAll);
    bar.appendChild(actions);
    const status = document.createElement("p");
    status.id = "watchStatus";
    status.className = "hint";
    bar.appendChild(status);
}

// ------------------------------------------------------------- history

let visitedShown = VISITED_WINDOW;

async function renderVisited(): Promise<void> {
    const list = $("visitedList");
    const counts = $("historyCounts");
    // §5 History rail (phase 5): ONE list from two stores — the visited log
    // and the download history — through the shared pure merge
    // (historyMerge.ts, tested). A download with no visit still appears
    // (queue-paste downloads never visit), and the ✓ means the file is
    // really there, regardless of a visit.
    let visits: VisitedEntry[] = [];
    let history: any = {};
    try {
        visits = await listAllVisits();
    } catch (_) { /* an unreadable log merges as empty */ }
    try {
        history = await new Promise((resolve) => {
            try {
                chrome.storage.local.get({ [DOWNLOAD_HISTORY_KEY]: {} }, (elems: any) => {
                    resolve(elems && elems[DOWNLOAD_HISTORY_KEY] ? elems[DOWNLOAD_HISTORY_KEY] : {});
                });
            } catch (_) {
                resolve({});
            }
        });
    } catch (_) { /* history is optional context for this list */ }
    const merged: MergedHistoryRow[] = mergeHistoryRows(visits, history);
    const visitedTotal = merged.filter((row) => row.lastVisited !== null).length;
    const downloadedTotal = merged.filter((row) => row.downloaded).length;
    const ghostTotal = merged.filter((row) => row.downloaded && row.lastVisited === null).length;
    counts.textContent = merged.length === 0
        ? "Nothing recorded yet — open a gallery page on a supported site and it lands here; finished downloads appear too."
        : merged.length.toLocaleString() + " titles · " + visitedTotal.toLocaleString() + " visited · "
            + downloadedTotal.toLocaleString() + " downloaded ✓"
            + (ghostTotal > 0 ? " (" + ghostTotal.toLocaleString() + " downloaded without a visit)" : "")
            + " · " + Math.min(merged.length, visitedShown).toLocaleString() + " shown.";
    list.textContent = "";
    for (const entry of merged.slice(0, visitedShown)) {
        const row = document.createElement("div");
        row.className = "row";
        const cover = document.createElement("div");
        cover.className = "coverSmall coverBox";
        if (entry.cover) {
            // The visit stored its own cover URL; render it directly.
            const img = document.createElement("img");
            img.loading = "lazy";
            img.referrerPolicy = "no-referrer";
            img.alt = "";
            img.addEventListener("load", () => cover.classList.add("coverLoaded"));
            img.addEventListener("error", () => img.remove());
            wireThumbSource(img, entry.cover);
            cover.appendChild(img);
        }
        const initials = document.createElement("span");
        initials.setAttribute("aria-hidden", "true");
        initials.textContent = placeholderInitials(entry.title || entry.key);
        cover.appendChild(initials);
        row.appendChild(cover);

        const body = document.createElement("div");
        body.className = "rowBody";
        const title = document.createElement("p");
        title.className = "rowTitle";
        title.textContent = entry.title || entry.site + ":" + entry.id;
        body.appendChild(title);
        const line = document.createElement("p");
        line.className = "hint";
        const bits: string[] = [entry.site + " · " + entry.id];
        if (entry.lastVisited !== null) {
            bits.push("visited " + (entry.visitCount === 1 ? "once" : entry.visitCount + " times")
                + " · last " + formatDate(Math.floor(entry.lastVisited / 1000)));
        } else {
            bits.push("downloaded without a visit");
        }
        line.textContent = bits.join(" · ");
        body.appendChild(line);
        row.appendChild(body);

        if (entry.downloaded) {
            const mark = document.createElement("span");
            mark.className = "downloadedMark";
            mark.textContent = "✓ downloaded";
            mark.title = entry.artifact !== ""
                ? "This title finished downloading: " + entry.artifact
                : "This title finished downloading (download history)";
            row.appendChild(mark);
        }
        // One-click Bookmark (§5 History rail): sends the visited title to the
        // queue and resolves its metadata through the open site tab, exactly
        // like the paste box. The row keeps its button state locally.
        const actions = document.createElement("div");
        actions.className = "buttons";
        const bookmarkButton = document.createElement("button");
        bookmarkButton.type = "button";
        bookmarkButton.className = "secondary";
        bookmarkButton.textContent = "Bookmark";
        bookmarkButton.title = "Add this title to the bookmark queue (the Queue section manages it)";
        bookmarkButton.addEventListener("click", () => {
            bookmarkButton.disabled = true;
            // Composite key: the worker splits it into site + id, so a
            // non-nhentai visit lands on its own site (house siteKeys rule).
            const entryKey = composeGalleryKey(entry.site, entry.id);
            sendWorker({
                action: "bookmarkAdd",
                items: [{ id: entryKey, source: "paste" as const, sourceUrl: "" }]
            }).then((response) => {
                if (response === null) {
                    bookmarkButton.disabled = false;
                    bookmarkButton.title = "The extension worker did not answer";
                    return;
                }
                bookmarkButton.textContent = "Queued ✓";
                void sendWorker({ action: "bookmarkEnrich", ids: [entryKey] });
            });
        });
        actions.appendChild(bookmarkButton);
        row.appendChild(actions);
        list.appendChild(row);
    }
    const more = $("visitedMore") as HTMLButtonElement;
    more.hidden = merged.length <= visitedShown;
    more.textContent = "Show " + Math.min(VISITED_WINDOW, Math.max(0, merged.length - visitedShown)) + " more";
}

// ------------------------------------------------------------- settings

function renderSourceList(): void {
    const host = $("sourceList");
    host.textContent = "";
    const imported = sources.filter((s) => !s.isSample);
    if (imported.length === 0) {
        const p = document.createElement("p");
        p.className = "hint";
        p.textContent = "No imported index yet — Browse is running on the bundled sample.";
        host.appendChild(p);
    }
    for (const source of imported) {
        const line = document.createElement("div");
        line.className = "sourceLine";
        const label = document.createElement("span");
        label.textContent = source.meta.site + " — " + source.rows.length.toLocaleString() + " titles, " + source.tags.size.toLocaleString() + " tags (exported " + (source.meta.exported || "unknown date") + ")";
        line.appendChild(label);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "secondary";
        remove.textContent = "Remove";
        remove.addEventListener("click", async () => {
            try {
                await deleteIndexFile(source.meta.site);
            } catch (_) { /* fall through to reload anyway */ }
            await reloadFromStore();
            setImportStatus("Removed the " + source.meta.site + " index.", false);
        });
        line.appendChild(remove);
        host.appendChild(line);
    }
}

function setImportStatus(text: string, bad: boolean): void {
    const status = $("importStatus");
    status.textContent = text;
    status.className = bad ? "bad" : "hint";
}

async function reloadFromStore(): Promise<void> {
    const loaded = await loadAllIndexes();
    sources = [];
    let loadProblems = 0;
    for (const item of loaded) {
        try {
            sources.push(buildSourceState(parseIndexText(item.text), false));
        } catch (_) {
            loadProblems++;
        }
    }
    if (sources.length === 0) sources.push(buildSourceState(buildSampleIndex(), true));
    // §9 phase 6: rebuild the title cross-links whenever any index changed.
    crossLinks = buildCrossLinks(sources.map((source) => ({ site: source.meta.site, isSample: source.isSample, rows: source.rows })));
    resetFilters();
    renderAll();
    renderSourceList();
    if (loadProblems > 0) setImportStatus(loadProblems + " stored index file(s) could not be parsed and were skipped.", true);
    else setImportStatus("", false);
}

async function importIndexFile(file: File): Promise<void> {
    setImportStatus("Reading " + file.name + "…", false);
    let text: string;
    try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer.slice(0, 2));
        if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
            const DS = (window as any).DecompressionStream;
            if (typeof DS !== "function") throw new Error("This browser cannot decompress gzip — import the .jsonl unpacked instead.");
            const stream = new Blob([buffer]).stream().pipeThrough(new DS("gzip"));
            text = await new Response(stream).text();
        } else {
            text = await new Blob([buffer]).text();
        }
    } catch (error: any) {
        setImportStatus("Could not read the file: " + (error && error.message ? error.message : String(error)), true);
        return;
    }
    try {
        const parsed = parseIndexText(text);
        if (parsed.meta.delta === true) {
            // Delta update (§9 phase 6): fold into the stored index of the
            // same site instead of replacing it. No base yet → refuse with
            // the reason; the delta alone is not a browsable source.
            const base = sources.find((candidate) => candidate.meta.site === parsed.meta.site && !candidate.isSample);
            if (!base) {
                setImportStatus("Import refused: this file is a delta for " + parsed.meta.site + ", but no full " + parsed.meta.site + " index is stored yet — import the full index first.", true);
                return;
            }
            const merged = mergeParsedIndexes({ meta: base.meta, tags: base.tags, rows: base.rows }, parsed);
            await saveIndexFile(parsed.meta.site, serializeIndex(merged));
            if (await hasFullCatalogFile(parsed.meta.site)) {
                await exportFullCatalogForParsed(merged);
            }
            await reloadFromStore();
            const added = merged.rows.length - base.rows.length;
            setImportStatus("Delta merged into " + parsed.meta.site + ": " + Math.max(0, added).toLocaleString() + " new title(s), "
                + (parsed.rows.length - Math.max(0, added)).toLocaleString() + " updated, "
                + merged.rows.length.toLocaleString() + " titles total.", false);
            return;
        }
        await saveIndexFile(parsed.meta.site, text);
        if (await hasFullCatalogFile(parsed.meta.site)) {
            await exportFullCatalogForParsed(parsed);
        }
        await reloadFromStore();
        setImportStatus("Imported " + parsed.meta.site + ": " + parsed.rows.length.toLocaleString() + " titles, " + parsed.tags.size.toLocaleString() + " tags. Browse now runs on it.", false);
    } catch (error: any) {
        setImportStatus("Import refused: " + (error instanceof IndexFormatError || (error && error.message) ? error.message : String(error)), true);
    }
}

async function collectFullCatalogEnrichments(): Promise<Record<string, FullCatalogEnrichment>> {
    const enrichments: Record<string, FullCatalogEnrichment> = {};
    try {
        const visits = await listAllVisits();
        for (const visit of visits) {
            if (!visit || !visit.key) continue;
            enrichments[visit.key] = {
                coverUrl: visit.cover || undefined,
                sourceUrl: visit.sourceUrl || undefined,
            };
        }
    } catch (_) { /* visited log is optional enrichment */ }
    for (const item of bookmarkState.items) {
        const key = toGalleryKey(item.id, item.site);
        if (!key) continue;
        const prev = enrichments[key] || {};
        enrichments[key] = {
            coverUrl: prev.coverUrl || item.thumbnail || undefined,
            sourceUrl: prev.sourceUrl || item.sourceUrl || undefined,
        };
    }
    return enrichments;
}

async function exportFullCatalogForParsed(
    parsed: ParsedIndex,
    preloadedEnrichments?: Record<string, FullCatalogEnrichment>
): Promise<{ fileName: string; count: number }> {
    const enrichments = preloadedEnrichments || await collectFullCatalogEnrichments();
    const entries = await buildFullCatalogEntriesAsync(parsed, { enrichments });
    const text = serializeFullCatalog(parsed.meta.site, entries);
    const fileName = await saveFullCatalogFile(parsed.meta.site, text);
    return { fileName, count: entries.length };
}

async function exportAllFullCatalogs(button: HTMLButtonElement): Promise<void> {
    const imported = sources.filter((s) => !s.isSample);
    if (imported.length === 0) {
        setImportStatus("Import at least one .jsonl index before exporting librarian .full.jsonl files.", true);
        return;
    }
    button.disabled = true;
    try {
        setImportStatus("Exporting librarian .full.jsonl companion file(s)…", false);
        const enrichments = await collectFullCatalogEnrichments();
        const summaries: string[] = [];
        for (const source of imported) {
            const res = await exportFullCatalogForParsed(
                { meta: source.meta, tags: source.tags, rows: source.rows },
                enrichments
            );
            summaries.push(res.fileName + " (" + res.count.toLocaleString() + " titles)");
        }
        setImportStatus("Exported librarian full metadata: " + summaries.join(", ") + ".", false);
    } catch (error: any) {
        setImportStatus("Full metadata export failed: " + (error && error.message ? error.message : String(error)), true);
    } finally {
        button.disabled = false;
    }
}

async function refreshUsage(): Promise<void> {
    const usage = await libraryUsageEstimate();
    const line = $("storageUsage");
    if (!usage) {
        line.textContent = "";
        return;
    }
    line.textContent = "Extension storage: " + (usage.usage / (1024 * 1024)).toFixed(1) + " MB used of " + (usage.quota / (1024 * 1024)).toFixed(0) + " MB reported.";
}

// ------------------------------------------------------------- data root

/** §7.3 toggle follows the data root live: choosing / re-granting / clearing
    the root mid-session must enable or disable the checkbox NOW, not after a
    reload (review fix — it used to be evaluated once at wireSettings). */
async function refreshDestinationToggle(): Promise<void> {
    const toRoot = $("downloadToRoot") as HTMLInputElement;
    try {
        const status = await dataRootStatus();
        toRoot.disabled = !status.usable;
        toRoot.title = status.usable
            ? "Finished ZIP/CBZ/PDF files are written into the data root (raw mode still uses the browser download manager)"
            : "Choose a data root folder first — the redirect writes into it";
    } catch (_) {
        toRoot.disabled = true;
    }
}

async function refreshDataRootStatus(): Promise<void> {
    const status = $("dataRootStatus");
    const choose = $("dataRootChoose") as HTMLButtonElement;
    const regrant = $("dataRootRegrant") as HTMLButtonElement;
    const clear = $("dataRootClear") as HTMLButtonElement;
    let outcome: Awaited<ReturnType<typeof dataRootStatus>>;
    try {
        outcome = await dataRootStatus();
    } catch (error: any) {
        status.textContent = "The data-root status could not be read: " + (error && error.message ? error.message : String(error));
        choose.disabled = true;
        regrant.hidden = true;
        clear.hidden = true;
        void refreshDestinationToggle();
        return;
    }
    choose.disabled = !outcome.supported;
    regrant.hidden = !(outcome.configured && outcome.permission === "prompt");
    clear.hidden = !outcome.configured;
    void refreshDestinationToggle();
    if (!outcome.supported) {
        status.textContent = "This browser has no folder picker (File System Access API) — data stays in browser-internal storage. Chromium only; the Firefox build always uses browser storage.";
        return;
    }
    if (!outcome.configured) {
        status.textContent = "Using browser-internal storage. Choosing a folder moves imported indexes and cached thumbnails to a real location that survives extension-folder changes (§8.2).";
        return;
    }
    const name = outcome.name ? '"' + outcome.name + '"' : "the chosen folder";
    if (outcome.usable) {
        status.textContent = "Using " + name + " — indexes live in its library/ folder, thumbnails in its thumbs/ folder.";
    } else {
        status.textContent = name + " is chosen but access needs re-granting — until then browser-internal storage is used and nothing is lost.";
    }
}

function wireDataRoot(): void {
    $("dataRootChoose").addEventListener("click", () => {
        void (async () => {
            const choose = $("dataRootChoose") as HTMLButtonElement;
            choose.disabled = true;
            try {
                const outcome = await chooseDataRoot();
                if (outcome.ok) {
                    $("dataRootStatus").textContent = "Using \"" + (outcome.name || "the chosen folder") + "\" — copied " +
                        outcome.migrated!.library + " index file(s) and " + outcome.migrated!.thumbs + " cached thumbnail(s) into it.";
                    await reloadFromStore();
                    refreshThumbCacheStatus();
                    refreshUsage();
                } else {
                    $("dataRootStatus").textContent = outcome.error || "the folder was not chosen";
                }
            } finally {
                await refreshDataRootStatus();
            }
        })();
    });
    $("dataRootRegrant").addEventListener("click", () => {
        void (async () => {
            const outcome = await regrantDataRoot();
            if (outcome.ok) {
                $("dataRootStatus").textContent = "Access re-granted — back to \"" + (outcome.name || "the chosen folder") + "\".";
                await reloadFromStore();
                refreshThumbCacheStatus();
            } else {
                $("dataRootStatus").textContent = outcome.error || "the grant was not given";
            }
            await refreshDataRootStatus();
        })();
    });
    $("dataRootClear").addEventListener("click", () => {
        if (!window.confirm("Stop using the chosen folder? The folder and everything in it stays untouched; the library goes back to browser-internal storage.")) return;
        void (async () => {
            await clearDataRoot();
            $("dataRootStatus").textContent = "Back to browser-internal storage. The chosen folder was not modified.";
            await reloadFromStore();
            refreshThumbCacheStatus();
            refreshUsage();
            await refreshDataRootStatus();
        })();
    });
}

async function refreshThumbCacheStatus(): Promise<void> {
    const line = $("thumbCacheStatus");
    try {
        const stats = await cacheStats();
        const capBytes = await getThumbCapBytes();
        const capMb = capBytes / (1024 * 1024);
        let text = stats.entries === 0
            ? "No thumbnails cached yet — browse Browse and covers are kept as you go."
            : stats.entries.toLocaleString() + " thumbnails cached (" + (stats.bytes / (1024 * 1024)).toFixed(1) + " MB)";
        text += " · cap " + (capMb >= 1024 ? (capMb / 1024).toFixed(1) + " GB" : capMb + " MB") + (capMb === 0 ? " (cache disabled)" : "");
        text += " · source: " + (thumbMode === "live" ? "live only (stored covers kept, unused)" : "cached first, live fallback");
        if (capMb > 0) {
            const hint = await hostGrantHint("https://t.nhentai.net/galleries/m1/thumb.jpg");
            if (hint) text += " · " + hint;
        }
        line.textContent = text;
    } catch (error: any) {
        line.textContent = "The thumbnail cache is unavailable here: " + (error && error.message ? error.message : String(error));
    }
}

// ------------------------------------------------------------- filters

function resetFilters(): void {
    for (const source of sources) source.activeChips.clear();
    titleQuery = "";
    sourceFilter = "";
    sortMode = "newest";
    shownCount = WINDOW_STEP;
    ($("titleSearch") as HTMLInputElement).value = "";
    ($("sourceFilter") as HTMLSelectElement).value = "";
    ($("sortMode") as HTMLSelectElement).value = "newest";
}

function renderSourceFilterOptions(): void {
    const select = $("sourceFilter") as HTMLSelectElement;
    select.textContent = "";
    const all = document.createElement("option");
    all.value = "";
    all.textContent = "All sources";
    select.appendChild(all);
    for (const source of sources) {
        const option = document.createElement("option");
        option.value = source.meta.site;
        option.textContent = source.meta.site + (source.isSample ? " (sample)" : "");
        select.appendChild(option);
    }
    // The rebuild must restore the CURRENT filter (a cross-link jump sets
    // sourceFilter and re-renders — without this the dropdown displayed
    // "All sources" while the view was filtered to the linked site).
    select.value = sourceFilter;
}

function renderAll(): void {
    renderNotice();
    renderSourceFilterOptions();
    renderWatchBar();
    renderChips();
    shownCount = WINDOW_STEP;
    renderResults();
}

// ------------------------------------------------------------- wiring

function applyDarkMode(on: boolean): void {
    document.documentElement.id = on ? "htmlDark" : "htmlLight";
}

function wireTheme(): void {
    try {
        chrome.storage.sync.get({ darkMode: false }, (elems: any) => applyDarkMode(!!elems.darkMode));
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === "sync" && changes && changes.darkMode) applyDarkMode(!!changes.darkMode.newValue);
        });
    } catch (_) { /* keep the light theme when storage is unavailable */ }
}

function wireRail(): void {
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("#rail button[data-section]"));
    const show = (name: string) => {
        for (const button of buttons) {
            const target = button.dataset.section!;
            button.classList.toggle("active", target === name);
            button.setAttribute("aria-current", target === name ? "page" : "false");
        }
        for (const section of Array.from(document.querySelectorAll<HTMLElement>("#libraryContent > section[data-name]"))) {
            section.hidden = section.dataset.name !== name;
        }
        if (name === "bookmarks") renderBookmarkGrid();
        if (name === "history") {
            visitedShown = VISITED_WINDOW;
            void renderVisited();
        }
        if (name === "queue") renderQueue();
        if (name === "settings") {
            renderSourceList();
            renderWatchSettings();
            refreshDataRootStatus();
            refreshDeadMarksStatus();
            refreshUsage();
            refreshThumbCacheStatus();
        }
    };
    for (const button of buttons) button.addEventListener("click", () => show(button.dataset.section!));
}

function wireBrowse(): void {
    let debounce: number | undefined;
    $("titleSearch").addEventListener("input", (event) => {
        titleQuery = (event.target as HTMLInputElement).value;
        window.clearTimeout(debounce);
        debounce = window.setTimeout(() => {
            shownCount = WINDOW_STEP;
            renderResults();
        }, 200);
    });
    $("sourceFilter").addEventListener("change", (event) => {
        sourceFilter = (event.target as HTMLSelectElement).value;
        shownCount = WINDOW_STEP;
        renderResults();
    });
    $("sortMode").addEventListener("change", (event) => {
        sortMode = (event.target as HTMLSelectElement).value as SortMode;
        shownCount = WINDOW_STEP;
        renderResults();
    });
    const gridButton = $("viewGrid") as HTMLButtonElement;
    const listButton = $("viewList") as HTMLButtonElement;
    const setView = (mode: "grid" | "list") => {
        viewMode = mode;
        gridButton.setAttribute("aria-pressed", String(mode === "grid"));
        listButton.setAttribute("aria-pressed", String(mode === "list"));
        renderResults();
    };
    gridButton.addEventListener("click", () => setView("grid"));
    listButton.addEventListener("click", () => setView("list"));
    setView("grid");

    $("clearFilters").addEventListener("click", () => {
        resetFilters();
        renderAll();
    });
    $("showMore").addEventListener("click", () => {
        shownCount += WINDOW_STEP;
        renderResults();
    });
    $("selectDisplayed").addEventListener("click", () => {
        const refs = computeView().slice(0, shownCount);
        for (const ref of refs) {
            const source = sources[ref.sourceIdx];
            selection.add(rowKey(source, source.rows[ref.rowIdx]));
        }
        renderResults();
    });
    $("clearSelection").addEventListener("click", () => {
        selection.clear();
        renderResults();
    });
    $("sendQueue").addEventListener("click", () => {
        void sendSelectionToQueue();
    });
}

function renderWatchSettings(): void {
    const sourceSelect = $("watchSource") as HTMLSelectElement;
    const imported = sources.filter((s) => !s.isSample);
    sourceSelect.textContent = "";
    const none = document.createElement("option");
    none.value = "";
    none.textContent = imported.length === 0 ? "Import an index first" : "Choose a source…";
    sourceSelect.appendChild(none);
    for (const source of imported) {
        const option = document.createElement("option");
        option.value = source.meta.site;
        option.textContent = source.meta.site;
        if (watchDraft.site === source.meta.site) option.selected = true;
        sourceSelect.appendChild(option);
    }

    const chosen = $("watchChosen");
    chosen.textContent = "";
    for (const tagId of watchDraft.tagIds) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip chipOn";
        const source = findSourceForSite(watchDraft.site);
        chip.textContent = source && source.tags.get(tagId) ? source.tags.get(tagId)!.n : "tag " + tagId;
        chip.title = "Remove from the watch";
        chip.addEventListener("click", () => {
            watchDraft.tagIds.delete(tagId);
            renderWatchSettings();
        });
        chosen.appendChild(chip);
    }

    const create = $("watchCreate") as HTMLButtonElement;
    create.disabled = watchDraft.site === "" || watchDraft.tagIds.size === 0;
    create.textContent = "Create watch";

    const list = $("watchList");
    list.textContent = "";
    if (watches.length === 0) {
        const empty = document.createElement("p");
        empty.className = "hint";
        empty.textContent = "No watches yet.";
        list.appendChild(empty);
    }
    for (const watch of watches) {
        const line = document.createElement("div");
        line.className = "sourceLine";
        const label = document.createElement("span");
        label.textContent = watch.label + " on " + watch.site + (watch.newKeys.length > 0 ? " — " + watch.newKeys.length.toLocaleString() + " new" : "");
        line.appendChild(label);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "secondary";
        remove.textContent = "Remove";
        remove.addEventListener("click", () => {
            watches = watches.filter((w) => w.id !== watch.id);
            saveWatches();
            renderWatchSettings();
            renderWatchBar();
            renderResults();
        });
        line.appendChild(remove);
        list.appendChild(line);
    }
}

function wireWatchSettings(): void {
    const sourceSelect = $("watchSource") as HTMLSelectElement;
    sourceSelect.addEventListener("change", () => {
        watchDraft.site = sourceSelect.value;
        watchDraft.tagIds.clear();
        renderWatchSettings();
    });
    const search = $("watchTagSearch") as HTMLInputElement;
    const results = $("watchTagResults");
    search.addEventListener("input", () => {
        results.textContent = "";
        const source = findSourceForSite(watchDraft.site);
        if (!source) return;
        const needle = search.value.trim().toLowerCase();
        if (needle === "") return;
        const matches = Array.from(source.tags.values())
            .filter((tag) => tag.n.toLowerCase().indexOf(needle) !== -1)
            .sort((a, b) => b.c - a.c)
            .slice(0, 40);
        for (const tag of matches) {
            const chip = document.createElement("button");
            chip.type = "button";
            chip.className = "chip" + (watchDraft.tagIds.has(tag.id) ? " chipOn" : "");
            chip.textContent = tag.n + " · " + tag.c.toLocaleString();
            chip.addEventListener("click", () => {
                if (watchDraft.tagIds.has(tag.id)) watchDraft.tagIds.delete(tag.id);
                else watchDraft.tagIds.add(tag.id);
                renderWatchSettings();
            });
            results.appendChild(chip);
        }
        if (matches.length === 0) {
            const none = document.createElement("p");
            none.className = "hint";
            none.textContent = "No tag in this source's dictionary matches.";
            results.appendChild(none);
        }
    });
    $("watchCreate").addEventListener("click", () => {
        const source = findSourceForSite(watchDraft.site);
        if (!source || watchDraft.tagIds.size === 0) return;
        const names = Array.from(watchDraft.tagIds).map((id) => {
            const tag = source.tags.get(id);
            return tag ? tag.n : "tag " + id;
        });
        const watch = createWatch("w" + Date.now().toString(36), source.meta.site, Array.from(watchDraft.tagIds), names.join(" + "), Date.now());
        watches.push(watch);
        saveWatches();
        watchDraft.site = "";
        watchDraft.tagIds.clear();
        search.value = "";
        $("watchTagResults").textContent = "";
        renderWatchSettings();
        renderWatchBar();
    });
    const bypass = $("bypassSaveAs") as HTMLInputElement;
    try {
        chrome.storage.local.get({ [BYPASS_SAVE_AS_STORAGE]: false }, (elems: any) => {
            bypass.checked = !!elems && elems[BYPASS_SAVE_AS_STORAGE] === true;
        });
    } catch (_) {
        bypass.checked = false;
    }
    bypass.addEventListener("change", () => {
        try {
            chrome.storage.local.set({ [BYPASS_SAVE_AS_STORAGE]: bypass.checked }, () => { /* saved */ });
        } catch (_) { /* session-only */ }
    });
}

// ------------------------------------------------- watch auto-refresh (§9)

let watchAutoRefreshEnabled = false;

function runAutoRefreshIfDue(reason: string): void {
    if (!watchAutoRefreshEnabled || refreshBusy || watches.length === 0) {
        return;
    }
    try {
        chrome.storage.local.get({ [WATCH_LAST_AUTO_REFRESH_STORAGE]: 0 }, (elems: any) => {
            // The due decision is the shared pure rule (watches.ts): the
            // alarm nudge, the tab open and the settings toggle can overlap
            // and must all answer identically. refreshBusy guards the tiny
            // window before the first walk stamps.
            if (!isAutoRefreshDue(elems ? elems[WATCH_LAST_AUTO_REFRESH_STORAGE] : 0, Date.now())) {
                return;
            }
            void refreshAllWatches().then(() => {
                try {
                    chrome.storage.local.set({ [WATCH_LAST_AUTO_REFRESH_STORAGE]: Date.now() }, () => { /* stamped */ });
                } catch (_) { /* session-only */ }
            }).catch(() => { /* the watch bar already showed the failure */ });
        });
    } catch (_) { /* no storage: manual refresh stands */ }
    void reason; // named for the debug path; no telemetry leaves this page
}

function wireWatchAutoRefresh(): void {
    const box = $("watchAutoRefresh") as HTMLInputElement;
    try {
        chrome.storage.local.get({ [WATCH_AUTO_REFRESH_STORAGE]: false }, (elems: any) => {
            watchAutoRefreshEnabled = !!(elems && elems[WATCH_AUTO_REFRESH_STORAGE] === true);
            box.checked = watchAutoRefreshEnabled;
            runAutoRefreshIfDue("open"); // §9: the on-open catch-up
        });
    } catch (_) {
        box.checked = false;
    }
    box.addEventListener("change", () => {
        watchAutoRefreshEnabled = box.checked;
        try {
            chrome.storage.local.set({ [WATCH_AUTO_REFRESH_STORAGE]: watchAutoRefreshEnabled }, () => { /* saved */ });
        } catch (_) { /* session-only */ }
        if (watchAutoRefreshEnabled) {
            runAutoRefreshIfDue("enabled");
        }
    });
    // The worker's alarm nudge: only ever a NUDGE — this tab runs the same
    // sequential walk as a manual click, or nothing when not due.
    try {
        chrome.runtime.onMessage.addListener((request: any) => {
            if (request && request.action === "libraryWatchAutoRefresh") {
                runAutoRefreshIfDue("alarm");
            }
            return false; // fire-and-forget; the channel closes at once
        });
    } catch (_) { /* no runtime */ }
}

// ------------------------------------------------------------- dead marks

async function refreshDeadMarksStatus(): Promise<void> {
    const line = $("deadMarksStatus");
    const keys = await readDeadMarks();
    deadMarks = new Set(keys);
    line.textContent = keys.length === 0
        ? "No dead marks — titles the source answered 'gone' for would show here."
        : keys.length.toLocaleString() + " title(s) marked dead on source (Browse flags them; a mark never deletes anything).";
    renderResults();
}

// ------------------------------------------------------------- settings

function wireTranslatorSettings(): void {
    const input = $("translatorUrl") as HTMLInputElement;
    const tokenInput = $("translatorToken") as HTMLInputElement;
    const save = $("translatorSave") as HTMLButtonElement;
    const open = $("translatorOpen") as HTMLButtonElement;
    const test = $("translatorTest") as HTMLButtonElement;
    const clear = $("translatorClear") as HTMLButtonElement;
    const status = $("translatorStatus");
    let savedUrl = "";
    let savedToken = "";
    let storedPresent = false;
    let testing = false;
    let revision = 0;

    function setStatus(message: string, bad: boolean = false): void {
        status.textContent = message;
        status.className = bad ? "hint bad" : "hint";
    }
    function updateButtons(): void {
        const hasUrl = !!input.value.trim();
        open.disabled = !hasUrl;
        test.disabled = !hasUrl || testing;
        clear.disabled = !hasUrl && !tokenInput.value.trim() && !storedPresent;
    }
    function runtimeError(): string {
        try { return chrome.runtime && chrome.runtime.lastError ? String(chrome.runtime.lastError.message || "Unavailable") : ""; }
        catch (_) { return ""; }
    }
    function currentSettings(): { url: string; token: string } | null {
        try {
            return { url: normalizeTranslatorUrl(input.value), token: normalizeTranslatorToken(tokenInput.value) };
        } catch (error) {
            setStatus(error instanceof Error ? error.message : "Enter valid Translator settings.", true);
            return null;
        }
    }
    function savedStatus(): string {
        if (!savedUrl && !savedToken) return "No Translator URL saved.";
        return savedToken ? "Translator URL and token saved locally." : "Translator URL saved.";
    }
    function persist(url: string, token: string): void {
        try {
            chrome.storage.local.set({
                [TRANSLATOR_URL_STORAGE]: url,
                [TRANSLATOR_TOKEN_STORAGE]: token,
                [TRANSLATOR_TOKEN_URL_STORAGE]: token ? url : "",
            }, () => {
                if (runtimeError()) {
                    setStatus("Could not save Translator settings in this browser.", true);
                    return;
                }
                savedUrl = url;
                savedToken = token;
                storedPresent = !!url || !!token;
                input.value = url;
                tokenInput.value = token;
                updateButtons();
                setStatus(url ? (token ? "Translator URL and token saved locally." : "Translator URL saved.") : "Translator URL and token cleared.");
            });
        } catch (_) {
            setStatus("Could not save Translator settings in this browser.", true);
        }
    }
    function readStored(elems: any): void {
        const rawUrl = elems && elems[TRANSLATOR_URL_STORAGE];
        const rawToken = elems && elems[TRANSLATOR_TOKEN_STORAGE];
        const rawBinding = elems && elems[TRANSLATOR_TOKEN_URL_STORAGE];
        storedPresent = (typeof rawUrl === "string" && !!rawUrl.trim()) || (typeof rawToken === "string" && !!rawToken.trim()) || (typeof rawBinding === "string" && !!rawBinding.trim());
        let nextUrl = "";
        let nextToken = "";
        let issue = "";
        try { nextUrl = normalizeTranslatorUrl(rawUrl); }
        catch (_) { issue = "The saved Translator URL is invalid; clear it or enter a new one."; }
        try {
            const token = normalizeTranslatorToken(rawToken);
            const binding = typeof rawBinding === "string" ? normalizeTranslatorUrl(rawBinding) : "";
            if (token && nextUrl && binding === nextUrl) nextToken = token;
            else if (token && nextUrl) issue = "The saved token is not bound to this Translator URL; re-enter it for this URL.";
        } catch (_) { issue = "The saved Translator token is invalid; clear it or enter a new one."; }
        if (!input.value.trim() || input.value.trim() === savedUrl) input.value = nextUrl;
        if (!tokenInput.value.trim() || tokenInput.value.trim() === savedToken) tokenInput.value = nextToken;
        savedUrl = nextUrl;
        savedToken = nextToken;
        if (issue) setStatus(issue, true);
        else if (savedUrl) setStatus(savedStatus());
        else setStatus("No Translator URL saved.");
        updateButtons();
    }

    try {
        chrome.storage.local.get({ [TRANSLATOR_URL_STORAGE]: "", [TRANSLATOR_TOKEN_STORAGE]: "", [TRANSLATOR_TOKEN_URL_STORAGE]: "" }, (elems: any) => {
            if (runtimeError()) { setStatus("Could not read saved Translator settings.", true); return; }
            readStored(elems);
        });
    } catch (_) { /* the user can still enter settings for this session */ }
    try {
        chrome.storage.onChanged.addListener((changes: any, area: string) => {
            if (area !== "local" || !changes || (!changes[TRANSLATOR_URL_STORAGE] && !changes[TRANSLATOR_TOKEN_STORAGE] && !changes[TRANSLATOR_TOKEN_URL_STORAGE])) return;
            const elems: any = {
                [TRANSLATOR_URL_STORAGE]: savedUrl,
                [TRANSLATOR_TOKEN_STORAGE]: savedToken,
                [TRANSLATOR_TOKEN_URL_STORAGE]: savedToken ? savedUrl : "",
            };
            for (const key of [TRANSLATOR_URL_STORAGE, TRANSLATOR_TOKEN_STORAGE, TRANSLATOR_TOKEN_URL_STORAGE]) {
                if (changes[key]) elems[key] = changes[key].newValue;
            }
            readStored(elems);
        });
    } catch (_) { /* storage events are optional */ }

    input.addEventListener("input", () => {
        revision++;
        try {
            const next = normalizeTranslatorUrl(input.value);
            if (savedUrl && next && next !== savedUrl && tokenInput.value.trim()) {
                tokenInput.value = "";
                setStatus("URL changed; re-enter the token for this Translator.");
            } else if (input.value.trim() === savedUrl && tokenInput.value.trim() === savedToken) setStatus(savedStatus());
            else setStatus("Unsaved Translator settings.");
        } catch (_) { setStatus("Unsaved Translator settings."); }
        updateButtons();
    });
    tokenInput.addEventListener("input", () => {
        revision++;
        updateButtons();
        setStatus(input.value.trim() === savedUrl && tokenInput.value.trim() === savedToken ? savedStatus() : "Unsaved Translator settings.");
    });
    save.addEventListener("click", () => {
        const current = currentSettings();
        if (!current) return;
        if (!current.url && current.token) { setStatus("Enter a Translator URL before saving a token.", true); return; }
        revision++;
        persist(current.url, current.token);
    });
    clear.addEventListener("click", () => {
        revision++;
        input.value = "";
        tokenInput.value = "";
        persist("", "");
    });
    open.addEventListener("click", () => {
        let url = "";
        try { url = normalizeTranslatorUrl(input.value); }
        catch (error) { setStatus(error instanceof Error ? error.message : "Enter a valid Translator URL.", true); return; }
        if (!url) return;
        revision++;
        try {
            if (chrome.tabs && typeof chrome.tabs.create === "function") {
                chrome.tabs.create({ url }, () => {
                    if (runtimeError()) setStatus("Could not open the Translator tab.", true);
                });
            } else {
                window.open(url, "_blank", "noopener,noreferrer");
            }
            setStatus("Opened Translator Web UI in a new tab.");
        } catch (_) {
            setStatus("Could not open the Translator tab.", true);
        }
    });
    test.addEventListener("click", () => {
        const current = currentSettings();
        if (!current || !current.url) return;
        const run = ++revision;
        testing = true;
        updateButtons();
        setStatus("Testing Translator API…");
        const fetcher = typeof window.fetch === "function" ? window.fetch.bind(window) : undefined;
        void probeTranslator(current.url, fetcher, { token: current.token }).then((result) => {
            if (run !== revision) return;
            const version = result.version ? " (v" + result.version + ")" : "";
            let message = "Connected to Translator Web UI" + version + ".";
            if (result.legacy) {
                message = "Connected to Translator Web UI (legacy /api/info).";
                if (result.modelConfigured === true) message += " Vision endpoint configured.";
                if (result.modelConfigured === false) message += " Vision endpoint is not configured in the Web UI.";
            }
            setStatus(message);
        }).catch((error) => {
            if (run === revision) setStatus(error instanceof Error ? error.message : "Translator connection failed.", true);
        }).then(() => {
            testing = false;
            updateButtons();
        });
    });
    updateButtons();
}

function wireSettings(): void {
    wireTranslatorSettings();
    // Data root (§7.1): choose / re-grant / back to browser storage.
    wireDataRoot();
    // §9 phase 6: watch auto-refresh — the opt-in checkbox, the worker's
    // alarm nudge, and the on-open catch-up.
    wireWatchAutoRefresh();
    // Dead marks (§8.3): readout + explicit clear.
    $("deadMarksClear").addEventListener("click", () => {
        if (!window.confirm("Clear every dead mark? Nothing was ever deleted by them — this only forgets which titles a source no longer carries.")) return;
        writeDeadMarks([]);
        deadMarks = new Set();
        refreshDeadMarksStatus();
    });
    // §7.3: archive destination. The redirect only applies when a usable
    // data root exists, so the checkbox reflects that and disables itself.
    const toRoot = $("downloadToRoot") as HTMLInputElement;
    try {
        chrome.storage.local.get({ [DOWNLOAD_TO_ROOT_STORAGE]: false }, (elems: any) => {
            toRoot.checked = !!elems && elems[DOWNLOAD_TO_ROOT_STORAGE] === true;
        });
    } catch (_) {
        toRoot.checked = false;
    }
    void refreshDestinationToggle();
    toRoot.addEventListener("change", () => {
        try {
            chrome.storage.local.set({ [DOWNLOAD_TO_ROOT_STORAGE]: toRoot.checked }, () => { /* saved */ });
        } catch (_) { /* session-only */ }
    });
    // Watches (§6): builder + list + downloads toggle.
    wireWatchSettings();
    // Thumbnail cache (§8.8): source mode, cap, readout, clear.
    const modeSelect = $("thumbMode") as HTMLSelectElement;
    getThumbMode().then((mode) => {
        modeSelect.value = mode;
    });
    modeSelect.addEventListener("change", () => {
        const mode = normalizeThumbMode(modeSelect.value);
        setThumbMode(mode);
        thumbMode = mode; // the storage listener also re-renders; this is the local echo
        renderResults();
        refreshThumbCacheStatus();
    });
    const capInput = $("thumbCacheMb") as HTMLInputElement;
    try {
        chrome.storage.local.get({ [CACHE_CAP_STORAGE]: DEFAULT_CACHE_MB }, (elems: any) => {
            capInput.value = String(typeof elems[CACHE_CAP_STORAGE] === "number" ? elems[CACHE_CAP_STORAGE] : DEFAULT_CACHE_MB);
        });
    } catch (_) {
        capInput.value = String(DEFAULT_CACHE_MB);
    }
    capInput.addEventListener("change", () => {
        const value = Number(capInput.value);
        if (!Number.isFinite(value) || value < 0) return;
        setThumbCapMb(value);
        void pruneToCap().then(() => refreshThumbCacheStatus());
    });
    $("thumbCacheClear").addEventListener("click", () => {
        if (!window.confirm("Clear every cached thumbnail? Covers reload live the next time you browse.")) return;
        clearThumbCache().then(() => refreshThumbCacheStatus());
    });
    $("visitedMore").addEventListener("click", () => {
        visitedShown += VISITED_WINDOW;
        void renderVisited();
    });
    $("visitedClear").addEventListener("click", () => {
        if (!window.confirm("Clear the whole visited log? Download history is kept — only the visited list is forgotten.")) return;
        clearVisits().then(() => renderVisited()).catch(() => { /* the next open re-renders */ });
    });
    $("indexFile").addEventListener("change", (event) => {
        const input = event.target as HTMLInputElement;
        const file = input.files && input.files[0];
        if (file) importIndexFile(file);
        input.value = "";
    });
    $("loadSample").addEventListener("click", () => {
        if (!sources.some((s) => s.isSample)) {
            sources.push(buildSourceState(buildSampleIndex(), true));
            renderAll();
        }
        setImportStatus("Sample data is on alongside any imported indexes.", false);
    });
    $("exportFullCatalog").addEventListener("click", (event) => {
        void exportAllFullCatalogs(event.currentTarget as HTMLButtonElement);
    });
    try {
        chrome.storage.local.get({ libraryAvgMbPerPage: 45 }, (elems: any) => {
            avgMbPerPage = typeof elems.libraryAvgMbPerPage === "number" ? elems.libraryAvgMbPerPage : 45;
            const input = $("avgMbPerPage") as HTMLInputElement;
            input.value = String(avgMbPerPage);
            renderSelectionBar();
        });
    } catch (_) { /* keep the 45 MB default */ }
    $("avgMbPerPage").addEventListener("change", (event) => {
        const value = Number((event.target as HTMLInputElement).value);
        if (Number.isFinite(value) && value > 0 && value <= 1000) {
            avgMbPerPage = value;
            try {
                chrome.storage.local.set({ libraryAvgMbPerPage: value }, () => { /* saved */ });
            } catch (_) { /* session-only */ }
            renderSelectionBar();
        }
    });
}

function boot(): void {
    readDeadMarks().then((keys) => {
        deadMarks = new Set(keys);
        renderResults();
    });
    try {
        chrome.storage.local.get({ [THUMB_MODE_STORAGE]: "cached" }, (elems: any) => {
            thumbMode = normalizeThumbMode(elems[THUMB_MODE_STORAGE]);
        });
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === "local" && changes && changes[THUMB_MODE_STORAGE]) {
                thumbMode = normalizeThumbMode(changes[THUMB_MODE_STORAGE].newValue);
                renderResults();
            }
            if (area === "local" && changes && changes[DEAD_MARKS_STORAGE]) {
                deadMarks = new Set(normalizeDeadMarks(changes[DEAD_MARKS_STORAGE].newValue));
                renderResults();
            }
        });
    } catch (_) { /* default mode stands without storage */ }
    wireTheme();
    wireRail();
    wireBrowse();
    wireSettings();
    // Phase 5 (§4): the queue manager, the bookmarks grid and the backups
    // section, plus the shared queue state they all render from.
    wireQueue();
    wireBookmarkGrid();
    wireBackups();
    initBookmarkQueueState();
    void refreshQueueHistoryMarks();
    // The catch-up runs here TOO, not only from the settings read: the two
    // storage reads race, and a callback that wins before loadWatches()
    // resolved would see zero watches and silently skip the walk (review fix).
    loadWatches().then(() => {
        renderWatchBar();
        runAutoRefreshIfDue("open-late");
    });
    reloadFromStore();
    // The panel hands over to library.html#queue (its "Open the full queue"
    // button): land directly on that rail section.
    const hash = (location.hash || "").replace("#", "");
    if (hash !== "") {
        const target = Array.from(document.querySelectorAll<HTMLButtonElement>("#rail button[data-section]"))
            .find((button) => button.dataset.section === hash);
        if (target) {
            target.click();
        }
    }
}

// ============================================================= phase 5 (§4)
//
// The panel's management surface moved here: the full Queue manager (search,
// filters, drag-reorder, bulk selection, paste-bulk) and the Bookmarks grid.
// Both read ONE state snapshot (the worker-owned bookmark queue, fetched once
// and kept fresh by the worker's bookmarkChanged broadcasts) and render
// through the SHARED row builders in queueRows.ts, so panel and library can
// never diverge. The panel itself slimmed to the "now" view (downloading /
// failed + paste), keeping progress visible mid-browse.
//
// ---------------------------------------------------------------------------

// The worker is the single writer; every mutation is a message (same rule the
// panel has always followed).
function sendWorker(message: any): Promise<any> {
    return new Promise((resolve) => {
        try {
            chrome.runtime.sendMessage(message, (response: any) => {
                try { void chrome.runtime.lastError; } catch (_) { /* no runtime */ }
                resolve(response || null);
            });
        } catch (_) {
            resolve(null);
        }
    });
}

let bookmarkState: BookmarkState = emptyBookmarkState();
let queueHistoryKeys: string[] = []; // composite keys the history really records
let queueHistoryMap: any = {};
let queueHistoryRefresh = 0;

// Queue manager view state. The query is deliberately NOT persisted (the
// panel's rule since item 68: a forgotten search that hides rows is a nastier
// surprise than retyping one).
let queueQuery: BookmarkQuery = Object.assign({}, BOOKMARK_QUERY_DEFAULTS);
let queueShownRows: number = BOOKMARK_PAGE_SIZE;
let queueIncludeAlready = false;
let queueDraggingId: string | null = null;
let queueBuilt = false;

// Bookmarks grid view state (the favorites view over the same store).
let gridQuery: BookmarkQuery = Object.assign({}, BOOKMARK_QUERY_DEFAULTS);
let gridShownRows: number = 24;

function applyBookmarkState(raw: any): void {
    bookmarkState = raw ? normalizeBookmarkState(raw) : emptyBookmarkState();
    renderQueue();
    renderBookmarkGrid();
}

/** Read the queue once at boot; the broadcast listener keeps it fresh. */
function initBookmarkQueueState(): void {
    sendWorker({ action: "bookmarkGet" }).then((response) => {
        bookmarkState = response && response.state ? normalizeBookmarkState(response.state) : emptyBookmarkState();
        renderQueue();
        renderBookmarkGrid();
    });
}

/** The ✓ marks come from history; the worker confirms the files still exist
    with the same on-disk check the batch skip guard uses. */
function refreshQueueHistoryMarks(): Promise<void> {
    const refresh = ++queueHistoryRefresh;
    return new Promise<void>((resolve) => {
        try {
            chrome.storage.local.get({ [DOWNLOAD_HISTORY_KEY]: {} }, (elems: any) => {
                const stored = elems && elems[DOWNLOAD_HISTORY_KEY] ? elems[DOWNLOAD_HISTORY_KEY] : {};
                sendWorker({ action: "historyPresent" }).then((reply) => {
                    if (refresh !== queueHistoryRefresh) {
                        resolve(); // a later storage event has already begun a new read
                        return;
                    }
                    queueHistoryMap = stored;
                    queueHistoryKeys = reply && reply.result === "success" && Array.isArray(reply.ids)
                        ? reply.ids.filter((id: any) => typeof id === "string" && Object.prototype.hasOwnProperty.call(stored, id))
                        : []; // worker unreachable: never claim a file exists
                    resolve();
                });
            });
        } catch (_) {
            queueHistoryKeys = [];
            queueHistoryMap = {};
            resolve();
        }
    }).then(() => {
        renderQueue();
        renderBookmarkGrid();
        void renderVisited();
    });
}

const queueStartDeps: QueueStartDeps = {
    send: sendWorker,
    notice: (text: string, isError?: boolean) => queueNotice(text, isError === true),
    resolveTabId: getActiveNhentaiTabId,
    readListSettings: () => readListSettings()
};

async function queueDownloadOne(item: BookmarkItem): Promise<void> {
    const titles: Record<string, string> = {};
    titles[item.id] = item.title !== "" ? item.title : item.id;
    await startQueueDownload(queueStartDeps, [{ site: item.site, titles: titles }], true);
}

function queueNotice(text: string, isError: boolean = false): void {
    const notice = $("queueNotice");
    notice.textContent = text;
    notice.className = "hint" + (isError ? " bad" : "");
    notice.hidden = text === "";
    if (queueNoticeTimer !== null) {
        clearTimeout(queueNoticeTimer);
    }
    if (text !== "") {
        queueNoticeTimer = setTimeout(() => {
            notice.textContent = "";
            notice.hidden = true;
        }, 6000);
    }
}
let queueNoticeTimer: any = null;

const queueRowDeps = (): BookmarkRowDeps => ({
    send: sendWorker,
    applyState: applyBookmarkState,
    downloadOne: queueDownloadOne,
    historyKeys: queueHistoryKeys,
    historyMap: queueHistoryMap,
    dragging: {
        get: () => queueDraggingId,
        set: (id: string | null) => { queueDraggingId = id; }
    },
    reorder: (movingId: string, targetId: string) => {
        const targetIndex = bookmarkState.items.findIndex((candidate) => toGalleryKey(candidate.id, candidate.site) === targetId);
        if (targetIndex === -1) {
            return;
        }
        sendWorker({ action: "bookmarkReorder", id: movingId, toIndex: targetIndex }).then((response) => {
            if (response && response.state) {
                applyBookmarkState(response.state);
            }
        });
    }
});

function buildQueueChrome(container: HTMLElement): void {
    container.textContent = "";

    const notice = document.createElement("p");
    notice.id = "queueNotice";
    notice.className = "hint";
    notice.hidden = true;
    container.appendChild(notice);

    // Paste box, full/bulk (§4: the panel keeps the small one).
    const pasteBox = document.createElement("div");
    pasteBox.className = "queuePasteBox";

    const pasteLabel = document.createElement("label");
    pasteLabel.textContent = "Paste gallery ids or links (bulk)";
    pasteLabel.htmlFor = "queuePaste";
    pasteBox.appendChild(pasteLabel);

    const paste = document.createElement("textarea");
    paste.id = "queuePaste";
    paste.rows = 3;
    paste.addEventListener("paste", (event: ClipboardEvent) => {
        const data = event.clipboardData ? event.clipboardData.getData("text") : "";
        if (data && data.trim().length > 0) {
            event.preventDefault();
            paste.value = data.trim();
        }
    });
    pasteBox.appendChild(paste);

    const pasteHint = document.createElement("small");
    pasteHint.textContent = "Accepts 366224, https://nhentai.net/g/366224/, /v/366224, ranges like 366220-366224, mixed and separated by commas, spaces or new lines.";
    pasteBox.appendChild(pasteHint);

    const pasteActions = document.createElement("div");
    pasteActions.className = "buttons";
    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "secondary";
    addButton.textContent = "Add to queue";
    addButton.title = "Bookmark every id in the box; titles and covers resolve in the background";
    addButton.addEventListener("click", () => { void queueAddPasted(false); });
    pasteActions.appendChild(addButton);
    const nowButton = document.createElement("button");
    nowButton.type = "button";
    nowButton.className = "secondary";
    nowButton.textContent = "Download now";
    nowButton.title = "Download every id in the box immediately, without bookmarking it";
    nowButton.addEventListener("click", () => { void queueAddPasted(true); });
    pasteActions.appendChild(nowButton);
    pasteBox.appendChild(pasteActions);
    container.appendChild(pasteBox);

    // Toolbar: search, state, date, site, select all/none, include-already,
    // clear — the panel's manager verbatim, on the wide surface.
    const toolbar = document.createElement("div");
    toolbar.className = "queueToolbar";

    const search = document.createElement("input");
    search.type = "search";
    search.id = "queueSearch";
    search.className = "nhdwBmSearch";
    search.placeholder = "Search titles, ids, tags";
    search.title = "Type part of a title, an id (240001) or a tag (artist:someone). Every word must match.";
    (search as any).setAttribute("aria-label", "Search bookmarks");
    search.addEventListener("input", () => {
        queueQuery = normalizeBookmarkQuery(Object.assign({}, queueQuery, { text: (search as HTMLInputElement).value }));
        queueShownRows = BOOKMARK_PAGE_SIZE;
        renderQueue();
    });
    toolbar.appendChild(search);

    const siteSelect = document.createElement("select");
    siteSelect.id = "queueSiteFilter";
    siteSelect.className = "nhdwBmQuerySelect";
    siteSelect.title = "Show only the bookmarks of one site";
    (siteSelect as any).setAttribute("aria-label", "Filter bookmarks by site");
    for (const site of [SITE_FILTER_ALL].concat(bookmarkFilterSites())) {
        const option = document.createElement("option");
        option.value = site;
        option.textContent = site === SITE_FILTER_ALL ? "All sites" : site;
        siteSelect.appendChild(option);
    }
    siteSelect.addEventListener("change", () => {
        const value = normalizeBookmarkSiteFilter((siteSelect as HTMLSelectElement).value);
        queueQuery = normalizeBookmarkQuery(Object.assign({}, queueQuery, { site: value }));
        queueShownRows = BOOKMARK_PAGE_SIZE;
        renderQueue();
    });
    toolbar.appendChild(siteSelect);

    const statusSelect = document.createElement("select");
    statusSelect.id = "queueStatusFilter";
    statusSelect.className = "nhdwBmQuerySelect";
    statusSelect.title = "Show only rows in one recorded state";
    (statusSelect as any).setAttribute("aria-label", "Filter bookmarks by state");
    for (const option of [
        { value: "all", label: "Any state" },
        { value: "saved", label: "Not downloaded" },
        { value: "selected", label: "Ticked" },
        // "done" = in the download history (the green check), not row status.
        { value: "done", label: "Downloaded \u2713" },
        { value: "failed", label: "Failed" },
        { value: "downloading", label: "Downloading" }
    ]) {
        const node = document.createElement("option");
        node.value = option.value;
        node.textContent = option.label;
        statusSelect.appendChild(node);
    }
    statusSelect.addEventListener("change", () => {
        queueQuery = normalizeBookmarkQuery(Object.assign({}, queueQuery, { status: (statusSelect as HTMLSelectElement).value }));
        queueShownRows = BOOKMARK_PAGE_SIZE;
        renderQueue();
    });
    toolbar.appendChild(statusSelect);

    const dateSelect = document.createElement("select");
    dateSelect.id = "queueDateFilter";
    dateSelect.className = "nhdwBmQuerySelect";
    dateSelect.title = "Show only rows added in one window";
    (dateSelect as any).setAttribute("aria-label", "Filter bookmarks by date added");
    for (const option of [
        { value: "all", label: "Any date" },
        { value: "today", label: "Added today" },
        { value: "week", label: "Last 7 days" },
        { value: "month", label: "Last 30 days" },
        { value: "older", label: "Older than 30 days" }
    ]) {
        const node = document.createElement("option");
        node.value = option.value;
        node.textContent = option.label;
        dateSelect.appendChild(node);
    }
    dateSelect.addEventListener("change", () => {
        queueQuery = normalizeBookmarkQuery(Object.assign({}, queueQuery, { date: (dateSelect as HTMLSelectElement).value }));
        queueShownRows = BOOKMARK_PAGE_SIZE;
        renderQueue();
    });
    toolbar.appendChild(dateSelect);

    // Item 66/68: with a query on, "all" means all of the MATCHING rows. The
    // ids travel as composite keys, because a bare id reads as the default site.
    const selectAll = document.createElement("button");
    selectAll.type = "button";
    selectAll.id = "queueSelectAll";
    selectAll.className = "secondary";
    selectAll.textContent = "Select all";
    selectAll.addEventListener("click", () => {
        const message: any = isDefaultBookmarkQuery(queueQuery)
            ? { action: "bookmarkSelect", all: true, selected: true }
            : { action: "bookmarkSelect", ids: bookmarkSelectionKeys(queryBookmarks(bookmarkState, queueQuery, Date.now(), queueHistoryKeys)), selected: true };
        sendWorker(message).then((response) => {
            if (response && response.state) {
                applyBookmarkState(response.state);
            }
        });
    });
    toolbar.appendChild(selectAll);

    const selectNone = document.createElement("button");
    selectNone.type = "button";
    selectNone.id = "queueSelectNone";
    selectNone.className = "secondary";
    selectNone.textContent = "Select none";
    selectNone.addEventListener("click", () => {
        const message: any = isDefaultBookmarkQuery(queueQuery)
            ? { action: "bookmarkSelect", all: true, selected: false }
            : { action: "bookmarkSelect", ids: bookmarkSelectionKeys(queryBookmarks(bookmarkState, queueQuery, Date.now(), queueHistoryKeys)), selected: false };
        sendWorker(message).then((response) => {
            if (response && response.state) {
                applyBookmarkState(response.state);
            }
        });
    });
    toolbar.appendChild(selectNone);

    const includeLabel = document.createElement("label");
    includeLabel.className = "check";
    includeLabel.title = "Also re-download titles the history already records";
    const includeBox = document.createElement("input");
    includeBox.type = "checkbox";
    includeBox.addEventListener("change", () => { queueIncludeAlready = includeBox.checked; });
    includeLabel.appendChild(includeBox);
    includeLabel.appendChild(document.createTextNode(" include already downloaded"));
    toolbar.appendChild(includeLabel);

    const clearButton = document.createElement("button");
    clearButton.type = "button";
    clearButton.id = "queueClear";
    clearButton.className = "secondary";
    clearButton.textContent = "Clear list";
    clearButton.title = "Forget every bookmark. Files already on disk are untouched.";
    clearButton.addEventListener("click", () => {
        if (bookmarkState.items.length === 0) {
            return;
        }
        if (!window.confirm("Remove all " + bookmarkState.items.length + " bookmarks?\n\nFiles already downloaded stay on disk.")) {
            return;
        }
        sendWorker({ action: "bookmarkClear" }).then((response) => {
            if (response && response.state) {
                applyBookmarkState(response.state);
            }
        });
    });
    toolbar.appendChild(clearButton);
    container.appendChild(toolbar);

    const list = document.createElement("div");
    list.id = "queueList";
    list.className = "nhdwBmList";
    container.appendChild(list);

    const footer = document.createElement("div");
    footer.className = "queueFooter";
    const downloadSelected = document.createElement("button");
    downloadSelected.type = "button";
    downloadSelected.id = "queueDownloadSelected";
    // No class: the library's default button style IS the emphasized one
    // (the Browse selection bar's "Send to queue" works the same way).
    downloadSelected.title = "Download every ticked title, one file each, using the list-mode settings";
    downloadSelected.addEventListener("click", () => { void queueDownloadSelection(); });
    footer.appendChild(downloadSelected);
    const footerHint = document.createElement("small");
    footerHint.className = "hint";
    footerHint.textContent = "One file per title, named by the list-mode template. The list downloads in this order — drag a row by its handle to change it. Re-download marks come from the download history; a green check means the file is really there.";
    footer.appendChild(footerHint);
    container.appendChild(footer);
}

async function queueAddPasted(downloadNow: boolean): Promise<void> {
    const box = $("queuePaste") as HTMLTextAreaElement;
    const parsed = parseGalleryInput(box.value);
    if (parsed.ids.length === 0) {
        queueNotice(parsed.rejected.length > 0
            ? "No gallery ids found in: " + parsed.rejected.slice(0, 5).join(", ")
            : "Paste gallery ids or links first.", true);
        return;
    }
    const rejectedNote = parsed.rejected.length > 0 ? " (ignored " + parsed.rejected.length + " unreadable)" : "";
    const truncatedNote = parsed.truncated ? " (list capped)" : "";

    if (downloadNow) {
        const groups = groupIdsBySite(parsed.ids);
        box.value = "";
        await startQueueDownload(queueStartDeps, groups, false);
        return;
    }
    const items = parsed.ids.map((id) => ({ id: id, source: "paste" as const, sourceUrl: "" }));
    const response = await sendWorker({ action: "bookmarkAdd", items: items });
    if (response === null) {
        queueNotice("The extension worker did not answer.", true);
        return;
    }
    const added = Array.isArray(response.added) ? response.added.length : parsed.ids.length;
    box.value = "";
    const bookmarkedNote = "Bookmarked " + added + (added === 1 ? " title" : " titles") + rejectedNote + truncatedNote + ".";
    queueNotice(bookmarkedNote + " Resolving titles\u2026");
    const enriched = await sendWorker({ action: "bookmarkEnrich", ids: parsed.ids });
    if (enriched && enriched.state) {
        applyBookmarkState(enriched.state);
    }
    if (!enriched || enriched.result !== "success") {
        queueNotice(bookmarkedNote + " Titles could not be resolved - the rows are still downloadable by id.", true);
    } else if (enriched.skipped) {
        queueNotice(bookmarkedNote + (enriched.resolved > 0 ? " Resolved " + enriched.resolved + (enriched.resolved === 1 ? " title." : " titles.") : "")
            + " Open an nhentai.net tab to fill in the nhentai titles and covers.", true);
    } else if (enriched.resolved === 0) {
        queueNotice(bookmarkedNote + " No metadata came back - the site may be challenging this session. The rows are still downloadable by id.", true);
    } else {
        const missing = parsed.ids.length - enriched.resolved;
        queueNotice(bookmarkedNote + " Resolved " + enriched.resolved + (enriched.resolved === 1 ? " title." : " titles.")
            + (missing > 0 ? " " + missing + " still unresolved." : ""));
    }
}

async function queueDownloadSelection(): Promise<void> {
    const forced: string[] = queueIncludeAlready
        ? bookmarkState.items.filter((item) => item.selected).map((item) => toGalleryKey(item.id, item.site))
        : [];
    const plan = planBookmarkDownload(bookmarkState, queueHistoryKeys, forced);
    if (plan.download.length === 0) {
        if (plan.skip.length > 0) {
            queueNotice("All " + plan.skip.length + " selected titles are already downloaded. Tick \"include already downloaded\" to fetch them again.", true);
        } else {
            queueNotice("Nothing selected.", true);
        }
        return;
    }
    const suffix = plan.skip.length > 0 ? " (" + plan.skip.length + " already downloaded skipped)" : "";
    const siteCount = plan.bySite.filter((group) => group.download.length > 0).length;
    queueNotice("Starting " + plan.download.length + (plan.download.length === 1 ? " title" : " titles")
        + (siteCount > 1 ? " across " + siteCount + " sites" : "") + suffix + "\u2026");
    await startQueueDownload(queueStartDeps, plan.bySite.map((group) => ({ site: group.site, titles: group.titles })), true, plan.skip.length);
}

function renderQueue(): void {
    const list = $("queueList");
    const counts = $("queueCounts");
    if (list === null || counts === null) {
        return;
    }
    const total = bookmarkState.items.length;
    const selectedCount = bookmarkState.items.filter((item) => item.selected).length;
    const doneCount = bookmarkState.items.filter((item) => item.status === "done").length;
    counts.textContent = total + " bookmarked \u00b7 " + selectedCount + " selected \u00b7 " + doneCount + " done";

    const queryActive = !isDefaultBookmarkQuery(queueQuery);
    const matched = queryBookmarks(bookmarkState, queueQuery, Date.now(), queueHistoryKeys);
    const visible = chunkBookmarkRows(matched, queueShownRows);
    const querySummary = bookmarkQuerySummary(matched, queueHistoryKeys);
    syncQueueSiteSelect();

    const downloadButton = $("queueDownloadSelected") as HTMLButtonElement | null;
    if (downloadButton !== null) {
        downloadButton.disabled = selectedCount === 0;
        downloadButton.textContent = selectedCount > 0
            ? "Download " + selectedCount + " selected"
            : "Download selected";
        downloadButton.title = querySummary.alreadyDownloaded > 0
            ? "Download every ticked title, one file each. " + querySummary.alreadyDownloaded
                + " of the rows matching this view are already on disk - tick \"include already downloaded\" to fetch them again."
            : "Download every ticked title, one file each, using the list-mode settings";
    }
    const selectAll = $("queueSelectAll");
    if (selectAll !== null) {
        selectAll.title = queryActive
            ? "Tick every row this search and these filters match (" + matched.length + ")"
            : "Tick every bookmark";
    }
    const selectNone = $("queueSelectNone");
    if (selectNone !== null) {
        selectNone.title = queryActive
            ? "Untick every row this search and these filters match (" + matched.length + ")"
            : "Untick every bookmark";
    }

    list.textContent = "";
    if (total === 0) {
        const empty = document.createElement("div");
        empty.className = "nhdwBmEmpty";
        empty.textContent = "Nothing bookmarked yet. Bookmark a card, paste ids above, or use the panel while browsing.";
        list.appendChild(empty);
        return;
    }
    if (matched.length === 0) {
        const empty = document.createElement("div");
        empty.className = "nhdwBmEmpty";
        const narrowed = queueQuery.text !== "" || queueQuery.status !== "all" || queueQuery.date !== "all";
        empty.textContent = narrowed
            ? "No bookmark matches this search. Clear the search box, or set the state and date filters back to all, to see the whole list."
            : "No bookmarks for " + queueQuery.site + " yet. Pick \"All sites\" to see the other "
                + (total === 1 ? "title" : total + " titles") + ".";
        list.appendChild(empty);
        return;
    }
    const deps = queueRowDeps();
    for (const item of visible) {
        list.appendChild(buildBookmarkRow(item, deps));
    }
    if (visible.length < matched.length) {
        const more = document.createElement("button");
        more.type = "button";
        more.className = "nhdwBmMore";
        more.textContent = "Show more (" + visible.length + " of " + matched.length + ")";
        more.title = "Render the next " + BOOKMARK_PAGE_SIZE + " rows. The list stays this size however big the queue gets.";
        more.addEventListener("click", () => {
            queueShownRows = nextBookmarkChunkSize(queueShownRows, matched.length);
            renderQueue();
        });
        list.appendChild(more);
    }
}

// Item 66: the site <select> keeps its options for the whole life of the page;
// a render only refreshes the counts and the current value.
function syncQueueSiteSelect(): void {
    const select = $("queueSiteFilter") as HTMLSelectElement | null;
    if (select === null) {
        return;
    }
    const counts = bookmarkSiteCounts(bookmarkState);
    const sites = [SITE_FILTER_ALL].concat(bookmarkFilterSites());
    const options: any = (select as any).options && (select as any).options.length
        ? (select as any).options
        : select.children;
    for (let i = 0; i < options.length; i++) {
        const option = options[i] as any;
        const site = String(option.value);
        if (sites.indexOf(site) === -1) {
            continue;
        }
        const count = counts[site] || 0;
        const name = site === SITE_FILTER_ALL ? "All sites" : site;
        option.textContent = count > 0 ? name + " (" + count + ")" : name;
    }
    select.value = queueQuery.site;
}

function wireQueue(): void {
    if (queueBuilt) {
        return;
    }
    queueBuilt = true;
    buildQueueChrome($("queueManager"));

    // Live progress (§5 Queue rail: "live progress" plus the full list). The
    // panel shows the same broadcast compactly; here it is a status line.
    try {
        chrome.runtime.onMessage.addListener((request: any) => {
            if (request && request.action === "updateProgress") {
                const line = $("queueProgress");
                if (line === null) {
                    return;
                }
                const name = typeof request.doujinshiName === "string" && request.doujinshiName !== ""
                    ? request.doujinshiName
                    : "";
                if (name === "") {
                    // A queue-only heartbeat ({queued, paused}, no gallery):
                    // report the queue, never invent a fake gallery name.
                    const queued = typeof request.queued === "number" ? request.queued : 0;
                    if (request.paused === true) {
                        line.textContent = "Downloads paused.";
                        line.hidden = false;
                    } else if (queued > 0) {
                        line.textContent = queued + (queued === 1 ? " title" : " titles") + " queued behind the running download.";
                        line.hidden = false;
                    } else {
                        line.hidden = true;
                        line.textContent = "";
                    }
                    return;
                }
                if (typeof request.progress === "number" && request.progress >= 100) {
                    line.textContent = "Finished: " + name;
                    line.hidden = false;
                } else if (typeof request.retry === "string" && request.retry !== "") {
                    line.textContent = "Retrying " + name + " \u2014 " + request.retry;
                    line.hidden = false;
                } else {
                    const pct = typeof request.progress === "number" ? Math.floor(request.progress) + "%" : "\u2026";
                    line.textContent = "Downloading " + name + " \u2014 " + pct
                        + (request.isZipping ? " (packaging)" : "");
                    line.hidden = false;
                }
                return;
            }
            if (request && request.action === "bookmarkChanged") {
                if (request.state) {
                    bookmarkState = normalizeBookmarkState(request.state);
                }
                renderQueue();
                renderBookmarkGrid();
            }
        });
    } catch (_) { /* no runtime: the boot-time read still paints the list */ }

    // History changes tick the ✓ marks live.
    try {
        (chrome.storage as any).onChanged.addListener((changes: any, area: string) => {
            if (area !== "local" || !changes || !changes[DOWNLOAD_HISTORY_KEY]) {
                return;
            }
            void refreshQueueHistoryMarks();
        });
    } catch (_) { /* the boot-time read still marks rows */ }
}

// ------------------------------------------------- Bookmarks grid (§4/§5)

const GRID_STATE_OPTIONS: Array<{ value: string; label: string }> = [
    { value: "all", label: "Any state" },
    { value: "saved", label: "Not downloaded" },
    { value: "done", label: "Downloaded \u2713" },
    { value: "failed", label: "Failed" },
    { value: "downloading", label: "Downloading" }
];

function renderBookmarkGrid(): void {
    const grid = $("bookmarkGrid");
    const counts = $("bookmarkGridCounts");
    if (grid === null || counts === null) {
        return;
    }
    const total = bookmarkState.items.length;
    const downloadedCount = bookmarkState.items.filter((item) => bookmarkIsDownloaded(item, queueHistoryKeys)).length;
    counts.textContent = total === 0
        ? "Nothing bookmarked yet."
        : total + " bookmarked \u00b7 " + downloadedCount + " downloaded \u2713";

    const matched = queryBookmarks(bookmarkState, gridQuery, Date.now(), queueHistoryKeys);
    const visible = chunkBookmarkRows(matched, gridShownRows);
    syncGridSiteSelect();

    grid.textContent = "";
    if (total === 0) {
        const empty = document.createElement("p");
        empty.className = "hint";
        empty.textContent = "Bookmark a card on any supported site, paste ids in the Queue section, or turn on auto-capture in the panel's Settings. Bookmarked titles appear here as a favorites grid.";
        grid.appendChild(empty);
        return;
    }
    if (matched.length === 0) {
        const empty = document.createElement("p");
        empty.className = "hint";
        const narrowed = gridQuery.text !== "" || gridQuery.status !== "all" || gridQuery.date !== "all";
        empty.textContent = narrowed
            ? "No bookmark matches this search. Clear the search box or set the state filter back to all."
            : "No bookmarks for " + gridQuery.site + " yet. Pick \"All sites\" to see the other "
                + (total === 1 ? "title" : total + " titles") + ".";
        grid.appendChild(empty);
        return;
    }
    for (const item of visible) {
        grid.appendChild(buildBookmarkCard(item));
    }
    const more = $("bookmarkGridMore") as HTMLButtonElement;
    more.hidden = visible.length >= matched.length;
    more.textContent = "Show more (" + visible.length + " of " + matched.length + ")";
}

function buildBookmarkCard(item: BookmarkItem): HTMLElement {
    const card = document.createElement("div");
    card.className = "bookmarkCard";

    const cover = document.createElement("div");
    cover.className = "cover coverBox bookmarkCardCover";
    if (item.thumbnail !== "") {
        const img = document.createElement("img");
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        img.alt = "";
        img.addEventListener("load", () => cover.classList.add("coverLoaded"));
        img.addEventListener("error", () => img.remove());
        img.src = item.thumbnail;
        cover.appendChild(img);
    }
    const initials = document.createElement("span");
    initials.setAttribute("aria-hidden", "true");
    initials.textContent = placeholderInitials(item.title !== "" ? item.title : "#" + item.id);
    cover.appendChild(initials);
    card.appendChild(cover);

    const body = document.createElement("div");
    body.className = "rowBody";
    const title = document.createElement("p");
    title.className = "rowTitle";
    title.textContent = item.title !== "" ? item.title : "(untitled) " + item.id;
    title.title = title.textContent;
    body.appendChild(title);
    const line = document.createElement("p");
    line.className = "hint";
    line.textContent = "#" + item.id + (item.pages > 0 ? " \u00b7 " + item.pages + (item.pages === 1 ? " page" : " pages") : "");
    body.appendChild(line);
    card.appendChild(body);

    if (bookmarkIsDownloaded(item, queueHistoryKeys)) {
        const mark = document.createElement("span");
        mark.className = "downloadedMark";
        mark.textContent = "\u2713";
        mark.title = "Already downloaded (the history records this title)";
        card.appendChild(mark);
    }
    const chip = document.createElement("span");
    chip.className = "nhdwBmStatus nhdwBmStatusBadge-" + item.status;
    chip.textContent = statusLabel(item);
    card.appendChild(chip);

    const actions = document.createElement("div");
    actions.className = "buttons";
    const downloadButton = document.createElement("button");
    downloadButton.type = "button";
    downloadButton.className = "secondary";
    downloadButton.textContent = item.status === "downloading" ? "Cancel" : "Download";
    downloadButton.title = item.status === "downloading"
        ? "Cancel downloading this title"
        : "Download just this title now, using the list-mode settings";
    downloadButton.addEventListener("click", () => {
        if (item.status === "downloading") {
            sendWorker({ action: "cancelGallery", id: item.id, site: item.site });
            return;
        }
        downloadButton.disabled = true;
        queueDownloadOne(item).then(() => {
            downloadButton.disabled = false;
        });
    });
    actions.appendChild(downloadButton);
    card.appendChild(actions);
    return card;
}

function syncGridSiteSelect(): void {
    const select = $("bookmarkGridSite") as HTMLSelectElement | null;
    if (select === null) {
        return;
    }
    const counts = bookmarkSiteCounts(bookmarkState);
    const sites = [SITE_FILTER_ALL].concat(bookmarkFilterSites());
    const options: any = (select as any).options && (select as any).options.length
        ? (select as any).options
        : select.children;
    for (let i = 0; i < options.length; i++) {
        const option = options[i] as any;
        const site = String(option.value);
        if (sites.indexOf(site) === -1) {
            continue;
        }
        const count = counts[site] || 0;
        const name = site === SITE_FILTER_ALL ? "All sites" : site;
        option.textContent = count > 0 ? name + " (" + count + ")" : name;
    }
    select.value = gridQuery.site;
}

function wireBookmarkGrid(): void {
    const search = $("bookmarkGridSearch") as HTMLInputElement;
    let debounce: number | undefined;
    search.addEventListener("input", (event) => {
        window.clearTimeout(debounce);
        debounce = window.setTimeout(() => {
            gridQuery = normalizeBookmarkQuery(Object.assign({}, gridQuery, { text: (event.target as HTMLInputElement).value }));
            gridShownRows = 24;
            renderBookmarkGrid();
        }, 200);
    });
    const siteSelect = $("bookmarkGridSite") as HTMLSelectElement;
    for (const site of [SITE_FILTER_ALL].concat(bookmarkFilterSites())) {
        const option = document.createElement("option");
        option.value = site;
        option.textContent = site === SITE_FILTER_ALL ? "All sites" : site;
        siteSelect.appendChild(option);
    }
    siteSelect.addEventListener("change", () => {
        gridQuery = normalizeBookmarkQuery(Object.assign({}, gridQuery, { site: (siteSelect as HTMLSelectElement).value }));
        gridShownRows = 24;
        renderBookmarkGrid();
    });
    const stateSelect = $("bookmarkGridState") as HTMLSelectElement;
    for (const option of GRID_STATE_OPTIONS) {
        const node = document.createElement("option");
        node.value = option.value;
        node.textContent = option.label;
        stateSelect.appendChild(node);
    }
    stateSelect.addEventListener("change", () => {
        gridQuery = normalizeBookmarkQuery(Object.assign({}, gridQuery, { status: (stateSelect as HTMLSelectElement).value }));
        gridShownRows = 24;
        renderBookmarkGrid();
    });
    $("bookmarkGridMore").addEventListener("click", () => {
        gridShownRows += 24;
        renderBookmarkGrid();
    });
}

// ----------------------------------------------------- Backups (Item 52)

let backupNoticeTimer: any = null;

function backupNotice(text: string, isError: boolean): void {
    const line = $("backupStatus");
    line.textContent = text;
    line.className = "hint" + (isError ? " bad" : "");
    if (backupNoticeTimer !== null) {
        clearTimeout(backupNoticeTimer);
    }
    if (text !== "") {
        backupNoticeTimer = setTimeout(() => {
            line.textContent = "";
        }, 6000);
    }
}

const backupDeps: BackupDeps = {
    send: sendWorker,
    notice: backupNotice,
    getState: () => bookmarkState,
    applyState: applyBookmarkState
};

function wireBackups(): void {
    $("backupExport").addEventListener("click", (event) => {
        void exportBackupFile(backupDeps, event.currentTarget as HTMLButtonElement);
    });
    $("backupImport").addEventListener("click", () => {
        ($("backupImportFile") as HTMLInputElement).click();
    });
    $("backupImportFile").addEventListener("change", (event) => {
        void importBackupFile(backupDeps, event.currentTarget as HTMLInputElement).then(async () => {
            await loadWatches();
            renderWatchBar();
            renderWatchSettings();
            await refreshDeadMarksStatus();
            await refreshQueueHistoryMarks();
        });
    });
    $("hitomiHistoryImport").addEventListener("click", () => {
        ($("hitomiHistoryImportFile") as HTMLInputElement).click();
    });
    $("hitomiHistoryImportFile").addEventListener("change", (event) => {
        void importHitomiHistoryFile(backupDeps, event.currentTarget as HTMLInputElement).then(async () => {
            await refreshQueueHistoryMarks();
        });
    });
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
} else {
    boot();
}
