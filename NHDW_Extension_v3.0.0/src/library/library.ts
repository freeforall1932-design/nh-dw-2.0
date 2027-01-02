// Library tab (INDEXER_PLAN.md §5, Phase 1): a full-tab dashboard opened with
// chrome.tabs.create, same pattern as chapters.html. Six rail sections —
// Browse (the offline index), Translate, Bookmarks, History, Queue, Settings.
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
import { normalizeLibrarianToken, normalizeLibrarianUrl, normalizeTranslatorToken, normalizeTranslatorUrl, probeLibrarian, probeTranslator, LIBRARIAN_TOKEN_STORAGE, LIBRARIAN_TOKEN_URL_STORAGE, LIBRARIAN_URL_STORAGE, TRANSLATOR_TOKEN_STORAGE, TRANSLATOR_TOKEN_URL_STORAGE, TRANSLATOR_URL_STORAGE } from "./translatorEndpoint";
import { downloadTranslationFile, getTranslationStatus, isTerminalTranslation, startLibraryTranslation, startUploadTranslation, supportedTranslationFile, TranslationStatus } from "./translatorJobs";
import { fetchLibrarianThumbnail, librarianThumbKey, LibrarianItem, searchLibrarian } from "./librarianEndpoint";
import { normalizeRedrawUrl, probeRedraw, redrawImage, REDRAW_URL_STORAGE, REDRAW_TOKEN_STORAGE, REDRAW_TOKEN_URL_STORAGE } from "./redrawEndpoint";
import { buildUpscalePlan, fetchUpscaleDriveInfo, fetchUpscaleModels, normalizeUpscaleUrl, probeUpscale, upscaleImage, UPSCALE_URL_STORAGE, UPSCALE_TOKEN_STORAGE, UPSCALE_TOKEN_URL_STORAGE, UpscaleOptions } from "./upscaleEndpoint";
import { classifyImage, fetchMediaQueue, fetchReviewQueue, fetchSorterDoctor, fetchSorterModels, fetchSorterRules, groupStagedAnswers, normalizeSorterUrl, normalizeStagedEntries, probeSorter, recheckMedia, sortMihonBackup, stageMediaReview, stageSorterReview, submitMediaReview, submitReviewAnswers, SORTER_URL_STORAGE, SORTER_TOKEN_STORAGE, SORTER_TOKEN_URL_STORAGE, SorterHealth, SorterMediaItem, SorterMediaQueue, SorterQuestion, SorterReviewQueue, SorterStagedEntry } from "./sorterEndpoint";
import { chipsFromRulesSpec, mergeTaxonomyChips, TaxonomyChip } from "./taxonomy";
import { buildAssetsLedgerLines, buildSlicePackFiles, planSlicePack, readSlicePackPage, SlicePackFile } from "./sliceHarvest";
import { chooseVolume, dataRootSupported, forgetVolume, regrantVolume, rememberVolumeObservations, renameVolume, setPrimaryVolume, volumeStates, VolumeState } from "./volumeManager";
import { cleanDuplicates, DuplicateGroup, moveUniqueAsset, redundantCopies, scanVolumeDuplicates, VolumeAsset } from "./volumeReconcile";
import { composeGalleryKey, toGalleryKey } from "../utils/siteKeys";
import { clearVisits, listAllVisits, VisitedEntry } from "../utils/visitedLog";
import { DOWNLOAD_HISTORY_KEY } from "../utils/downloadHistory";
import type { BookmarkCandidate } from "../utils/bookmarkQueue";
import { candidateFromGalleryRow, chunkArray, SEND_CHUNK } from "./sendQueue";
import { WATCHES_STORAGE, WATCH_AUTO_REFRESH_STORAGE, WATCH_LAST_AUTO_REFRESH_STORAGE, isAutoRefreshDue, Watch, createWatch, sanitizeWatchList } from "./watches";
import { refreshWatch } from "./watchRefresh";
import { dataRootStatus, DOWNLOAD_TO_ROOT_STORAGE } from "./dataRoot";
import { DEAD_MARKS_STORAGE, normalizeDeadMarks, readDeadMarks, writeDeadMarks } from "./deadMarks";
import { buildMirrorSearchUrl } from "../utils/mirrorFallback";
import { API_KEY_STORAGE } from "../shared/utils/apiAuth";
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
    sources.forEach((source) => {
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
    const translate = $("translateSelection") as HTMLButtonElement;
    translate.disabled = titles === 0;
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
            if (volumeUiStates.filter((volume) => volume.status === "online").length > 1 && !window.confirm("Remove the " + source.meta.site + " index from all online folders? Offline folders stay untouched.")) return;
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
        if (item.error) { loadProblems++; continue; }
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

let volumeUiStates: VolumeState[] = [];
const volumePreviousStatuses = new Map<string, string>();
let volumeGroups: DuplicateGroup[] = [];
let volumeAssets: VolumeAsset[] = [];
let volumeScanBusy = false;

function volumeStateLabel(volume: VolumeState): string {
    if (volume.status === "offline") return "Unplugged / offline (skipped)";
    if (volume.status === "needs-grant") return "Needs re-grant";
    if (volume.status === "denied") return "Access denied";
    return volume.writable ? "Online" : "Online (read-only)";
}

function renderVolumeList(): void {
    const host = $("volumeList"); host.textContent = "";
    for (const volume of volumeUiStates) {
        const row = document.createElement("div"); row.className = "volumeRow";
        const label = document.createElement("span"); label.textContent = volume.label + " — " + volumeStateLabel(volume) + (volume.role === "primary" ? " · Primary" : " · Secondary"); row.appendChild(label);
        const primary = document.createElement("button"); primary.type = "button"; primary.className = "secondary"; primary.textContent = "Make primary"; primary.disabled = volume.role === "primary";
        primary.addEventListener("click", () => { void setPrimaryVolume(volume.volumeId).then(() => refreshDataRootStatus()); }); row.appendChild(primary);
        if (volume.status === "needs-grant" || volume.status === "denied" || (volume.status === "online" && !volume.writable)) {
            const grant = document.createElement("button"); grant.type = "button"; grant.className = "secondary"; grant.textContent = "Re-grant";
            grant.addEventListener("click", () => { void regrantVolume(volume.volumeId).then(async (outcome) => { await refreshDataRootStatus(); if (!outcome.ok) $("dataRootStatus").textContent = outcome.error || "Access was not granted."; }).then(() => reloadFromStore()); }); row.appendChild(grant);
        }
        const rename = document.createElement("button"); rename.type = "button"; rename.className = "secondary"; rename.textContent = "Rename";
        rename.addEventListener("click", () => { const label = window.prompt("Label for this folder", volume.label); if (label && label.trim()) void renameVolume(volume.volumeId, label).then(() => refreshDataRootStatus()); }); row.appendChild(rename);
        const forget = document.createElement("button"); forget.type = "button"; forget.className = "secondary"; forget.textContent = "Forget"; forget.title = "Remove this folder from the registry; files are never deleted";
        forget.addEventListener("click", () => { if (!window.confirm("Forget " + volume.label + "? The folder and its files stay untouched.")) return; void forgetVolume(volume.volumeId).then(() => refreshDataRootStatus()).then(() => reloadFromStore()); }); row.appendChild(forget);
        host.appendChild(row);
    }
    const select = $("volumeKeepSelect") as HTMLSelectElement; const previous = select.value; select.textContent = "";
    for (const volume of volumeUiStates.filter((v) => v.status === "online")) { const option = document.createElement("option"); option.value = volume.volumeId; option.textContent = volume.label + (volume.role === "primary" ? " (Primary)" : ""); select.appendChild(option); }
    if (previous && Array.from(select.options).some((option) => option.value === previous)) select.value = previous;
    const online = volumeUiStates.filter((v) => v.status === "online").length;
    ($("volumeReview") as HTMLButtonElement).disabled = online < 2 || volumeScanBusy;
    updateVolumeMove();
}

function updateVolumeMove(): void {
    const target = ($("volumeKeepSelect") as HTMLSelectElement).value;
    const volume = volumeUiStates.find((candidate) => candidate.volumeId === target);
    const button = $("volumeMove") as HTMLButtonElement;
    button.disabled = !volume || !volume.writable;
    button.title = volume && !volume.writable ? "Select a writable destination to move items." : "Copy and verify before removing source copies.";
}

async function refreshDataRootStatus(): Promise<void> {
    const status = $("dataRootStatus"); const choose = $("dataRootChoose") as HTMLButtonElement;
    const regrant = $("dataRootRegrant") as HTMLButtonElement; const clear = $("dataRootClear") as HTMLButtonElement;
    try {
        const states = await volumeStates(); volumeUiStates = states;
        const prior = (volume: VolumeState) => volumePreviousStatuses.get(volume.volumeId) || volume.lastStatus;
        const reconnected = states.filter((volume) => volume.status === "online" && (prior(volume) === "offline" || prior(volume) === "needs-grant" || prior(volume) === "denied"));
        const changed = states.some((volume) => { const old = volumePreviousStatuses.get(volume.volumeId); return !!old && old !== volume.status; });
        for (const volume of states) volumePreviousStatuses.set(volume.volumeId, volume.status);
        void rememberVolumeObservations(states).catch(() => undefined);
        renderVolumeList();
        choose.disabled = !dataRootSupported();
        const primary = states.find((volume) => volume.role === "primary") || states[0];
        regrant.hidden = !(primary && (primary.status === "needs-grant" || primary.status === "denied" || (primary.status === "online" && !primary.writable)));
        clear.hidden = states.length === 0; clear.textContent = states.length > 1 ? "Forget primary folder" : "Back to browser storage";
        if (states.length === 0) status.textContent = "Using browser-internal storage. Add a folder on D:, E: or another drive; the first folder copies existing indexes and thumbnails without deleting the originals.";
        else status.textContent = states.map((volume) => volume.label + ": " + volumeStateLabel(volume) + (volume.role === "primary" ? " (Primary)" : "")).join(" · ");
        if (reconnected.length) {
            $("volumeReconnect").hidden = false; $("volumeReconnectText").textContent = reconnected.map((volume) => volume.label).join(", ") + " reconnected — review duplicates before deleting anything.";
            if (states.filter((volume) => volume.status === "online").length > 1) void reviewVolumes();
        }
        if (changed || reconnected.length) await reloadFromStore();
    } catch (error) { status.textContent = "The data-root status could not be read: " + (error instanceof Error ? error.message : String(error)); }
    void refreshDestinationToggle();
}

function formatVolumeBytes(bytes: number): string { if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB"; if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB"; return bytes.toLocaleString() + " B"; }

function renderVolumeDuplicates(): void {
    const host = $("volumeDuplicateList"); host.textContent = "";
    for (const group of volumeGroups) {
        const row = document.createElement("div"); row.className = "volumeDuplicate";
        const title = document.createElement("p"); title.textContent = group.kind + " · " + group.key.replace("\u0000", " / "); row.appendChild(title);
        for (const copy of group.copies) { const line = document.createElement("p"); line.className = "hint"; const volume = volumeUiStates.find((v) => v.volumeId === copy.volumeId); line.textContent = (volume ? volume.label : copy.volumeId) + ": " + copy.relPath + (copy.range ? " (" + copy.range + ")" : "") + " · " + formatVolumeBytes(copy.bytes); row.appendChild(line); }
        host.appendChild(row);
    }
    const visible = volumeGroups.length > 0; ($("volumeKeepLabel") as HTMLElement).hidden = !visible; ($("volumeKeep") as HTMLButtonElement).hidden = !visible;
    ($("volumeMove") as HTMLButtonElement).hidden = volumeUiStates.filter((v) => v.status === "online").length < 2 || !volumeAssets.some((asset) => asset.kind === "archive" || asset.kind === "sample");
    updateVolumeMove();
}

async function reviewVolumes(): Promise<void> {
    if (volumeScanBusy) return; volumeScanBusy = true; renderVolumeList();
    const status = $("volumeReviewStatus"); status.className = "hint"; status.textContent = "Scanning online folders for duplicates…";
    try {
        const result = await scanVolumeDuplicates(); volumeGroups = result.groups; volumeAssets = result.assets; renderVolumeDuplicates();
        const counts = { archive: 0, slice: 0, sample: 0, thumb: 0 };
        for (const group of volumeGroups) counts[group.kind]++;
        const summary = volumeGroups.length ? volumeGroups.length + " duplicate group(s): " + counts.archive + " archives, " + counts.slice + " indexes, " + counts.sample + " sample packs, " + counts.thumb + " thumbnails." : "No duplicate copies found across online folders.";
        status.textContent = summary + (volumeGroups.length ? " Nothing was deleted." : "");
        if (!$("volumeReconnect").hidden && volumeGroups.length) $("volumeReconnectText").textContent = $("volumeReconnectText").textContent!.split(" — ")[0] + " — " + summary + " Review before deleting anything.";
    } catch (error) { status.className = "hint bad"; status.textContent = error instanceof Error ? error.message : "Duplicate scan failed."; }
    finally { volumeScanBusy = false; renderVolumeList(); }
}

function wireDataRoot(): void {
    $("dataRootChoose").addEventListener("click", () => {
        void (async () => {
            const choose = $("dataRootChoose") as HTMLButtonElement; choose.disabled = true; let message = "";
            try {
                const label = ($("volumeLabel") as HTMLInputElement).value.trim(); const outcome = await chooseVolume(label);
                if (outcome.ok) { message = "Registered " + (outcome.name || "the chosen folder") + " — copied " + (outcome.migrated ? outcome.migrated.library : 0) + " index file(s) and " + (outcome.migrated ? outcome.migrated.thumbs : 0) + " cached thumbnail(s)."; await reloadFromStore(); refreshThumbCacheStatus(); refreshUsage(); }
                else message = outcome.error || "the folder was not chosen";
            } finally { await refreshDataRootStatus(); if (message) $("dataRootStatus").textContent = message; }
        })();
    });
    $("dataRootRegrant").addEventListener("click", () => { const primary = volumeUiStates.find((v) => v.role === "primary") || volumeUiStates[0]; if (!primary) return; void regrantVolume(primary.volumeId).then(async (outcome) => { await refreshDataRootStatus(); if (!outcome.ok) $("dataRootStatus").textContent = outcome.error || "Access was not granted."; }).then(() => reloadFromStore()); });
    $("dataRootClear").addEventListener("click", () => { const primary = volumeUiStates.find((v) => v.role === "primary") || volumeUiStates[0]; if (!primary || !window.confirm("Forget " + primary.label + "? The folder and its files stay untouched.")) return; void forgetVolume(primary.volumeId).then(() => refreshDataRootStatus()).then(() => reloadFromStore()); });
    $("dataRootRescan").addEventListener("click", () => { void refreshDataRootStatus().then(() => reloadFromStore()); });
    $("volumeKeepSelect").addEventListener("change", updateVolumeMove);
    $("volumeReview").addEventListener("click", () => { void reviewVolumes(); });
    $("volumeReconnectReview").addEventListener("click", () => { showRail("settings"); void reviewVolumes(); });
    $("volumeKeep").addEventListener("click", () => {
        const id = ($("volumeKeepSelect") as HTMLSelectElement).value; const plan = redundantCopies(volumeGroups, id); if (!id || plan.length === 0) { $("volumeReviewStatus").textContent = "No redundant copies can be removed while keeping this drive."; return; }
        const label = (volumeUiStates.find((v) => v.volumeId === id) || { label: id }).label;
        if (!window.confirm("Keep " + label + " and delete " + plan.length + " redundant copy/copies (" + formatVolumeBytes(plan.reduce((sum, row) => sum + row.bytes, 0)) + ") from other online folders? Each surviving copy is verified first.")) return;
        void cleanDuplicates(volumeGroups, id).then(async (result) => { $("volumeReviewStatus").textContent = "Deleted " + result.deleted + " redundant copy/copies (" + formatVolumeBytes(result.bytes) + "); skipped " + result.skipped + "." + (result.errors.length ? " " + result.errors.join("; ") : ""); await reviewVolumes(); });
    });
    $("volumeMove").addEventListener("click", () => {
        const target = ($("volumeKeepSelect") as HTMLSelectElement).value; if (!target) return;
        const unique = volumeAssets.filter((row) => row.volumeId !== target && (row.kind === "archive" || row.kind === "sample") && !volumeGroups.some((group) => group.kind === row.kind && group.key === row.key && group.copies.some((copy) => copy.volumeId === target)));
        if (unique.length === 0) { $("volumeReviewStatus").textContent = "No unique archives or sample packs to move to this drive."; return; }
        if (!window.confirm("Copy and verify " + unique.length + " unique archive/sample item(s) to the selected drive, then remove the source copies? Existing destination files are never overwritten.")) return;
        void (async () => { let moved = 0; let skipped = 0; const errors: string[] = []; for (const row of unique) { const result = await moveUniqueAsset(row, target); moved += result.deleted; skipped += result.skipped; errors.push(...result.errors); } $("volumeReviewStatus").textContent = "Moved " + moved + " item(s); skipped " + skipped + "." + (errors.length ? " " + errors.join("; ") : ""); await reviewVolumes(); })();
    });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void refreshDataRootStatus(); });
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

function wireSliceBuilder(): void {
    const siteInput = $("sliceSite") as HTMLInputElement;
    const idInput = $("sliceId") as HTMLInputElement;
    const titlePagesInput = $("slicePageCount") as HTMLInputElement;
    const enabledInput = $("slicePackEnabled") as HTMLInputElement;
    const startRange = $("sliceStart") as HTMLInputElement;
    const startNum = $("sliceStartNum") as HTMLInputElement;
    const countRange = $("sliceCount") as HTMLInputElement;
    const countNum = $("sliceCountNum") as HTMLInputElement;
    const chunkSelect = $("sliceChunkPages") as HTMLSelectElement;
    const filesInput = $("sliceFiles") as HTMLInputElement;
    const planHint = $("slicePlan");
    const status = $("sliceStatus");
    const previewImg = $("slicePreviewImg") as HTMLImageElement;
    const downloadBlob = (blob: Blob, filename: string) => {
        const objectUrl = URL.createObjectURL(blob); const anchor = document.createElement("a");
        anchor.href = objectUrl; anchor.download = filename;
        document.body.appendChild(anchor); anchor.click(); anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    };
    let builtFiles: SlicePackFile[] = [];
    let previewUrl = "";
    const setStatus = (message: string, bad = false) => { status.textContent = message; status.className = bad ? "hint bad" : "hint"; };
    const intValue = (input: HTMLInputElement): number => { const value = Number(input.value); return Number.isInteger(value) ? value : NaN; };
    const clamped = (value: number, fallback: number): number => {
        if (!Number.isInteger(value)) return fallback;
        return Math.min(1000, Math.max(1, value));
    };
    const chunkPages = (): number => { const value = Number(chunkSelect.value); return Number.isInteger(value) && value >= 1 ? value : 3; };
    const saveSettings = (): void => {
        try {
            localStorage.setItem("nhdw-slice-builder", JSON.stringify({
                site: siteInput.value, id: idInput.value, titlePages: titlePagesInput.value,
                enabled: enabledInput.checked, startPage: startNum.value, savePages: countNum.value,
                chunkPages: chunkSelect.value,
            }));
        } catch (_) { /* storage unavailable (private mode / test harness): settings simply do not persist */ }
    };
    const loadSettings = (): void => {
        try {
            const raw = localStorage.getItem("nhdw-slice-builder");
            if (!raw) return;
            const saved = JSON.parse(raw) as Record<string, unknown>;
            if (typeof saved.site === "string") siteInput.value = saved.site;
            if (typeof saved.id === "string") idInput.value = saved.id;
            if (typeof saved.titlePages === "string") titlePagesInput.value = saved.titlePages;
            if (typeof saved.enabled === "boolean") enabledInput.checked = saved.enabled;
            if (typeof saved.startPage === "string") { startNum.value = saved.startPage; startRange.value = saved.startPage; }
            if (typeof saved.savePages === "string") { countNum.value = saved.savePages; countRange.value = saved.savePages; }
            if (typeof saved.chunkPages === "string") chunkSelect.value = saved.chunkPages;
        } catch (_) { /* ignore malformed saved settings */ }
    };
    const planNow = () => planSlicePack(siteInput.value, idInput.value, intValue(titlePagesInput),
        { enabled: enabledInput.checked, startPage: clamped(intValue(startNum), 1), pageCount: clamped(intValue(countNum), 5) }, chunkPages());
    const updatePlan = (): void => {
        saveSettings();
        planHint.className = "hint";
        const titlePages = intValue(titlePagesInput);
        if (siteInput.value.trim() === "" || idInput.value.trim() === "" || !Number.isInteger(titlePages) || titlePages < 1) {
            planHint.textContent = "Fill in site, gallery id and title pages to preview the resolved pack range.";
            return;
        }
        if (!enabledInput.checked) {
            planHint.textContent = "Sample pack is off — no .pack files are written for this slice.";
            return;
        }
        let plan: ReturnType<typeof planSlicePack>;
        try {
            plan = planNow();
        } catch (error) {
            planHint.className = "hint bad";
            planHint.textContent = error instanceof Error ? error.message : String(error);
            return;
        }
        if (!plan) {
            planHint.textContent = "Start page is beyond this title — nothing would be saved. Lower the start page or fix the page count.";
            return;
        }
        planHint.textContent = "Pages " + plan.range.startPage + "–" + plan.range.endPage + " of " + plan.range.titlePages + " · "
            + (plan.complete ? "complete pack (full download)" : "partial pack") + " · " + plan.chunks.length
            + " chunk file(s); first: " + plan.chunks[0].relPath;
    };
    const syncPair = (range: HTMLInputElement, num: HTMLInputElement, fallback: number): void => {
        const value = String(clamped(Number.isInteger(intValue(num)) ? intValue(num) : intValue(range), fallback));
        range.value = value; num.value = value;
    };
    for (const input of [siteInput, idInput, titlePagesInput]) input.addEventListener("input", updatePlan);
    enabledInput.addEventListener("change", updatePlan);
    chunkSelect.addEventListener("change", updatePlan);
    startRange.addEventListener("input", () => { startNum.value = startRange.value; updatePlan(); });
    countRange.addEventListener("input", () => { countNum.value = countRange.value; updatePlan(); });
    startNum.addEventListener("input", () => { syncPair(startRange, startNum, 1); updatePlan(); });
    countNum.addEventListener("input", () => { syncPair(countRange, countNum, 5); updatePlan(); });
    filesInput.addEventListener("input", () => {
        if (builtFiles.length > 0) { builtFiles = []; setStatus("Page selection changed — build the pack again."); }
    });
    $("sliceBuild").addEventListener("click", () => { void (async () => {
        if (!enabledInput.checked) { setStatus("Sample pack is off — enable it to build .pack files.", true); return; }
        let plan: ReturnType<typeof planSlicePack>;
        try {
            plan = planNow();
        } catch (error) {
            setStatus(error instanceof Error ? error.message : String(error), true);
            return;
        }
        if (!plan) { setStatus("Nothing to build: no resolved range for this title (start page beyond the title?).", true); return; }
        const selected = filesInput.files;
        const count = selected ? selected.length : 0;
        if (count !== plan.range.pageCount) {
            setStatus("Selected " + count + " image(s); the resolved range needs " + plan.range.pageCount + " page(s) (" + plan.range.range + ").", true);
            return;
        }
        setStatus("Building pack…");
        try {
            const blobs: Uint8Array[] = [];
            for (const file of Array.from(selected as FileList)) blobs.push(new Uint8Array(await file.arrayBuffer()));
            builtFiles = buildSlicePackFiles(plan.site, plan.id, blobs, plan.range, chunkPages());
            for (const file of builtFiles) downloadBlob(file.blob, file.relPath);
            downloadBlob(new Blob([buildAssetsLedgerLines(plan, builtFiles)], { type: "application/json" }), "assets-ledger.jsonl");
            setStatus("Saved " + builtFiles.length + " chunk file(s) under samples/" + plan.site + "/ plus assets-ledger.jsonl.");
        } catch (error) {
            setStatus("Build failed: " + (error instanceof Error ? error.message : String(error)), true);
        }
    })(); });
    $("slicePreviewBtn").addEventListener("click", () => {
        if (builtFiles.length === 0) { setStatus("Build a pack first, then preview a page read back from its chunks.", true); return; }
        const page = intValue($("slicePreviewPage") as HTMLInputElement);
        const blob = Number.isInteger(page) ? readSlicePackPage(builtFiles, page) : null;
        if (!blob) {
            const first = builtFiles[0]; const last = builtFiles[builtFiles.length - 1];
            setStatus("No built page " + page + " in this pack (pages " + first.startPage + "–" + last.endPage + ").", true);
            return;
        }
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = URL.createObjectURL(blob);
        previewImg.src = previewUrl; previewImg.hidden = false;
        setStatus("Showing page " + page + " read back from the built chunks.");
    });
    loadSettings();
    updatePlan();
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

// Manual Translator and Librarian controls live in the Library tab. Network is
// opt-in: search/start/track/download clicks only; file selection is local.

interface SavedWebUi { url: string; token: string; }

async function readSavedWebUi(slot: "translator" | "librarian"): Promise<SavedWebUi> {
    const label = slot === "translator" ? "Translator" : "Librarian";
    const urlKey = slot === "translator" ? TRANSLATOR_URL_STORAGE : LIBRARIAN_URL_STORAGE;
    const tokenKey = slot === "translator" ? TRANSLATOR_TOKEN_STORAGE : LIBRARIAN_TOKEN_STORAGE;
    const bindingKey = slot === "translator" ? TRANSLATOR_TOKEN_URL_STORAGE : LIBRARIAN_TOKEN_URL_STORAGE;
    const normalizeUrl = slot === "translator" ? normalizeTranslatorUrl : normalizeLibrarianUrl;
    const normalizeToken = slot === "translator" ? normalizeTranslatorToken : normalizeLibrarianToken;
    const stored = await new Promise<any>((resolve) => {
        try { chrome.storage.local.get({ [urlKey]: "", [tokenKey]: "", [bindingKey]: "" }, (elems: any) => resolve(elems || {})); }
        catch (_) { resolve({}); }
    });
    const url = normalizeUrl(stored[urlKey]);
    if (!url) throw new Error("Save a " + label + " URL in Settings first.");
    const token = normalizeToken(stored[tokenKey]);
    const binding = token && typeof stored[bindingKey] === "string" ? normalizeUrl(stored[bindingKey]) : "";
    if (token && binding !== url) throw new Error("The saved token is not bound to this " + label + " URL; re-enter it in Settings.");
    return { url, token };
}

function showRail(name: string): void {
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>("#rail button[data-section]")).find((candidate) => candidate.dataset.section === name);
    if (button) button.click();
}

let librarianItems: LibrarianItem[] = [];
const LIBRARIAN_WINDOW = 60;
let librarianShown = LIBRARIAN_WINDOW;
let librarianSearchRevision = 0;
let librarianBusy = false;
const librarianSelection = new Map<string, LibrarianItem>();
let browseTranslationTitles: string[] = [];
const librarianObjectUrls = new Set<string>();
const librarianThumbnailUrls = new Map<string, string>();
const librarianThumbnailFlights = new Map<string, Promise<Blob>>();

function clearLibrarianObjectUrls(): void {
    for (const url of librarianObjectUrls) { try { URL.revokeObjectURL(url); } catch (_) { /* optional */ } }
    librarianObjectUrls.clear(); librarianThumbnailUrls.clear(); librarianThumbnailFlights.clear();
}

function translationKeys(): string[] {
    const keys = new Set<string>(Array.from(librarianSelection.keys()));
    const manual = ($("translationKeys") as HTMLTextAreaElement).value.split(/\r?\n/).map((key) => key.trim()).filter(Boolean);
    for (const key of manual) keys.add(key);
    return Array.from(keys);
}

function updateTranslationButtons(): void {
    const start = $("translationStart") as HTMLButtonElement;
    const upload = $("translationUpload") as HTMLButtonElement;
    const track = $("translationTrack") as HTMLButtonElement;
    const input = $("translationFiles") as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    start.disabled = translationBusy || translationKeys().length === 0;
    upload.disabled = translationBusy || files.length === 0 || files.some((file) => !supportedTranslationFile(file));
    track.disabled = translationBusy || !($('translationJobId') as HTMLInputElement).value.trim();
}

function renderTranslationSelection(): void {
    const host = $("translationSelectedKeys"); host.textContent = "";
    for (const [key, item] of Array.from(librarianSelection.entries())) {
        const button = document.createElement("button"); button.type = "button"; button.className = "secondary";
        button.textContent = (item.title || key) + " ×"; button.title = "Remove " + key;
        button.addEventListener("click", () => { librarianSelection.delete(key); for (const box of Array.from(document.querySelectorAll<HTMLInputElement>("#librarianResults input.rowSelect"))) if (box.dataset.key === key) box.checked = false; renderTranslationSelection(); updateTranslationButtons(); });
        host.appendChild(button);
    }
    updateTranslationButtons();
}

function renderLibrarianResults(preserve: boolean = false): void {
    const host = $("librarianResults"); host.textContent = ""; if (!preserve) clearLibrarianObjectUrls();
    for (const item of librarianItems.slice(0, librarianShown)) {
        const card = document.createElement("div"); card.className = "card";
        const select = document.createElement("input"); select.type = "checkbox"; select.className = "rowSelect"; select.dataset.key = item.key; select.checked = librarianSelection.has(item.key); select.setAttribute("aria-label", "Select " + item.title);
        select.addEventListener("change", () => { if (select.checked) librarianSelection.set(item.key, item); else librarianSelection.delete(item.key); renderTranslationSelection(); });
        card.appendChild(select);
        const cover = document.createElement("div"); cover.className = "cover coverBox"; cover.textContent = placeholderInitials(item.title);
        if (librarianThumbKey(item)) {
            const img = document.createElement("img"); img.loading = "lazy"; img.alt = ""; img.referrerPolicy = "no-referrer";
            img.addEventListener("load", () => cover.classList.add("coverLoaded"));
            img.addEventListener("error", () => { img.remove(); cover.textContent = placeholderInitials(item.title); });
            const revision = librarianSearchRevision; const cacheKey = item.key + "\u0000" + item.thumb;
            const cached = librarianThumbnailUrls.get(cacheKey);
            if (cached) img.src = cached;
            else {
                let flight = librarianThumbnailFlights.get(cacheKey);
                if (!flight) { flight = readSavedWebUi("librarian").then((config) => fetchLibrarianThumbnail(config.url, item, config.token, typeof window.fetch === "function" ? window.fetch.bind(window) : undefined)); librarianThumbnailFlights.set(cacheKey, flight); }
                void flight.then((blob) => {
                    if (revision !== librarianSearchRevision || typeof URL.createObjectURL !== "function") return;
                    let url = librarianThumbnailUrls.get(cacheKey);
                    if (!url) { url = URL.createObjectURL(blob); librarianObjectUrls.add(url); librarianThumbnailUrls.set(cacheKey, url); }
                    if (img.isConnected) img.src = url;
                }).catch((error) => { if (revision === librarianSearchRevision && img.isConnected) { img.remove(); const message = error instanceof Error ? error.message : "Thumbnail unavailable."; cover.title = message; cover.setAttribute("aria-label", message); } }).finally(() => { if (librarianThumbnailFlights.get(cacheKey) === flight) librarianThumbnailFlights.delete(cacheKey); });
            }
            cover.textContent = ""; cover.appendChild(img); const initials = document.createElement("span"); initials.textContent = placeholderInitials(item.title); initials.setAttribute("aria-hidden", "true"); cover.appendChild(initials);
        }
        card.appendChild(cover);
        const body = document.createElement("div"); body.className = "cardBody"; const title = document.createElement("p"); title.className = "cardTitle"; title.textContent = item.title; body.appendChild(title);
        const line = document.createElement("p"); line.className = "hint"; line.textContent = item.key + (item.hasTranslation ? " · translated" : ""); body.appendChild(line);
        if (item.tags.length) { const tags = document.createElement("p"); tags.className = "hint"; tags.textContent = item.tags.slice(0, 6).join(" · "); body.appendChild(tags); }
        card.appendChild(body); host.appendChild(card);
    }
    const more = $("librarianMore") as HTMLButtonElement; more.hidden = librarianItems.length <= librarianShown;
    more.textContent = "Show " + Math.min(LIBRARIAN_WINDOW, librarianItems.length - librarianShown) + " more results";
}

async function runLibrarianSearch(query?: string): Promise<void> {
    if (librarianBusy) return;
    const revision = ++librarianSearchRevision; librarianBusy = true;
    const status = $("librarianSearchStatus"); status.className = "hint"; status.textContent = "Searching Librarian…";
    const button = $("librarianSearchGo") as HTMLButtonElement; button.disabled = true;
    try {
        const config = await readSavedWebUi("librarian");
        await probeLibrarian(config.url, typeof window.fetch === "function" ? window.fetch.bind(window) : undefined, { token: config.token });
        const q = query === undefined ? ($("librarianSearch") as HTMLInputElement).value.trim() : query.trim();
        const tag = ($("librarianTag") as HTMLInputElement).value.trim();
        const result = await searchLibrarian(config.url, { q, tag, token: config.token }, typeof window.fetch === "function" ? window.fetch.bind(window) : undefined);
        if (revision !== librarianSearchRevision) return;
        librarianItems = result.items; librarianShown = LIBRARIAN_WINDOW; renderLibrarianResults();
        status.textContent = result.items.length === 0 ? "No Librarian items matched. Try a shorter title or a tag." : result.items.length.toLocaleString() + " item(s) found" + (result.count > result.items.length ? " of " + result.count.toLocaleString() : "") + (result.items.length > librarianShown ? " · " + librarianShown + " shown" : "") + ". Select a series to translate.";
    } catch (error) { if (revision === librarianSearchRevision) { status.className = "hint bad"; status.textContent = error instanceof Error ? error.message : "Librarian search failed."; } }
    finally { if (revision === librarianSearchRevision) { librarianBusy = false; button.disabled = false; } }
}

let translationBusy = false;
let translationTimer: number | null = null;
let translationPolling = false;
let activeTranslation: { id: string; url: string; token: string } | null = null;
let translationOutputs: string[] = [];
let translationFailures = 0;

function setTranslationStatus(message: string, bad: boolean = false): void { const line = $("translationStatus"); line.textContent = message; line.className = bad ? "hint bad" : "hint"; }

function stopTranslationPolling(): void {
    if (translationTimer !== null) { window.clearTimeout(translationTimer); translationTimer = null; }
}

function rememberTranslationJob(id: string, url: string): void {
    try { chrome.storage.local.set({ libraryTranslationJobId: id, libraryTranslationJobUrl: url }, () => { /* metadata only */ }); } catch (_) { /* session-only */ }
}

function saveTranslationBlob(name: string, blob: Blob): void {
    if (typeof URL.createObjectURL !== "function") throw new Error("This browser cannot save the downloaded result.");
    const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = name; link.style.display = "none"; document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) { /* already released */ } }, 30000);
}

async function downloadOutput(name: string, button?: HTMLButtonElement): Promise<void> {
    const job = activeTranslation; if (!job) return;
    if (button) button.disabled = true;
    try {
        const result = await downloadTranslationFile(job.url, job.id, name, job.token, typeof window.fetch === "function" ? window.fetch.bind(window) : undefined);
        saveTranslationBlob(result.name, result.blob);
    } catch (error) { setTranslationStatus(error instanceof Error ? error.message : "The output could not be downloaded.", true); }
    finally { if (button) button.disabled = false; }
}

function renderTranslationStatus(status: TranslationStatus): void {
    const host = $("translationResults"); host.textContent = ""; translationOutputs = [];
    const progress = $("translationProgress") as HTMLProgressElement; progress.hidden = false;
    const completed = status.files.filter((file) => file.state === "done" || file.state === "error").length;
    if (status.files.length === 0 && !isTerminalTranslation(status.state)) { progress.removeAttribute("value"); progress.max = 1; }
    else { progress.max = Math.max(1, status.files.length); progress.value = status.files.length ? completed : (isTerminalTranslation(status.state) ? 1 : 0); }
    const pages = status.files.reduce((sum, file) => sum + file.pages, 0); const segments = status.files.reduce((sum, file) => sum + file.segments, 0);
    const label = status.state === "done-errors" ? "Finished with errors" : status.state === "done" ? "Finished" : status.state === "error" ? "Failed" : status.state === "running" ? "Running" : "Queued";
    const detail = status.files.length ? " · " + completed + "/" + status.files.length + " files · " + pages + " pages · " + segments + " segments" : " · waiting for files";
    setTranslationStatus(label + detail + (status.id ? " · job " + status.id : ""), status.state === "error" || status.state === "done-errors");
    for (const file of status.files) {
        const row = document.createElement("div"); row.className = "translationOutput";
        const name = document.createElement("span"); name.textContent = file.name + " — " + file.state + (file.error ? ": " + file.error : ""); row.appendChild(name);
        for (const output of file.outputs) {
            if (translationOutputs.indexOf(output) === -1) translationOutputs.push(output);
            const button = document.createElement("button"); button.type = "button"; button.className = "secondary"; button.textContent = "Download " + output; button.addEventListener("click", () => { void downloadOutput(output, button); }); row.appendChild(button);
        }
        host.appendChild(row);
    }
    const all = $("translationDownloadAll") as HTMLButtonElement; all.hidden = translationOutputs.length === 0;
    const details = $("translationLogDetails") as HTMLDetailsElement; details.hidden = status.log.length === 0; $("translationLog").textContent = status.log.join("\n");
    if (status.state === "error" && status.log.length) setTranslationStatus("Failed: " + status.log[status.log.length - 1], true);
}

async function pollTranslation(): Promise<void> {
    const job = activeTranslation; if (!job || translationPolling) return;
    translationPolling = true;
    try {
        const status = await getTranslationStatus(job.url, job.id, job.token, typeof window.fetch === "function" ? window.fetch.bind(window) : undefined);
        if (activeTranslation !== job) return;
        translationFailures = 0; renderTranslationStatus(status);
        if (isTerminalTranslation(status.state)) { stopTranslationPolling(); return; }
        translationTimer = window.setTimeout(() => { void pollTranslation(); }, 1500);
    } catch (error) {
        if (activeTranslation !== job) return;
        translationFailures++;
        setTranslationStatus((error instanceof Error ? error.message : "Job status is unavailable.") + " Click Refresh status to retry.", true);
        if (translationFailures < 3) translationTimer = window.setTimeout(() => { void pollTranslation(); }, 3000);
    } finally { translationPolling = false; }
}

function beginTranslation(id: string, config: SavedWebUi): void {
    stopTranslationPolling(); activeTranslation = { id, url: config.url, token: config.token }; translationFailures = 0; translationOutputs = [];
    ($("translationJobId") as HTMLInputElement).value = id; ($("translationRefresh") as HTMLButtonElement).hidden = false;
    $("translationResults").textContent = ""; ($("translationDownloadAll") as HTMLButtonElement).hidden = true;
    setTranslationStatus("Queued · job " + id); rememberTranslationJob(id, config.url); updateTranslationButtons(); void pollTranslation();
}

async function startTranslation(upload: boolean): Promise<void> {
    if (translationBusy) return;
    const keys = translationKeys(); const input = $("translationFiles") as HTMLInputElement; const files = input.files ? Array.from(input.files) : [];
    if (!upload && keys.length === 0) { setTranslationStatus("Select a Librarian series or enter an exact key first.", true); return; }
    if (upload && files.length === 0) { setTranslationStatus("Choose images or PDFs before uploading.", true); return; }
    translationBusy = true; updateTranslationButtons(); setTranslationStatus(upload ? "Uploading selected files…" : "Starting translation job…");
    try {
        const config = await readSavedWebUi("translator");
        await probeTranslator(config.url, typeof window.fetch === "function" ? window.fetch.bind(window) : undefined, { token: config.token });
        const to = ($("translationTo") as HTMLInputElement).value.trim() || "en";
        const render = ($("translationRender") as HTMLInputElement).checked;
        const fetcher = typeof window.fetch === "function" ? window.fetch.bind(window) : undefined;
        const id = upload ? await startUploadTranslation(config.url, { files, to, render, token: config.token }, fetcher)
            : await startLibraryTranslation(config.url, { keys, to, render, scope: ($("translationScope") as HTMLSelectElement).value === "full" ? "full" : "cover", token: config.token }, fetcher);
        beginTranslation(id, config);
    } catch (error) { setTranslationStatus(error instanceof Error ? error.message : "Translation could not start.", true); }
    finally { translationBusy = false; updateTranslationButtons(); }
}

function openBrowseTranslation(): void {
    const titles: string[] = [];
    for (const source of sources) for (const row of source.rows) if (selection.has(rowKey(source, row)) && titles.indexOf(row[ROW.TITLE]) === -1) titles.push(row[ROW.TITLE]);
    browseTranslationTitles = titles.slice(0, 10);
    const hint = $("translationBrowseHint"); hint.hidden = titles.length === 0; hint.textContent = titles.length ? "Selected from Browse: " + titles.slice(0, 10).join(" · ") + ". Local IDs are not assumed to be Librarian keys; find exact matches or upload local pages." : "";
    ($("translationFindBrowse") as HTMLButtonElement).hidden = titles.length === 0;
    showRail("translate");
}

async function findBrowseTitles(): Promise<void> {
    if (librarianBusy || browseTranslationTitles.length === 0) return;
    librarianBusy = true; const revision = ++librarianSearchRevision; const status = $("librarianSearchStatus"); status.textContent = "Finding selected Browse titles in Librarian…";
    try {
        const config = await readSavedWebUi("librarian"); await probeLibrarian(config.url, typeof window.fetch === "function" ? window.fetch.bind(window) : undefined, { token: config.token }); const found = new Map<string, LibrarianItem>();
        for (const title of browseTranslationTitles) {
            const result = await searchLibrarian(config.url, { q: title, token: config.token }, typeof window.fetch === "function" ? window.fetch.bind(window) : undefined);
            for (const item of result.items) if (item.title.toLowerCase() === title.toLowerCase()) found.set(item.key, item);
        }
        if (revision !== librarianSearchRevision) return;
        librarianItems = Array.from(found.values()); librarianShown = LIBRARIAN_WINDOW; renderLibrarianResults();
        status.textContent = found.size ? found.size + " exact match(es). Select the series to translate." : "No exact Librarian matches. Search a shorter title or paste exact keys.";
    } catch (error) { if (revision === librarianSearchRevision) { status.className = "hint bad"; status.textContent = error instanceof Error ? error.message : "Librarian lookup failed."; } }
    finally { if (revision === librarianSearchRevision) librarianBusy = false; }
}

function wireTranslation(): void {
    $("librarianSearchGo").addEventListener("click", () => { void runLibrarianSearch(); });
    $("librarianMore").addEventListener("click", () => { librarianShown += LIBRARIAN_WINDOW; renderLibrarianResults(true); });
    $("librarianSearch").addEventListener("keydown", (event) => { if ((event as KeyboardEvent).key === "Enter") { event.preventDefault(); void runLibrarianSearch(); } });
    $("translationKeys").addEventListener("input", updateTranslationButtons);
    $("translationFiles").addEventListener("change", () => {
        const input = $("translationFiles") as HTMLInputElement; const files = input.files ? Array.from(input.files) : [];
        $("translationFilesHint").textContent = files.length ? files.length + " file(s) selected: " + files.map((file) => file.name).join(", ") + ". Nothing was uploaded; click Upload & translate to send them." : "Choosing files only previews them. Nothing is uploaded automatically.";
        if (files.some((file) => !supportedTranslationFile(file))) $("translationFilesHint").textContent += " Choose images or PDFs only.";
        updateTranslationButtons();
    });
    $("translationStart").addEventListener("click", () => { void startTranslation(false); });
    $("translationUpload").addEventListener("click", () => { void startTranslation(true); });
    $("translationJobId").addEventListener("input", updateTranslationButtons);
    $("translationTrack").addEventListener("click", () => {
        const id = ($("translationJobId") as HTMLInputElement).value.trim(); if (!id) return;
        void readSavedWebUi("translator").then(async (config) => { await probeTranslator(config.url, typeof window.fetch === "function" ? window.fetch.bind(window) : undefined, { token: config.token }); beginTranslation(id, config); }).catch((error) => setTranslationStatus(error instanceof Error ? error.message : "Could not track the job.", true));
    });
    $("translationRefresh").addEventListener("click", () => { stopTranslationPolling(); void pollTranslation(); });
    $("translationDownloadAll").addEventListener("click", () => { void (async () => { for (const name of translationOutputs.slice()) await downloadOutput(name); })(); });
    $("translationFindBrowse").addEventListener("click", () => { void findBrowseTitles(); });
    $("translateSelection").addEventListener("click", openBrowseTranslation);
    try { chrome.storage.local.get({ libraryTranslationJobId: "", libraryTranslationJobUrl: "", [TRANSLATOR_URL_STORAGE]: "" }, (elems: any) => {
        if (elems && elems.libraryTranslationJobId && elems.libraryTranslationJobUrl && elems[TRANSLATOR_URL_STORAGE] === elems.libraryTranslationJobUrl) { ($("translationJobId") as HTMLInputElement).value = String(elems.libraryTranslationJobId); updateTranslationButtons(); }
    }); } catch (_) { /* session-only */ }
    updateTranslationButtons();
}


// ------------------------------------------------------------- settings

function wireWebUiSettings(slot: "translator" | "librarian"): void {
    const label = slot === "translator" ? "Translator" : "Librarian";
    const urlKey = slot === "translator" ? TRANSLATOR_URL_STORAGE : LIBRARIAN_URL_STORAGE;
    const tokenKey = slot === "translator" ? TRANSLATOR_TOKEN_STORAGE : LIBRARIAN_TOKEN_STORAGE;
    const bindingKey = slot === "translator" ? TRANSLATOR_TOKEN_URL_STORAGE : LIBRARIAN_TOKEN_URL_STORAGE;
    const normalizeUrl = slot === "translator" ? normalizeTranslatorUrl : normalizeLibrarianUrl;
    const normalizeToken = slot === "translator" ? normalizeTranslatorToken : normalizeLibrarianToken;
    const probe = slot === "translator" ? probeTranslator : probeLibrarian;
    const input = $(slot + "Url") as HTMLInputElement;
    const tokenInput = $(slot + "Token") as HTMLInputElement;
    const save = $(slot + "Save") as HTMLButtonElement;
    const open = $(slot + "Open") as HTMLButtonElement;
    const test = $(slot + "Test") as HTMLButtonElement;
    const clear = $(slot + "Clear") as HTMLButtonElement;
    const status = $(slot + "Status");
    let savedUrl = "";
    let savedToken = "";
    let tokenUrl = "";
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
            return { url: normalizeUrl(input.value), token: normalizeToken(tokenInput.value) };
        } catch (error) {
            setStatus(error instanceof Error ? error.message : "Enter valid " + label + " settings.", true);
            return null;
        }
    }
    function savedStatus(): string {
        if (!savedUrl && !savedToken) return "No " + label + " URL saved.";
        return savedToken ? label + " URL and token saved locally." : label + " URL saved.";
    }
    function persist(url: string, token: string): void {
        try {
            chrome.storage.local.set({
                [urlKey]: url,
                [tokenKey]: token,
                [bindingKey]: token ? url : "",
            }, () => {
                if (runtimeError()) {
                    setStatus("Could not save " + label + " settings in this browser.", true);
                    return;
                }
                settingsChanged(url, token);
                savedUrl = url;
                savedToken = token;
                tokenUrl = token ? url : "";
                storedPresent = !!url || !!token;
                input.value = url;
                tokenInput.value = token;
                updateButtons();
                setStatus(url ? (token ? label + " URL and token saved locally." : label + " URL saved.") : label + " URL and token cleared.");
            });
        } catch (_) {
            setStatus("Could not save " + label + " settings in this browser.", true);
        }
    }
    function clearLibrarianSelection(): void {
        if (slot !== "librarian") return;
        librarianSearchRevision++; librarianBusy = false; librarianItems = []; librarianShown = LIBRARIAN_WINDOW; librarianSelection.clear(); clearLibrarianObjectUrls();
        $("librarianResults").textContent = ""; ($("librarianMore") as HTMLButtonElement).hidden = true; $("librarianSearchStatus").textContent = "Librarian URL changed; search again for this service.";
        ($("librarianSearchGo") as HTMLButtonElement).disabled = false; renderTranslationSelection();
    }
    function settingsChanged(url: string, token: string): void {
        if (slot === "librarian") { if (savedUrl && savedUrl !== url) clearLibrarianSelection(); return; }
        if (!activeTranslation) return;
        if (savedUrl && savedUrl !== url) {
            stopTranslationPolling(); activeTranslation = null; translationOutputs = [];
            $("translationResults").textContent = ""; ($("translationDownloadAll") as HTMLButtonElement).hidden = true;
            ($("translationRefresh") as HTMLButtonElement).hidden = true; setTranslationStatus("Translator URL changed; track the job again only if it belongs to this service.");
        } else if (savedToken !== token) activeTranslation.token = token;
    }
    function readStored(elems: any): void {
        const rawUrl = elems && elems[urlKey];
        const rawToken = elems && elems[tokenKey];
        const rawBinding = elems && elems[bindingKey];
        storedPresent = (typeof rawUrl === "string" && !!rawUrl.trim()) || (typeof rawToken === "string" && !!rawToken.trim()) || (typeof rawBinding === "string" && !!rawBinding.trim());
        let nextUrl = "";
        let nextToken = "";
        let issue = "";
        try { nextUrl = normalizeUrl(rawUrl); }
        catch (_) { issue = "The saved " + label + " URL is invalid; clear it or enter a new one."; }
        try {
            const token = normalizeToken(rawToken);
            const binding = typeof rawBinding === "string" ? normalizeUrl(rawBinding) : "";
            if (token && nextUrl && binding === nextUrl) nextToken = token;
            else if (token && nextUrl) issue = "The saved token is not bound to this " + label + " URL; re-enter it for this URL.";
        } catch (_) { issue = "The saved " + label + " token is invalid; clear it or enter a new one."; }
        if (!input.value.trim() || input.value.trim() === savedUrl) input.value = nextUrl;
        if (!tokenInput.value.trim() || tokenInput.value.trim() === savedToken) tokenInput.value = nextToken;
        settingsChanged(nextUrl, nextToken);
        savedUrl = nextUrl;
        savedToken = nextToken;
        tokenUrl = nextToken ? nextUrl : "";
        if (issue) setStatus(issue, true);
        else if (savedUrl) setStatus(savedStatus());
        else setStatus("No " + label + " URL saved.");
        updateButtons();
    }

    try {
        chrome.storage.local.get({ [urlKey]: "", [tokenKey]: "", [bindingKey]: "" }, (elems: any) => {
            if (runtimeError()) { setStatus("Could not read saved " + label + " settings.", true); return; }
            readStored(elems);
        });
    } catch (_) { /* the user can still enter settings for this session */ }
    try {
        chrome.storage.onChanged.addListener((changes: any, area: string) => {
            if (area !== "local" || !changes || (!changes[urlKey] && !changes[tokenKey] && !changes[bindingKey])) return;
            const elems: any = {
                [urlKey]: savedUrl,
                [tokenKey]: savedToken,
                [bindingKey]: savedToken ? savedUrl : "",
            };
            for (const key of [urlKey, tokenKey, bindingKey]) {
                if (changes[key]) elems[key] = changes[key].newValue;
            }
            readStored(elems);
        });
    } catch (_) { /* storage events are optional */ }

    input.addEventListener("input", () => {
        revision++;
        try {
            const next = normalizeUrl(input.value);
            if ((tokenUrl || savedUrl) && next !== (tokenUrl || savedUrl) && tokenInput.value.trim()) {
                tokenInput.value = ""; tokenUrl = "";
                setStatus("URL changed; re-enter the token for this " + label + ".");
            } else if (input.value.trim() === savedUrl && tokenInput.value.trim() === savedToken) setStatus(savedStatus());
            else setStatus("Unsaved " + label + " settings.");
        } catch (_) {
            if (tokenInput.value.trim()) { tokenInput.value = ""; tokenUrl = ""; }
            setStatus("Unsaved " + label + " settings.");
        }
        updateButtons();
    });
    tokenInput.addEventListener("input", () => {
        revision++;
        try { tokenUrl = normalizeUrl(input.value); } catch (_) { tokenUrl = ""; }
        updateButtons();
        setStatus(input.value.trim() === savedUrl && tokenInput.value.trim() === savedToken ? savedStatus() : "Unsaved " + label + " settings.");
    });
    save.addEventListener("click", () => {
        const current = currentSettings();
        if (!current) return;
        if (!current.url && current.token) { setStatus("Enter a " + label + " URL before saving a token.", true); return; }
        revision++;
        persist(current.url, current.token);
    });
    clear.addEventListener("click", () => {
        revision++;
        input.value = "";
        tokenInput.value = "";
        tokenUrl = "";
        persist("", "");
    });
    open.addEventListener("click", () => {
        let url = "";
        try { url = normalizeUrl(input.value); }
        catch (error) { setStatus(error instanceof Error ? error.message : "Enter a valid " + label + " URL.", true); return; }
        if (!url) return;
        revision++;
        try {
            if (chrome.tabs && typeof chrome.tabs.create === "function") {
                chrome.tabs.create({ url }, () => {
                    if (runtimeError()) setStatus("Could not open the " + label + " tab.", true);
                });
            } else {
                window.open(url, "_blank", "noopener,noreferrer");
            }
            setStatus("Opened " + label + " Web UI in a new tab.");
        } catch (_) {
            setStatus("Could not open the " + label + " tab.", true);
        }
    });
    test.addEventListener("click", () => {
        const current = currentSettings();
        if (!current || !current.url) return;
        const run = ++revision;
        testing = true;
        updateButtons();
        setStatus("Testing " + label + " API…");
        const fetcher = typeof window.fetch === "function" ? window.fetch.bind(window) : undefined;
        void probe(current.url, fetcher, { token: current.token }).then((result) => {
            if (run !== revision) return;
            const version = result.version ? " (v" + result.version + ")" : "";
            let message = "Connected to " + label + " Web UI" + version + ".";
            if (result.legacy) {
                message = "Connected to " + label + " Web UI (legacy /api/info).";
                if (result.modelConfigured === true) message += " Vision endpoint configured.";
                if (result.modelConfigured === false) message += " Vision endpoint is not configured in the Web UI.";
            }
            setStatus(message);
        }).catch((error) => {
            if (run === revision) setStatus(error instanceof Error ? error.message : label + " connection failed.", true);
        }).then(() => {
            testing = false;
            updateButtons();
        });
    });
    updateButtons();
}

function wireRedraw(): void {
    const urlInput = $("redrawUrl") as HTMLInputElement;
    const tokenInput = $("redrawToken") as HTMLInputElement;
    const settingsStatus = $("redrawSettingsStatus");
    const runStatus = $("redrawRunStatus");
    const imageInput = $("redrawImageFile") as HTMLInputElement;
    const maskInput = $("redrawMaskFile") as HTMLInputElement;
    const runButton = $("redrawRun") as HTMLButtonElement;
    let savedUrl = "";
    let busy = false;
    let healthKey = "";
    const currentHealthKey = () => { try { return normalizeRedrawUrl(urlInput.value) + "\n" + tokenInput.value.trim(); } catch (_) { return ""; } };
    const setSettings = (message: string, bad = false) => { settingsStatus.textContent = message; settingsStatus.className = bad ? "hint bad" : "hint"; };
    const updateRun = () => { runButton.disabled = busy || !healthKey || healthKey !== currentHealthKey() || !imageInput.files?.length || !maskInput.files?.length; };
    try {
        chrome.storage.local.get({ [REDRAW_URL_STORAGE]: "", [REDRAW_TOKEN_STORAGE]: "", [REDRAW_TOKEN_URL_STORAGE]: "" }, (data: any) => {
            try {
                savedUrl = normalizeRedrawUrl(data?.[REDRAW_URL_STORAGE]);
                const binding = normalizeRedrawUrl(data?.[REDRAW_TOKEN_URL_STORAGE]);
                urlInput.value = savedUrl;
                tokenInput.value = data?.[REDRAW_TOKEN_STORAGE] && binding === savedUrl ? String(data[REDRAW_TOKEN_STORAGE]) : "";
                setSettings(savedUrl ? "Redraw URL and settings loaded locally." : "No Redraw URL saved.");
            } catch (error) { setSettings(error instanceof Error ? error.message : "Saved Redraw settings are invalid.", true); }
        });
    } catch (_) { /* session entry remains available */ }
    urlInput.addEventListener("input", () => {
        healthKey = "";
        try { if (normalizeRedrawUrl(urlInput.value) !== savedUrl) tokenInput.value = ""; } catch (_) { tokenInput.value = ""; }
        setSettings(urlInput.value.trim() === savedUrl ? "Saved Redraw settings. Test the connection before running." : "Unsaved Redraw settings."); updateRun();
    });
    tokenInput.addEventListener("input", () => { healthKey = ""; updateRun(); setSettings("Token changed. Test the connection before running."); });
    $("redrawSave").addEventListener("click", () => {
        try {
            const url = normalizeRedrawUrl(urlInput.value);
            const token = tokenInput.value.trim();
            if (token.length > 2048 || /[^\x20-\x7e]/.test(token)) throw new Error("Redraw token must be printable ASCII (up to 2048 characters).");
            chrome.storage.local.set({ [REDRAW_URL_STORAGE]: url, [REDRAW_TOKEN_STORAGE]: token, [REDRAW_TOKEN_URL_STORAGE]: token ? url : "" }, () => {
                if (chrome.runtime?.lastError) { setSettings("Could not save Redraw settings.", true); return; }
                savedUrl = url; healthKey = ""; updateRun(); setSettings(url ? "Redraw URL and token saved locally. Test the connection before running." : "Redraw settings cleared.");
            });
        } catch (error) { setSettings(error instanceof Error ? error.message : "Invalid Redraw settings.", true); }
    });
    $("redrawClear").addEventListener("click", () => {
        urlInput.value = ""; tokenInput.value = "";
        healthKey = ""; updateRun();
        chrome.storage.local.set({ [REDRAW_URL_STORAGE]: "", [REDRAW_TOKEN_STORAGE]: "", [REDRAW_TOKEN_URL_STORAGE]: "" }, () => { savedUrl = ""; setSettings("Redraw settings cleared."); });
    });
    $("redrawTest").addEventListener("click", () => {
        try {
            const url = normalizeRedrawUrl(urlInput.value); const token = tokenInput.value.trim();
            healthKey = ""; updateRun(); setSettings("Checking Redraw slot…");
            void probeRedraw(url, token, window.fetch.bind(window)).then((result) => {
                if (currentHealthKey() !== url + "\n" + token) return;
                healthKey = url + "\n" + token; setSettings("Connected to RedrawHarness v" + result.version + ". Redraw is ready."); updateRun();
            }).catch((error) => {
                if (currentHealthKey() !== url + "\n" + token) return;
                healthKey = ""; updateRun(); setSettings(error instanceof Error ? error.message : "Redraw connection failed.", true);
            });
        } catch (error) { setSettings(error instanceof Error ? error.message : "Enter a valid Redraw URL.", true); }
    });
    imageInput.addEventListener("change", updateRun); maskInput.addEventListener("change", updateRun);
    runButton.addEventListener("click", () => {
        if (busy) return;
        if (!healthKey || healthKey !== currentHealthKey()) { runStatus.textContent = "Test the Redraw connection successfully before submitting files."; updateRun(); return; }
        const image = imageInput.files?.[0]; const mask = maskInput.files?.[0];
        if (!image || !mask) return;
        let url = "";
        try { url = normalizeRedrawUrl(urlInput.value); if (!url) throw new Error("Save a Redraw URL in Settings first."); }
        catch (error) { runStatus.textContent = error instanceof Error ? error.message : "Redraw URL is invalid."; return; }
        busy = true; updateRun(); runStatus.textContent = "Uploading the selected image and mask to Redraw…";
        void redrawImage(url, image, mask, tokenInput.value.trim(), window.fetch.bind(window)).then((blob) => {
            const objectUrl = URL.createObjectURL(blob); const anchor = document.createElement("a");
            anchor.href = objectUrl; anchor.download = (image.name.replace(/\.[^.]*$/, "") || "image") + ".redrawn.png";
            document.body.appendChild(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
            runStatus.textContent = "Redraw finished. The PNG was downloaded as a new file; the source remains unchanged.";
        }).catch((error) => { runStatus.textContent = error instanceof Error ? error.message : "Redraw failed."; })
            .then(() => { busy = false; updateRun(); });
    });
    updateRun();
}

// Phase C of the koboldcpp hardening handoff: show this extension's own
// origin so it can be pasted into a slot launch's --cors-origin allowlist
// (Colab CorsOrigins). Display/copy only — no fetches, no permissions.
function wireExtensionOrigin(): void {
    const valueHost = $("extensionOriginValue");
    const status = $("extensionOriginStatus");
    let origin = "";
    try {
        const id = chrome.runtime && typeof chrome.runtime.id === "string" ? chrome.runtime.id : "";
        origin = id ? "chrome-extension://" + id : "";
    } catch (_) { origin = ""; }
    valueHost.textContent = origin || "(extension id unavailable here — open this extension's Details page to see its ID)";
    $("extensionOriginCopy").addEventListener("click", () => {
        if (!origin) { status.textContent = "No extension origin to copy in this context."; return; }
        const done = () => { status.textContent = "Copied " + origin + " — paste it into the launch's CorsOrigins field."; };
        try {
            const clipboard = navigator.clipboard;
            if (clipboard && typeof clipboard.writeText === "function") {
                void clipboard.writeText(origin).then(done, () => { status.textContent = "Copy was refused by the browser — select the origin text and copy it manually."; });
            } else {
                status.textContent = "Clipboard unavailable here — select the origin text and copy it manually.";
            }
        } catch (_) { status.textContent = "Copy failed — select the origin text and copy it manually."; }
    });
}

function wireUpscale(): void {
    const urlInput = $("upscaleUrl") as HTMLInputElement;
    const tokenInput = $("upscaleToken") as HTMLInputElement;
    const settingsStatus = $("upscaleSettingsStatus");
    const runStatus = $("upscaleRunStatus");
    const imageInput = $("upscaleImageFile") as HTMLInputElement;
    const runButton = $("upscaleRun") as HTMLButtonElement;
    const modelsButton = $("upscaleModelsRun") as HTMLButtonElement;
    const buildButton = $("upscaleBuildRun") as HTMLButtonElement;
    const buildResult = $("upscaleBuildResult");
    const modelList = $("upscaleModelList") as HTMLDataListElement;
    const downloadBlob = (blob: Blob, filename: string) => {
        const objectUrl = URL.createObjectURL(blob); const anchor = document.createElement("a");
        anchor.href = objectUrl; anchor.download = filename;
        document.body.appendChild(anchor); anchor.click(); anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    };
    let savedUrl = "";
    let busy = false;
    let healthKey = "";
    const currentHealthKey = () => { try { return normalizeUpscaleUrl(urlInput.value) + "\n" + tokenInput.value.trim(); } catch (_) { return ""; } };
    const setSettings = (message: string, bad = false) => { settingsStatus.textContent = message; settingsStatus.className = bad ? "hint bad" : "hint"; };
    const updateRun = () => {
        const gatedNow = !!healthKey && healthKey === currentHealthKey();
        runButton.disabled = busy || !gatedNow || !imageInput.files?.length;
        modelsButton.disabled = busy || !gatedNow;
        buildButton.disabled = busy || !gatedNow;
    };
    const fillModelList = (values: string[]) => {
        modelList.textContent = "";
        for (const value of values) {
            const option = document.createElement("option");
            option.value = value;
            modelList.appendChild(option);
        }
    };
    try {
        chrome.storage.local.get({ [UPSCALE_URL_STORAGE]: "", [UPSCALE_TOKEN_STORAGE]: "", [UPSCALE_TOKEN_URL_STORAGE]: "" }, (data: any) => {
            try {
                savedUrl = normalizeUpscaleUrl(data?.[UPSCALE_URL_STORAGE]);
                const binding = normalizeUpscaleUrl(data?.[UPSCALE_TOKEN_URL_STORAGE]);
                urlInput.value = savedUrl;
                tokenInput.value = data?.[UPSCALE_TOKEN_STORAGE] && binding === savedUrl ? String(data[UPSCALE_TOKEN_STORAGE]) : "";
                setSettings(savedUrl ? "Upscale URL and settings loaded locally." : "No Upscale URL saved.");
            } catch (error) { setSettings(error instanceof Error ? error.message : "Saved Upscale settings are invalid.", true); }
        });
    } catch (_) { /* session entry remains available */ }
    urlInput.addEventListener("input", () => {
        healthKey = "";
        try { if (normalizeUpscaleUrl(urlInput.value) !== savedUrl) tokenInput.value = ""; } catch (_) { tokenInput.value = ""; }
        setSettings(urlInput.value.trim() === savedUrl ? "Saved Upscale settings. Test the connection before running." : "Unsaved Upscale settings."); updateRun();
    });
    tokenInput.addEventListener("input", () => { healthKey = ""; updateRun(); setSettings("Token changed. Test the connection before running."); });
    $("upscaleSave").addEventListener("click", () => {
        try {
            const url = normalizeUpscaleUrl(urlInput.value);
            const token = tokenInput.value.trim();
            if (token.length > 2048 || /[^\x20-\x7e]/.test(token)) throw new Error("Upscale token must be printable ASCII (up to 2048 characters).");
            chrome.storage.local.set({ [UPSCALE_URL_STORAGE]: url, [UPSCALE_TOKEN_STORAGE]: token, [UPSCALE_TOKEN_URL_STORAGE]: token ? url : "" }, () => {
                if (chrome.runtime?.lastError) { setSettings("Could not save Upscale settings.", true); return; }
                savedUrl = url; healthKey = ""; updateRun(); setSettings(url ? "Upscale URL and token saved locally. Test the connection before running." : "Upscale settings cleared.");
            });
        } catch (error) { setSettings(error instanceof Error ? error.message : "Invalid Upscale settings.", true); }
    });
    $("upscaleClear").addEventListener("click", () => {
        urlInput.value = ""; tokenInput.value = "";
        healthKey = ""; updateRun();
        chrome.storage.local.set({ [UPSCALE_URL_STORAGE]: "", [UPSCALE_TOKEN_STORAGE]: "", [UPSCALE_TOKEN_URL_STORAGE]: "" }, () => { savedUrl = ""; setSettings("Upscale settings cleared."); });
    });
    $("upscaleTest").addEventListener("click", () => {
        try {
            const url = normalizeUpscaleUrl(urlInput.value); const token = tokenInput.value.trim();
            healthKey = ""; updateRun(); setSettings("Checking Upscale slot…");
            void probeUpscale(url, token, window.fetch.bind(window)).then((result) => {
                if (currentHealthKey() !== url + "\n" + token) return;
                healthKey = url + "\n" + token;
                const cap = result.maxUploadBytes > 0 ? " Upload limit ≈" + Math.round(result.maxUploadBytes / 1048576) + " MB." : "";
                setSettings("Connected to MangaPictureUpscale v" + result.version + ". " + (result.learnedBackendConfigured ? "Learned backend configured." : "No learned backend configured — results are lanczos resizes.") + cap);
                updateRun();
                // Best-effort catalog for the model field's suggestions; the
                // free-text field still works if this fetch fails.
                void fetchUpscaleModels(url, token, window.fetch.bind(window)).then((catalog) => {
                    if (currentHealthKey() !== url + "\n" + token) return;
                    fillModelList(catalog.models.map((model) => model.value));
                }).catch(() => { /* suggestions only */ });
            }).catch((error) => {
                if (currentHealthKey() !== url + "\n" + token) return;
                healthKey = ""; updateRun(); setSettings(error instanceof Error ? error.message : "Upscale connection failed.", true);
            });
        } catch (error) { setSettings(error instanceof Error ? error.message : "Enter a valid Upscale URL.", true); }
    });
    imageInput.addEventListener("change", updateRun);
    runButton.addEventListener("click", () => {
        if (busy) return;
        if (!healthKey || healthKey !== currentHealthKey()) { runStatus.textContent = "Test the Upscale connection successfully before submitting files."; updateRun(); return; }
        const image = imageInput.files?.[0];
        if (!image) return;
        let url = "";
        try { url = normalizeUpscaleUrl(urlInput.value); if (!url) throw new Error("Save an Upscale URL in Settings first."); }
        catch (error) { runStatus.textContent = error instanceof Error ? error.message : "Upscale URL is invalid."; return; }
        const intOrUndefined = (id: string) => {
            const raw = ($(id) as HTMLInputElement).value.trim();
            return raw === "" ? undefined : Number(raw);
        };
        const format = ($("upscaleFormat") as HTMLSelectElement).value;
        const options: UpscaleOptions = {
            contentType: ($("upscaleContentType") as HTMLSelectElement).value,
            scale: Number(($("upscaleScale") as HTMLSelectElement).value),
            format,
            upscaleModel: ($("upscaleModel") as HTMLInputElement).value.trim() || undefined,
            stripHeight: intOrUndefined("upscaleStripHeight"),
            overlap: intOrUndefined("upscaleOverlap"),
        };
        busy = true; updateRun(); runStatus.textContent = "Uploading the selected image to the Upscale slot…";
        void upscaleImage(url, image, options, tokenInput.value.trim(), window.fetch.bind(window)).then((result) => {
            const stem = image.name.replace(/\.[^.]*$/, "") || "page";
            const ext = format === "jpg" ? "jpg" : format;
            downloadBlob(result.blob, stem + ".upscaled-" + (result.scale || String(options.scale || 2)) + "x." + ext);
            runStatus.textContent = result.model && result.model !== "none"
                ? "Upscale finished with model " + result.model + ". The result was downloaded as a new file; the source remains unchanged."
                : "Upscale finished (lanczos resize — no learned model). The result was downloaded as a new file; the source remains unchanged.";
        }).catch((error) => { runStatus.textContent = error instanceof Error ? error.message : "Upscale failed."; })
            .then(() => { busy = false; updateRun(); });
    });
    modelsButton.addEventListener("click", () => {
        if (busy) return;
        if (!healthKey || healthKey !== currentHealthKey()) { runStatus.textContent = "Test the Upscale connection successfully first."; updateRun(); return; }
        let url = "";
        try { url = normalizeUpscaleUrl(urlInput.value); if (!url) throw new Error("Save an Upscale URL in Settings first."); }
        catch (error) { runStatus.textContent = error instanceof Error ? error.message : "Upscale URL is invalid."; return; }
        const token = tokenInput.value.trim();
        const fetcher = window.fetch.bind(window);
        busy = true; updateRun(); runStatus.textContent = "Loading the slot's model catalog and drive info…";
        void fetchUpscaleDriveInfo(url, token, fetcher).then((info) => fetchUpscaleModels(url, token, fetcher).then((catalog) => ({ info, catalog }))).then(({ info, catalog }) => {
            fillModelList(catalog.models.map((model) => model.value));
            const lines = [
                "Drive info: drive-thru " + (info.driveThru ? "on" : "off") + " · FFmpeg " + (info.ffmpegAvailable ? "available" : "NOT found on the slot host") + " · learned backend " + (info.learnedBackendConfigured ? "configured" : "not configured (lanczos only)") + " · models bundled: " + info.modelsBundled + (info.maxUploadBytes > 0 ? " · upload limit ≈" + Math.round(info.maxUploadBytes / 1048576) + " MB" : ""),
                "Models (" + catalog.models.length + "):",
            ];
            for (const model of catalog.models) lines.push("- " + model.value + " — " + model.label + (model.content ? " (" + model.content + ")" : "") + (model.downloadUrl ? " · " + model.downloadUrl : ""));
            const recommendations = Object.entries(catalog.recommendations).filter(([, models]) => models.length);
            if (recommendations.length) lines.push("Recommended: " + recommendations.map(([content, models]) => content + " → " + models.join(", ")).join("; "));
            buildResult.textContent = lines.join("\n");
            runStatus.textContent = "Model catalog loaded into the Learned model field's suggestions. Nothing was uploaded.";
        }).catch((error) => { runStatus.textContent = error instanceof Error ? error.message : "Loading models/drive info failed."; })
            .then(() => { busy = false; updateRun(); });
    });
    buildButton.addEventListener("click", () => {
        if (busy) return;
        if (!healthKey || healthKey !== currentHealthKey()) { runStatus.textContent = "Test the Upscale connection successfully first."; updateRun(); return; }
        let url = "";
        try { url = normalizeUpscaleUrl(urlInput.value); if (!url) throw new Error("Save an Upscale URL in Settings first."); }
        catch (error) { runStatus.textContent = error instanceof Error ? error.message : "Upscale URL is invalid."; return; }
        const intOrUndefined = (id: string) => {
            const raw = ($(id) as HTMLInputElement).value.trim();
            return raw === "" ? undefined : Number(raw);
        };
        const options: UpscaleOptions = {
            contentType: ($("upscaleContentType") as HTMLSelectElement).value,
            scale: Number(($("upscaleScale") as HTMLSelectElement).value),
            format: ($("upscaleFormat") as HTMLSelectElement).value,
            upscaleModel: ($("upscaleModel") as HTMLInputElement).value.trim() || undefined,
            stripHeight: intOrUndefined("upscaleStripHeight"),
            overlap: intOrUndefined("upscaleOverlap"),
        };
        busy = true; updateRun(); runStatus.textContent = "Asking the slot for a dry-run command build (nothing executes)…";
        void buildUpscalePlan(url, {
            input: ($("upscaleBuildInput") as HTMLInputElement).value,
            output: ($("upscaleBuildOutput") as HTMLInputElement).value,
            inputHeight: intOrUndefined("upscaleInputHeight"),
            options,
        }, tokenInput.value.trim(), window.fetch.bind(window)).then((result) => {
            const lines: string[] = [];
            if (result.executed) lines.push("WARNING: the slot reports executed:true — unexpected for a dry-run build; do not treat this as a preview.");
            lines.push("Dry-run command lines (executed: " + result.executed + "):");
            for (const line of result.commandLines) lines.push(line);
            for (const warning of result.warnings) lines.push("warning: " + warning);
            for (const finding of result.findings) lines.push("[" + finding.level + "] " + finding.message);
            buildResult.textContent = lines.join("\n");
            runStatus.textContent = "Dry run built. Copy the command to the operator host to run it; nh-dw executed and uploaded nothing.";
        }).catch((error) => { runStatus.textContent = error instanceof Error ? error.message : "Dry-run build failed."; })
            .then(() => { busy = false; updateRun(); });
    });
    updateRun();
}

// Trade-window pane (§4b/§4c) shared by the Mihon review queue and the
// media folder review, mirroring the slot's own `web/review.html`: pending
// entries on the left (checkbox multi-select with shift-range, a filter box,
// candidate helpers), destinations in the middle, staged groups on the
// right. Clicking a staged entry sends it back; nothing is committed until
// the caller submits the grouped answers. Staging itself is persisted by
// the caller's onChange (slot stage routes + browser storage, §4d).
interface TradeItemView {
    id: string;
    label: string;
    bucket: string;
    question: string;
    evidence: string;
    confidence: number | null;
    candidates: Array<{ bucket: string; p: number; why?: string }>;
    defaultBucket: string;
    defaultP: number | null;
    defaultKeep: boolean;
    model: string;
    passes: number;
}

interface TradePaneConfig {
    items: () => TradeItemView[];
    queueBuckets: () => string[];
    staged: () => SorterStagedEntry[];
    applyStaged: (entries: SorterStagedEntry[]) => void;
    filterInput: HTMLInputElement;
    pendingHost: HTMLElement;
    stagedHost: HTMLElement;
    destsHost: HTMLElement;
    helpersHost: HTMLElement;
    pendingTitle: HTMLElement;
    stagedTitle: HTMLElement;
    onChange: () => void;
}

function createTradePane(cfg: TradePaneConfig) {
    const selected = new Set<string>();
    let anchorLast = "";
    const stagedIds = () => new Set(cfg.staged().map((entry) => entry.id));
    const pendingViews = () => cfg.items().filter((item) => !stagedIds().has(item.id));
    const displayBucket = (kind: string, target: string | null): string => {
        if (kind === "bucket") return target || "";
        if (kind === "keep") return "Keep in current bucket";
        if (kind === "next") return "Next bucket (runner-up)";
        return "Reject";
    };
    const stage = (kind: string, target: string | null, onlyIds?: string[]): number => {
        const pending = pendingViews();
        const wanted = onlyIds
            ? pending.filter((item) => onlyIds.includes(item.id))
            : (selected.size ? pending.filter((item) => selected.has(item.id)) : pending);
        if (!wanted.length) return 0;
        const bucket = displayBucket(kind, target);
        const entries = wanted.map((item) => ({
            id: item.id,
            label: item.label,
            kind: kind as SorterStagedEntry["kind"],
            bucket,
            target: kind === "bucket" ? target : null,
            before: item.bucket,
        }));
        cfg.applyStaged([...cfg.staged(), ...entries]);
        selected.clear();
        cfg.onChange();
        render();
        return entries.length;
    };
    const unstage = (id: string): void => {
        const next = cfg.staged().filter((entry) => entry.id !== id);
        if (next.length === cfg.staged().length) return;
        cfg.applyStaged(next);
        selected.delete(id);
        cfg.onChange();
        render();
    };
    const selectRange = (toId: string): void => {
        const order = cfg.items().map((item) => item.id);
        const anchorId = anchorLast && selected.has(anchorLast) ? anchorLast : (Array.from(selected).pop() || "");
        const from = order.indexOf(anchorId);
        const to = order.indexOf(toId);
        if (from < 0 || to < 0) return;
        for (let i = Math.min(from, to); i <= Math.max(from, to); i += 1) selected.add(order[i]);
    };
    const renderHelpers = (): void => {
        cfg.helpersHost.textContent = "";
        const pending = pendingViews();
        if (!pending.length) return;
        const addButton = (text: string, title: string, action: () => void): void => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "secondary";
            button.textContent = text;
            button.title = title;
            button.addEventListener("click", action);
            cfg.helpersHost.appendChild(button);
        };
        addButton("Select all pending", "Tick every unstaged entry", () => {
            for (const item of pending) selected.add(item.id);
            render();
        });
        addButton("Select none", "Clear the ticked entries", () => {
            selected.clear();
            render();
        });
        const candidateCounts = new Map<string, number>();
        const bucketCounts = new Map<string, number>();
        for (const item of pending) {
            if (item.bucket) bucketCounts.set(item.bucket, (bucketCounts.get(item.bucket) || 0) + 1);
            for (const candidate of item.candidates) {
                if (candidate.bucket) candidateCounts.set(candidate.bucket, (candidateCounts.get(candidate.bucket) || 0) + 1);
            }
        }
        const topEntries = (counts: Map<string, number>) => Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8);
        for (const [bucket, count] of topEntries(candidateCounts)) {
            addButton("All → " + bucket + " (" + count + ")", "Select every pending entry with candidate " + bucket, () => {
                selected.clear();
                for (const item of pendingViews()) {
                    if (item.candidates.some((c) => c.bucket === bucket)) selected.add(item.id);
                }
                render();
            });
        }
        for (const [bucket, count] of topEntries(bucketCounts)) {
            addButton("All in " + bucket + " (" + count + ")", "Select every pending entry currently in " + bucket, () => {
                selected.clear();
                for (const item of pendingViews()) {
                    if (item.bucket === bucket) selected.add(item.id);
                }
                render();
            });
        }
    };
    const renderPending = (): void => {
        cfg.pendingHost.textContent = "";
        const needle = cfg.filterInput.value.trim().toLowerCase();
        const stagedNow = stagedIds();
        const visible = cfg.items().filter((item) => !stagedNow.has(item.id)
            && (!needle || (item.label + " " + item.question).toLowerCase().includes(needle)));
        cfg.pendingTitle.textContent = "Pending (" + visible.length + "/" + cfg.items().length + ")";
        if (!visible.length) {
            const empty = document.createElement("p");
            empty.className = "hint";
            empty.textContent = cfg.items().length ? "Nothing left matches." : "Nothing pending.";
            cfg.pendingHost.appendChild(empty);
            return;
        }
        const addChip = (parent: HTMLElement, text: string, title: string, id: string, bucket: string): void => {
            const chip = document.createElement("button");
            chip.type = "button";
            chip.className = "chip";
            chip.textContent = text;
            chip.title = title;
            chip.dataset.tradeId = id;
            chip.dataset.tradeBucket = bucket;
            parent.appendChild(chip);
        };
        for (const item of visible) {
            const row = document.createElement("div");
            row.className = "tradeRow" + (selected.has(item.id) ? " sel" : "");
            row.dataset.tradeId = item.id;
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.checked = selected.has(item.id);
            checkbox.dataset.tradeCheck = item.id;
            checkbox.setAttribute("aria-label", "Select " + item.label);
            row.appendChild(checkbox);
            const name = document.createElement("span");
            name.className = "tradeName";
            name.textContent = item.label;
            name.title = item.evidence || item.question;
            row.appendChild(name);
            const meta = document.createElement("span");
            meta.className = "tradeMeta";
            meta.textContent = item.bucket + (item.confidence != null ? " · " + Math.round(item.confidence * 100) + "%" : "")
                + (item.model ? " · " + item.model.split(".")[0].slice(0, 16) + (item.passes ? " ·" + item.passes + "x" : "") : "");
            row.appendChild(meta);
            if (item.evidence) {
                const evidence = document.createElement("span");
                evidence.className = "tradeMeta";
                evidence.textContent = item.evidence;
                row.appendChild(evidence);
            }
            if (item.defaultBucket) {
                const share = item.defaultP != null ? " " + item.defaultP.toFixed(2) : "";
                const text = item.defaultBucket === item.bucket
                    ? "keep" + share
                    : "default: " + item.defaultBucket + share;
                addChip(row, text, "Most likely bucket — click to stage this entry", item.id, item.defaultBucket);
            }
            for (const candidate of item.candidates.slice(0, 3)) {
                if (candidate.bucket === item.defaultBucket) continue;
                addChip(row, candidate.bucket + " " + Math.round(candidate.p * 100) + "%", candidate.why || "Stage in " + candidate.bucket, item.id, candidate.bucket);
            }
            cfg.pendingHost.appendChild(row);
        }
    };
    const renderDests = (): void => {
        cfg.destsHost.textContent = "";
        const names = new Set<string>(cfg.queueBuckets());
        for (const item of cfg.items()) {
            if (item.bucket) names.add(item.bucket);
            for (const candidate of item.candidates) if (candidate.bucket) names.add(candidate.bucket);
        }
        for (const entry of cfg.staged()) if (entry.target) names.add(entry.target);
        const addDest = (text: string, kind: string, bucket: string): void => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "secondary";
            button.textContent = text;
            button.dataset.tradeDest = kind;
            if (bucket) button.dataset.tradeDestBucket = bucket;
            cfg.destsHost.appendChild(button);
        };
        for (const name of Array.from(names).filter(Boolean).sort((a, b) => a.localeCompare(b))) {
            addDest(name, "bucket", name);
        }
        addDest("Keep in current bucket", "keep", "");
        addDest("Next bucket (runner-up)", "next", "");
        addDest("Reject", "reject", "");
    };
    const renderStaged = (): void => {
        cfg.stagedHost.textContent = "";
        cfg.stagedTitle.textContent = "Staged (" + cfg.staged().length + ")";
        if (!cfg.staged().length) {
            const empty = document.createElement("p");
            empty.className = "hint";
            empty.textContent = "Nothing staged yet.";
            cfg.stagedHost.appendChild(empty);
            return;
        }
        const groups = new Map<string, SorterStagedEntry[]>();
        for (const entry of cfg.staged()) {
            const group = groups.get(entry.bucket) || [];
            group.push(entry);
            groups.set(entry.bucket, group);
        }
        for (const bucket of Array.from(groups.keys()).sort((a, b) => a.localeCompare(b))) {
            const heading = document.createElement("p");
            heading.className = "chipGroupTitle";
            heading.textContent = bucket + " (" + (groups.get(bucket) || []).length + ")";
            cfg.stagedHost.appendChild(heading);
            const wrap = document.createElement("div");
            for (const entry of groups.get(bucket) || []) {
                const chip = document.createElement("button");
                chip.type = "button";
                chip.className = "chip";
                chip.textContent = entry.label.slice(0, 40);
                chip.title = entry.id + " — click to take it back";
                chip.dataset.tradeUnstage = entry.id;
                wrap.appendChild(chip);
            }
            cfg.stagedHost.appendChild(wrap);
        }
    };
    function render(): void {
        renderHelpers();
        renderPending();
        renderDests();
        renderStaged();
    }
    cfg.pendingHost.addEventListener("click", (event) => {
        const target = event.target as HTMLElement;
        const chip = target.closest("[data-trade-bucket]") as HTMLElement | null;
        if (chip) {
            const id = chip.dataset.tradeId || "";
            const bucket = chip.dataset.tradeBucket || "";
            if (id && bucket) stage("bucket", bucket, [id]);
            return;
        }
        if ((target as HTMLInputElement).type === "checkbox") return;
        const row = target.closest("[data-trade-id]") as HTMLElement | null;
        if (!row) return;
        const id = row.dataset.tradeId || "";
        if (!id) return;
        if (event.shiftKey && selected.size) selectRange(id);
        else if (selected.has(id)) selected.delete(id);
        else { selected.add(id); anchorLast = id; }
        render();
    });
    cfg.pendingHost.addEventListener("change", (event) => {
        const input = event.target as HTMLInputElement;
        const id = input.dataset.tradeCheck || "";
        if (!id) return;
        if (input.checked) { selected.add(id); anchorLast = id; }
        else selected.delete(id);
        render();
    });
    cfg.destsHost.addEventListener("click", (event) => {
        const button = (event.target as HTMLElement).closest("[data-trade-dest]") as HTMLElement | null;
        if (!button) return;
        const kind = button.dataset.tradeDest || "";
        const bucket = button.dataset.tradeDestBucket || "";
        if (kind === "keep" || kind === "next" || kind === "reject") stage(kind, null);
        else if (kind === "bucket" && bucket) stage("bucket", bucket);
    });
    cfg.stagedHost.addEventListener("click", (event) => {
        const chip = (event.target as HTMLElement).closest("[data-trade-unstage]") as HTMLElement | null;
        if (chip && chip.dataset.tradeUnstage) unstage(chip.dataset.tradeUnstage);
    });
    cfg.filterInput.addEventListener("input", () => render());
    return {
        render,
        clearSelection: (): void => { selected.clear(); anchorLast = ""; },
        selectedIds: (): string[] => Array.from(selected),
        pendingIds: (): string[] => pendingViews().map((item) => item.id),
        stageDefaults: (): number => {
            const waiting = pendingViews();
            if (!waiting.length) return 0;
            const entries = waiting.map((item) => {
                const target = item.defaultBucket || item.bucket;
                return {
                    id: item.id,
                    label: item.label,
                    kind: "bucket" as SorterStagedEntry["kind"],
                    bucket: target,
                    target,
                    before: item.bucket,
                };
            });
            cfg.applyStaged([...cfg.staged(), ...entries]);
            selected.clear();
            cfg.onChange();
            render();
            return entries.length;
        },
        clearStaged: (): void => {
            if (!cfg.staged().length) return;
            cfg.applyStaged([]);
            selected.clear();
            cfg.onChange();
            render();
        },
    };
}

function mihonTradeView(item: SorterQuestion): TradeItemView {
    return {
        id: item.key,
        label: item.title,
        bucket: item.bucket,
        question: item.question,
        evidence: "",
        confidence: item.confidence,
        candidates: item.candidates,
        defaultBucket: "",
        defaultP: null,
        defaultKeep: false,
        model: "",
        passes: 0,
    };
}

function mediaTradeView(item: SorterMediaItem): TradeItemView {
    return {
        id: item.path || item.name,
        label: item.name || item.path,
        bucket: item.bucket,
        question: item.question,
        evidence: item.evidence,
        confidence: item.confidence,
        candidates: item.candidates,
        defaultBucket: item.default ? item.default.bucket : "",
        defaultP: item.default ? item.default.p : null,
        defaultKeep: item.default ? item.default.keep : false,
        model: item.model,
        passes: item.passes,
    };
}

function wireSorter(): void {
    const urlInput = $("sorterUrl") as HTMLInputElement;
    const tokenInput = $("sorterToken") as HTMLInputElement;
    const settingsStatus = $("sorterSettingsStatus");
    const runStatus = $("sorterRunStatus");
    const reviewStatus = $("sorterReviewStatus");
    const mediaStatus = $("sorterMediaStatus");
    const resultPre = $("sorterResult");
    const backupInput = $("sorterBackupFile") as HTMLInputElement;
    const classifyInput = $("sorterClassifyFile") as HTMLInputElement;
    const runButton = $("sorterRun") as HTMLButtonElement;
    const classifyButton = $("sorterClassifyRun") as HTMLButtonElement;
    const reviewLoadButton = $("sorterReviewLoad") as HTMLButtonElement;
    const reviewCommitButton = $("sorterReviewCommit") as HTMLButtonElement;
    const reviewDefaultsButton = $("sorterReviewDefaults") as HTMLButtonElement;
    const reviewClearButton = $("sorterReviewClear") as HTMLButtonElement;
    const startOpenButton = $("sorterStartOpen") as HTMLButtonElement;
    const doctorRunButton = $("sorterDoctorRun") as HTMLButtonElement;
    const rulesButton = $("sorterRulesRun") as HTMLButtonElement;
    const mediaOutInput = $("sorterMediaOut") as HTMLInputElement;
    const mediaRulesInput = $("sorterMediaRules") as HTMLInputElement;
    const mediaOnReject = $("sorterMediaOnReject") as HTMLSelectElement;
    const mediaDryRun = $("sorterMediaDryRun") as HTMLInputElement;
    const mediaLoadButton = $("sorterMediaLoad") as HTMLButtonElement;
    const mediaDefaultsButton = $("sorterMediaDefaults") as HTMLButtonElement;
    const mediaRecheckButton = $("sorterMediaRecheck") as HTMLButtonElement;
    const mediaClearButton = $("sorterMediaClear") as HTMLButtonElement;
    const mediaCommitButton = $("sorterMediaCommit") as HTMLButtonElement;
    const downloadBlob = (blob: Blob, filename: string) => {
        const objectUrl = URL.createObjectURL(blob); const anchor = document.createElement("a");
        anchor.href = objectUrl; anchor.download = filename;
        document.body.appendChild(anchor); anchor.click(); anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    };
    let savedUrl = "";
    let busy = false;
    let healthKey = "";
    let health: SorterHealth | null = null;
    let sortedBlob: Blob | null = null;
    let sortedJob = "";
    let reviewQueue: SorterReviewQueue | null = null;
    let mediaQueue: SorterMediaQueue | null = null;
    let mihonStaged: SorterStagedEntry[] = [];
    let mediaStaged: SorterStagedEntry[] = [];
    const currentHealthKey = () => { try { return normalizeSorterUrl(urlInput.value) + "\n" + tokenInput.value.trim(); } catch (_) { return ""; } };
    const gated = () => !!healthKey && healthKey === currentHealthKey();
    const setSettings = (message: string, bad = false) => { settingsStatus.textContent = message; settingsStatus.className = bad ? "hint bad" : "hint"; };
    const setMediaStatus = (message: string, bad = false) => { mediaStatus.textContent = message; mediaStatus.className = bad ? "hint bad" : "hint"; };
    const readLocalStaged = (key: string): SorterStagedEntry[] => {
        try {
            const raw = window.localStorage.getItem(key);
            return raw ? normalizeStagedEntries(JSON.parse(raw)) : [];
        } catch (_) { return []; }
    };
    const writeLocalStaged = (key: string, entries: SorterStagedEntry[]): void => {
        try { window.localStorage.setItem(key, JSON.stringify(entries)); } catch (_) { /* storage unavailable */ }
    };
    const clearLocalStaged = (key: string): void => {
        try { window.localStorage.removeItem(key); } catch (_) { /* storage unavailable */ }
    };
    const mihonKey = () => "nhdw-sorter-mihon:" + (sortedJob || "upload");
    const mediaKey = () => "nhdw-sorter-media:" + mediaOutInput.value.trim();
    const saveMihonStaged = (): void => {
        writeLocalStaged(mihonKey(), mihonStaged);
        if (sortedJob && gated()) {
            try {
                void stageSorterReview(requireUrl(), sortedJob, mihonStaged, tokenInput.value.trim(), window.fetch.bind(window)).catch(() => { /* journal keeps the local copy authoritative on next load */ });
            } catch (_) { /* URL changed mid-flight; local copy still saved */ }
        }
        updateRun();
    };
    const saveMediaStaged = (): void => {
        const out = mediaOutInput.value.trim();
        writeLocalStaged(mediaKey(), mediaStaged);
        if (out && gated()) {
            try {
                void stageMediaReview(requireUrl(), out, mediaStaged, tokenInput.value.trim(), window.fetch.bind(window)).catch(() => { /* local copy still saved */ });
            } catch (_) { /* URL changed mid-flight */ }
        }
        updateRun();
    };
    const mihonPane = createTradePane({
        items: () => (reviewQueue ? reviewQueue.items.map(mihonTradeView) : []),
        queueBuckets: () => (reviewQueue ? reviewQueue.buckets : []),
        staged: () => mihonStaged,
        applyStaged: (entries) => { mihonStaged = entries; },
        filterInput: $("sorterReviewFilter") as HTMLInputElement,
        pendingHost: $("sorterReviewPending"),
        stagedHost: $("sorterReviewStaged"),
        destsHost: $("sorterReviewDests"),
        helpersHost: $("sorterReviewHelpers"),
        pendingTitle: $("sorterReviewPendingTitle"),
        stagedTitle: $("sorterReviewStagedTitle"),
        onChange: saveMihonStaged,
    });
    const mediaPane = createTradePane({
        items: () => (mediaQueue ? mediaQueue.items.map(mediaTradeView) : []),
        queueBuckets: () => (mediaQueue ? mediaQueue.buckets : []),
        staged: () => mediaStaged,
        applyStaged: (entries) => { mediaStaged = entries; },
        filterInput: $("sorterMediaFilter") as HTMLInputElement,
        pendingHost: $("sorterMediaPending"),
        stagedHost: $("sorterMediaStaged"),
        destsHost: $("sorterMediaDests"),
        helpersHost: $("sorterMediaHelpers"),
        pendingTitle: $("sorterMediaPendingTitle"),
        stagedTitle: $("sorterMediaStagedTitle"),
        onChange: saveMediaStaged,
    });
    const restoreMihonStaged = (queue: SorterReviewQueue): void => {
        const validIds = new Set(queue.items.map((item) => item.key));
        if (queue.staged !== null) {
            // The server knows: an empty list after a commit must not resurrect.
            mihonStaged = queue.staged.filter((entry) => validIds.has(entry.id));
        } else {
            mihonStaged = readLocalStaged(mihonKey()).filter((entry) => validIds.has(entry.id));
        }
        mihonPane.clearSelection();
    };
    const restoreMediaStaged = (queue: SorterMediaQueue): void => {
        const validIds = new Set(queue.items.map((item) => item.path || item.name));
        if (queue.staged !== null) {
            mediaStaged = queue.staged.filter((entry) => validIds.has(entry.id));
        } else {
            mediaStaged = readLocalStaged(mediaKey()).filter((entry) => validIds.has(entry.id));
        }
        mediaPane.clearSelection();
    };
    const updateRun = () => {
        const isGated = gated();
        runButton.disabled = busy || !isGated || !backupInput.files?.length;
        classifyButton.disabled = busy || !isGated || !health?.classifyImage || !classifyInput.files?.length;
        reviewLoadButton.disabled = busy || !isGated || !(sortedBlob || backupInput.files?.length);
        reviewCommitButton.disabled = busy || !isGated || !mihonStaged.length;
        reviewDefaultsButton.disabled = busy || !isGated || !reviewQueue?.items.length;
        reviewClearButton.disabled = busy || !isGated || !mihonStaged.length;
        doctorRunButton.disabled = busy || !isGated;
        rulesButton.disabled = busy || !isGated;
        mediaLoadButton.disabled = busy || !isGated || !health?.mediaReview || !mediaOutInput.value.trim();
        mediaDefaultsButton.disabled = busy || !isGated || !mediaQueue?.items.length;
        mediaRecheckButton.disabled = busy || !isGated || !mediaQueue?.items.length;
        mediaClearButton.disabled = busy || !isGated || !mediaStaged.length;
        mediaCommitButton.disabled = busy || !isGated || !mediaStaged.length;
    };
    const requireUrl = (): string => {
        const url = normalizeSorterUrl(urlInput.value);
        if (!url) throw new Error("Save a Sorter URL in Settings first.");
        return url;
    };
    const applyTaxonomyChip = (chip: TaxonomyChip): void => {
        const wanted = new Set([chip.bucket, ...chip.tags].map((value) => value.toLowerCase()));
        let applied = 0;
        for (const source of sources) {
            for (const [tagId, tag] of source.tags) {
                if (wanted.has(tag.n.toLowerCase())) {
                    source.activeChips.add(tagId);
                    applied += 1;
                }
            }
        }
        shownCount = WINDOW_STEP;
        renderChips();
        renderResults();
        const note = $("taxonomyStatus");
        if (note) {
            note.textContent = applied
                ? "Applied " + applied + " matching tag filter(s) from '" + chip.bucket + "'."
                : "No tags in the loaded index match '" + chip.bucket + "' yet — taxonomy tags describe sorted pictures first.";
        }
    };
    const renderTaxonomyBar = (chips: TaxonomyChip[]): void => {
        const bar = $("taxonomyBar");
        bar.textContent = "";
        if (!chips.length) {
            bar.hidden = true;
            return;
        }
        bar.hidden = false;
        const intro = document.createElement("span");
        intro.textContent = "Sorter taxonomy: ";
        bar.appendChild(intro);
        for (const chip of chips) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "chip";
            button.textContent = chip.bucket;
            button.title = (chip.description ? chip.description + " — " : "") + "tags: " + chip.tags.join(", ") + " (click to apply matching Browse tag filters)";
            button.addEventListener("click", () => applyTaxonomyChip(chip));
            bar.appendChild(button);
            bar.appendChild(document.createTextNode(" "));
        }
        const note = document.createElement("span");
        note.id = "taxonomyStatus";
        note.textContent = "Chips describe sorted pictures; clicking applies any matching tags to Browse filters.";
        bar.appendChild(note);
    };
    try {
        chrome.storage.local.get({ [SORTER_URL_STORAGE]: "", [SORTER_TOKEN_STORAGE]: "", [SORTER_TOKEN_URL_STORAGE]: "" }, (data: any) => {
            try {
                savedUrl = normalizeSorterUrl(data?.[SORTER_URL_STORAGE]);
                const binding = normalizeSorterUrl(data?.[SORTER_TOKEN_URL_STORAGE]);
                urlInput.value = savedUrl;
                tokenInput.value = data?.[SORTER_TOKEN_STORAGE] && binding === savedUrl ? String(data[SORTER_TOKEN_STORAGE]) : "";
                setSettings(savedUrl ? "Sorter URL and settings loaded locally." : "No Sorter URL saved.");
            } catch (error) { setSettings(error instanceof Error ? error.message : "Saved Sorter settings are invalid.", true); }
        });
    } catch (_) { /* session entry remains available */ }
    urlInput.addEventListener("input", () => {
        healthKey = ""; health = null;
        try { if (normalizeSorterUrl(urlInput.value) !== savedUrl) tokenInput.value = ""; } catch (_) { tokenInput.value = ""; }
        setSettings(urlInput.value.trim() === savedUrl ? "Saved Sorter settings. Test the connection before running." : "Unsaved Sorter settings."); updateRun();
    });
    tokenInput.addEventListener("input", () => { healthKey = ""; health = null; updateRun(); setSettings("Token changed. Test the connection before running."); });
    $("sorterSave").addEventListener("click", () => {
        try {
            const url = normalizeSorterUrl(urlInput.value);
            const token = tokenInput.value.trim();
            if (token.length > 2048 || /[^\x20-\x7e]/.test(token)) throw new Error("Sorter token must be printable ASCII (up to 2048 characters).");
            chrome.storage.local.set({ [SORTER_URL_STORAGE]: url, [SORTER_TOKEN_STORAGE]: token, [SORTER_TOKEN_URL_STORAGE]: token ? url : "" }, () => {
                if (chrome.runtime?.lastError) { setSettings("Could not save Sorter settings.", true); return; }
                savedUrl = url; healthKey = ""; health = null; updateRun(); setSettings(url ? "Sorter URL and token saved locally. Test the connection before running." : "Sorter settings cleared.");
            });
        } catch (error) { setSettings(error instanceof Error ? error.message : "Invalid Sorter settings.", true); }
    });
    $("sorterClear").addEventListener("click", () => {
        urlInput.value = ""; tokenInput.value = "";
        healthKey = ""; health = null; updateRun();
        chrome.storage.local.set({ [SORTER_URL_STORAGE]: "", [SORTER_TOKEN_STORAGE]: "", [SORTER_TOKEN_URL_STORAGE]: "" }, () => { savedUrl = ""; setSettings("Sorter settings cleared."); });
    });
    $("sorterTest").addEventListener("click", () => {
        try {
            const url = normalizeSorterUrl(urlInput.value); const token = tokenInput.value.trim();
            healthKey = ""; health = null; updateRun(); setSettings("Checking Sorter slot…");
            void probeSorter(url, token, window.fetch.bind(window)).then((result) => {
                if (currentHealthKey() !== url + "\n" + token) return;
                healthKey = url + "\n" + token; health = result;
                setSettings("Connected to LibrarySorter v" + result.version + (result.model ? " (" + result.model + (result.vision ? ", vision" : ", no vision") + ")" : "") + ". " + (result.classifyImage ? "Classify available. " : "Rules/offline sorting only — no model endpoint configured on the slot. ") + (result.mediaReview ? "Media review available (slot started with --media-root)." : "Media review off (slot has no --media-root)."));
                updateRun();
            }).catch((error) => {
                if (currentHealthKey() !== url + "\n" + token) return;
                healthKey = ""; health = null; updateRun(); setSettings(error instanceof Error ? error.message : "Sorter connection failed.", true);
            });
        } catch (error) { setSettings(error instanceof Error ? error.message : "Enter a valid Sorter URL.", true); }
    });
    startOpenButton.addEventListener("click", () => {
        let url = "";
        try { url = normalizeSorterUrl(urlInput.value); } catch (error) { setSettings(error instanceof Error ? error.message : "Enter a valid Sorter URL.", true); return; }
        if (!url) return;
        // The slot serves its own navigation (doctor, review pane, docs);
        // the extension only links. No token is put in the URL — same house
        // rule as the Translator panel's Open button.
        const target = url + "/start";
        try {
            if (chrome.tabs && typeof chrome.tabs.create === "function") {
                chrome.tabs.create({ url: target }, () => {
                    try { if (chrome.runtime?.lastError) setSettings("Could not open the sorter start page.", true); } catch (_) { /* optional */ }
                });
            } else {
                window.open(target, "_blank", "noopener,noreferrer");
            }
            setSettings("Opened the sorter start page in a new tab.");
        } catch (_) { setSettings("Could not open the sorter start page.", true); }
    });
    doctorRunButton.addEventListener("click", () => {
        if (busy) return;
        if (!gated()) { runStatus.textContent = "Test the Sorter connection successfully first (the doctor route needs the slot token)."; updateRun(); return; }
        let url = "";
        try { url = requireUrl(); } catch (error) { runStatus.textContent = error instanceof Error ? error.message : "Sorter URL is invalid."; return; }
        busy = true; updateRun(); runStatus.textContent = "Running the slot's doctor checks…";
        void fetchSorterDoctor(url, tokenInput.value.trim(), window.fetch.bind(window)).then((report) => {
            const lines = ["Doctor: " + report.failures + " failing, " + report.warnings + " warning(s)" + (report.checkedAt ? " · checked " + report.checkedAt : "") + " (slot caches this for 30s — no need to re-run in a loop)."];
            for (const check of report.checks) {
                lines.push("[" + check.status + "] " + check.name + (check.detail ? " — " + check.detail : "") + (check.hint ? " (fix: " + check.hint + ")" : ""));
            }
            if (report.next) lines.push("Next: " + report.next);
            resultPre.textContent = lines.join("\n");
            runStatus.textContent = report.failures > 0 ? "Doctor found failing checks — see the hints below. Nothing was changed." : "Doctor finished with no failing checks. Note: 'skip' means not asked, not fine.";
        }).catch((error) => { runStatus.textContent = error instanceof Error ? error.message : "Doctor checks failed."; })
            .then(() => { busy = false; updateRun(); });
    });
    rulesButton.addEventListener("click", () => {
        if (busy) return;
        if (!gated()) { runStatus.textContent = "Test the Sorter connection successfully first."; updateRun(); return; }
        let url = "";
        try { url = requireUrl(); } catch (error) { runStatus.textContent = error instanceof Error ? error.message : "Sorter URL is invalid."; return; }
        const token = tokenInput.value.trim();
        const fetcher = window.fetch.bind(window);
        busy = true; updateRun(); runStatus.textContent = "Loading the slot's rules and model info…";
        void fetchSorterRules(url, token, fetcher).then((rules) => fetchSorterModels(url, token, fetcher).then((models) => ({ rules, models }))).then(({ rules, models }) => {
            const lines = ["Model endpoint: " + (models.endpoint || "(none — offline rules only)") + (models.model ? " · model " + models.model + (models.vision ? " · vision" : " · no vision") : "")];
            const describeSpec = (label: string, spec: typeof rules.mihon): void => {
                lines.push(label + " rules" + (spec.mode ? " (" + spec.mode + ")" : "") + " — default bucket: " + (spec.defaultBucket || "(none)") + ", " + spec.buckets.length + " bucket(s):");
                for (const bucket of spec.buckets) lines.push("- " + bucket.name + (bucket.description ? " — " + bucket.description : ""));
            };
            describeSpec("Mihon", rules.mihon);
            describeSpec("Media", rules.media);
            resultPre.textContent = lines.join("\n");
            const chips = mergeTaxonomyChips(chipsFromRulesSpec(rules.mihon), chipsFromRulesSpec(rules.media));
            renderTaxonomyBar(chips);
            runStatus.textContent = chips.length
                ? "Rules loaded. " + chips.length + " taxonomy chip(s) added to Browse above the results."
                : "Rules loaded. No bucket tags to seed Browse chips.";
        }).catch((error) => { runStatus.textContent = error instanceof Error ? error.message : "Loading rules/models failed."; })
            .then(() => { busy = false; updateRun(); });
    });
    backupInput.addEventListener("change", updateRun);
    classifyInput.addEventListener("change", updateRun);
    mediaOutInput.addEventListener("input", updateRun);
    runButton.addEventListener("click", () => {
        if (busy) return;
        if (!gated()) { runStatus.textContent = "Test the Sorter connection successfully before submitting files."; updateRun(); return; }
        const backup = backupInput.files?.[0];
        if (!backup) return;
        let url = "";
        try { url = requireUrl(); } catch (error) { runStatus.textContent = error instanceof Error ? error.message : "Sorter URL is invalid."; return; }
        const dryRun = ($("sorterDryRun") as HTMLInputElement).checked;
        busy = true; updateRun(); runStatus.textContent = dryRun ? "Asking the Sorter slot for a dry-run plan…" : "Uploading the backup to the Sorter slot…";
        void sortMihonBackup(url, backup, {
            mode: ($("sorterMode") as HTMLSelectElement).value,
            dryRun,
            allEntries: ($("sorterAllEntries") as HTMLInputElement).checked,
        }, tokenInput.value.trim(), window.fetch.bind(window)).then((result) => {
            reviewQueue = null; mihonStaged = []; mihonPane.clearSelection(); mihonPane.render();
            if (result.kind === "plan") {
                sortedBlob = null; sortedJob = "";
                const s = result.summary;
                const lines = [
                    "Entries: " + s.entries + " · Needs review: " + s.review,
                    "Buckets: " + (Object.entries(s.buckets).map(([name, count]) => name + " " + count).join(", ") || "(none)"),
                ];
                for (const q of s.questions.slice(0, 50)) lines.push("- " + q.title + " → " + q.bucket + "? " + q.question);
                if (s.questions.length > 50) lines.push("… +" + (s.questions.length - 50) + " more (run without dry-run to download the sorted backup).");
                resultPre.textContent = lines.join("\n");
                runStatus.textContent = "Dry run finished. Nothing was downloaded; load the review queue from the backup file if needed.";
            } else {
                sortedBlob = result.blob; sortedJob = result.jobHeader || "";
                const stem = backup.name.replace(/\.(tachibk|proto\.gz|proto)$/i, "") || "backup";
                downloadBlob(result.blob, stem + ".sorted.tachibk");
                runStatus.textContent = "Sort finished. Restore the downloaded sorted backup in Mihon (Settings → Backup → Restore)." +
                    (result.reviewHeader ? " " + result.reviewHeader + " entr(y/ies) need review — load the review queue below." : "") +
                    (result.bucketsHeader ? " Buckets: " + result.bucketsHeader + "." : "") +
                    (sortedJob ? " Staging is saved against this sort's job id." : " (This slot sent no job id, so staging survives in this browser only.)");
            }
        }).catch((error) => { runStatus.textContent = error instanceof Error ? error.message : "Sort failed."; })
            .then(() => { busy = false; updateRun(); });
    });
    classifyButton.addEventListener("click", () => {
        if (busy) return;
        if (!gated() || !health?.classifyImage) { runStatus.textContent = "Test the Sorter connection first — classify needs a model endpoint configured on the slot."; updateRun(); return; }
        const image = classifyInput.files?.[0];
        if (!image) return;
        let url = "";
        try { url = requireUrl(); } catch (error) { runStatus.textContent = error instanceof Error ? error.message : "Sorter URL is invalid."; return; }
        busy = true; updateRun(); runStatus.textContent = "Asking the Sorter slot where this picture belongs…";
        void classifyImage(url, image, {}, tokenInput.value.trim(), window.fetch.bind(window)).then((result) => {
            resultPre.textContent = result.bucket + " (" + Math.round(result.confidence * 100) + "%, " + (result.source || "model") + ")" +
                (result.why ? "\n" + result.why : "") + (result.needsReview && result.question ? "\n" + result.question : "");
            runStatus.textContent = "Classification is a suggestion only — nothing was moved.";
        }).catch((error) => { runStatus.textContent = error instanceof Error ? error.message : "Classify failed."; })
            .then(() => { busy = false; updateRun(); });
    });
    reviewLoadButton.addEventListener("click", () => {
        if (busy) return;
        if (!gated()) { reviewStatus.textContent = "Test the Sorter connection successfully first."; updateRun(); return; }
        const source: Blob | File | undefined = sortedBlob || backupInput.files?.[0] || undefined;
        if (!source) return;
        let url = "";
        try { url = requireUrl(); } catch (error) { reviewStatus.textContent = error instanceof Error ? error.message : "Sorter URL is invalid."; return; }
        busy = true; updateRun(); reviewStatus.textContent = "Loading the review queue…";
        void fetchReviewQueue(url, source, sortedJob ? { job: sortedJob } : {}, tokenInput.value.trim(), window.fetch.bind(window)).then((queue) => {
            reviewQueue = queue;
            restoreMihonStaged(queue);
            mihonPane.render();
            reviewStatus.textContent = queue.items.length
                ? queue.pending + " pending entr(y/ies)" + (mihonStaged.length ? " · " + mihonStaged.length + " staged restored" : "") + (queue.resumed ? " (from the slot journal)" : "") + ". Tick entries, click a destination to stage them, then Commit review."
                : "Nothing is waiting for review in this backup.";
        }).catch((error) => { reviewStatus.textContent = error instanceof Error ? error.message : "Loading the review queue failed."; })
            .then(() => { busy = false; updateRun(); });
    });
    reviewDefaultsButton.addEventListener("click", () => {
        if (busy || !reviewQueue) return;
        const stagedNow = mihonPane.stageDefaults();
        reviewStatus.textContent = stagedNow
            ? "Staged " + stagedNow + " entr(y/ies) under their most likely bucket (not committed)."
            : "Nothing pending to file.";
        updateRun();
    });
    reviewClearButton.addEventListener("click", () => {
        if (busy) return;
        mihonPane.clearStaged();
        reviewStatus.textContent = "All staged entries returned to Pending. Nothing was committed.";
        updateRun();
    });
    reviewCommitButton.addEventListener("click", () => {
        if (busy) return;
        if (!gated() || !reviewQueue) { reviewStatus.textContent = "Load the review queue first."; updateRun(); return; }
        const source: Blob | File | undefined = sortedBlob || backupInput.files?.[0] || undefined;
        if (!source || !mihonStaged.length) return;
        let url = "";
        let answers: ReturnType<typeof groupStagedAnswers>;
        try {
            url = requireUrl();
            answers = groupStagedAnswers(mihonStaged, reviewQueue.rejectBucket);
        } catch (error) { reviewStatus.textContent = error instanceof Error ? error.message : "Sorter URL is invalid."; return; }
        busy = true; updateRun(); reviewStatus.textContent = "Committing " + mihonStaged.length + " staged entr(y/ies)…";
        void submitReviewAnswers(url, source, answers, {}, tokenInput.value.trim(), window.fetch.bind(window)).then((result) => {
            downloadBlob(result.blob, "reviewed.tachibk");
            mihonStaged = []; clearLocalStaged(mihonKey());
            reviewQueue = null; mihonPane.clearSelection(); mihonPane.render();
            reviewStatus.textContent = "Review committed. Restore the downloaded reviewed backup in Mihon; the file you uploaded was not modified.";
        }).catch((error) => {
            reviewStatus.textContent = (error instanceof Error ? error.message : "Committing the review failed.") + " The staged list is kept — press Commit again to retry only the remainder.";
        }).then(() => { busy = false; updateRun(); });
    });
    mediaLoadButton.addEventListener("click", () => {
        if (busy) return;
        if (!gated()) { setMediaStatus("Test the Sorter connection successfully first.", true); updateRun(); return; }
        if (!health?.mediaReview) { setMediaStatus("Media review is off on this slot — start it with --media-root (see its start page). Folder sorting itself stays on the operator host by design.", true); updateRun(); return; }
        let url = "";
        try { url = requireUrl(); } catch (error) { setMediaStatus(error instanceof Error ? error.message : "Sorter URL is invalid.", true); return; }
        const out = mediaOutInput.value;
        const rules = mediaRulesInput.value.trim() || undefined;
        busy = true; updateRun(); setMediaStatus("Loading the media review queue…");
        void fetchMediaQueue(url, { out, rules }, tokenInput.value.trim(), window.fetch.bind(window)).then((queue) => {
            mediaQueue = queue;
            restoreMediaStaged(queue);
            mediaPane.render();
            setMediaStatus(queue.pending + " pending picture(s) across " + queue.buckets.length + " bucket(s)"
                + (mediaStaged.length ? " · " + mediaStaged.length + " staged restored" : "")
                + (queue.committed ? " · " + queue.committed + " committed in earlier sessions" : "")
                + (queue.resumed ? " (session replayed from journal)" : "")
                + ". Tick pictures, click a destination to stage, then Commit.");
        }).catch((error) => { setMediaStatus(error instanceof Error ? error.message : "Loading the media queue failed.", true); })
            .then(() => { busy = false; updateRun(); });
    });
    mediaDefaultsButton.addEventListener("click", () => {
        if (busy || !mediaQueue) return;
        const stagedNow = mediaPane.stageDefaults();
        setMediaStatus(stagedNow
            ? "Staged " + stagedNow + " picture(s) under their most likely bucket (not committed)."
            : "Nothing pending to file.");
        updateRun();
    });
    mediaClearButton.addEventListener("click", () => {
        if (busy) return;
        mediaPane.clearStaged();
        setMediaStatus("All staged pictures returned to Pending. Nothing was moved.");
        updateRun();
    });
    mediaRecheckButton.addEventListener("click", () => {
        if (busy) return;
        if (!gated() || !mediaQueue) { setMediaStatus("Load the media queue first."); updateRun(); return; }
        let url = "";
        try { url = requireUrl(); } catch (error) { setMediaStatus(error instanceof Error ? error.message : "Sorter URL is invalid.", true); return; }
        const out = mediaOutInput.value;
        const picked = mediaPane.selectedIds();
        const paths = picked.length ? picked : mediaPane.pendingIds();
        if (!paths.length) { setMediaStatus("Nothing pending to re-ask about."); return; }
        const rules = mediaRulesInput.value.trim() || undefined;
        busy = true; updateRun(); setMediaStatus("Re-asking the model about " + paths.length + " picture(s)… (nothing moves)");
        void recheckMedia(url, { out, paths, rules }, tokenInput.value.trim(), window.fetch.bind(window)).then((result) => {
            if (mediaQueue) {
                mediaQueue = { ...mediaQueue, items: result.items, pending: result.remaining };
            }
            mediaPane.clearSelection();
            mediaPane.render();
            setMediaStatus("Re-asked " + result.asked + ", updated " + result.updated + ", failed " + result.failed
                + (result.model ? " · " + result.model : "") + " · " + result.remaining + " still pending."
                + (result.failed ? " The failed ones kept their previous reading." : ""), result.failed > 0);
        }).catch((error) => { setMediaStatus(error instanceof Error ? error.message : "Recheck failed.", true); })
            .then(() => { busy = false; updateRun(); });
    });
    mediaCommitButton.addEventListener("click", () => {
        if (busy) return;
        if (!gated() || !mediaQueue) { setMediaStatus("Load the media queue first."); updateRun(); return; }
        if (!mediaStaged.length) return;
        let url = "";
        let answers: ReturnType<typeof groupStagedAnswers>;
        try {
            url = requireUrl();
            answers = groupStagedAnswers(mediaStaged, mediaQueue.rejectBucket);
        } catch (error) { setMediaStatus(error instanceof Error ? error.message : "Sorter URL is invalid.", true); return; }
        const out = mediaOutInput.value;
        const rules = mediaRulesInput.value.trim() || undefined;
        const dryRun = mediaDryRun.checked;
        busy = true; updateRun(); setMediaStatus(dryRun ? "Dry-running " + mediaStaged.length + " staged move(s)…" : "Committing " + mediaStaged.length + " staged move(s) on the operator host…");
        void submitMediaReview(url, {
            out, answers, onReject: mediaOnReject.value, dryRun, rules,
        }, tokenInput.value.trim(), window.fetch.bind(window)).then((stats) => {
            const summary = "asked " + stats.asked + ", moved " + stats.moved + ", kept " + stats.kept + ", rejected " + stats.rejected + ", skipped " + stats.skipped
                + (stats.unasked != null ? ", unasked " + stats.unasked : "") + ", still pending " + stats.remaining;
            resultPre.textContent = "Media review (" + (dryRun ? "dry run" : "commit") + "): " + summary + ".";
            if (dryRun) {
                // A dry run previews only: keep the staged list so the user can adjust and re-run.
                setMediaStatus("Dry run: " + summary + ". Nothing moved; the staged list is kept.");
                return undefined;
            }
            // Staging is replaced from the reloaded queue's server copy below.
            return fetchMediaQueue(url, { out, rules }, tokenInput.value.trim(), window.fetch.bind(window)).then((queue) => {
                mediaQueue = queue;
                restoreMediaStaged(queue);
                mediaPane.render();
                setMediaStatus("Committed (" + summary + "). The queue was reloaded; anything left staged stays staged.");
            });
        }).catch((error) => {
            setMediaStatus((error instanceof Error ? error.message : "Committing the media review failed.") + " The staged list is kept — press Commit again to retry the remainder.", true);
        }).then(() => { busy = false; updateRun(); });
    });
    mihonPane.render();
    mediaPane.render();
    updateRun();
}

function wireSettings(): void {
    wireExtensionOrigin();
    wireRedraw();
    wireUpscale();
    wireSorter();
    wireSliceBuilder();
    wireWebUiSettings("translator");
    wireWebUiSettings("librarian");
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
    wireTranslation();
    wireSettings();
    void refreshDataRootStatus();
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
