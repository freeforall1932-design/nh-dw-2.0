// The panel, slim (INDEXER_PLAN.md §4, phase 5): a "now" surface. What is
// downloading right now (progress visible mid-browse, per-row cancel, failed
// retries), the paste box for a quick catch, and a count of what the queue
// holds. Management — search and filters, drag-reorder, bulk selection,
// backups — moved to the library tab (Queue / Bookmarks / Settings), where
// both surfaces share the SAME row builders (src/library/queueRows.ts) and
// the SAME start pipeline (src/library/queueStart.ts), so they can never
// diverge.
//
// Why it lives here and not in its own page: index.html is already both
// surfaces (see src/preview/preview.ts), so one tab gives the popup and the
// panel the identical feature with no duplicated markup and no panel-only code
// path. The list itself is storage, not a window — closing the popup loses
// nothing.
//
// The panel must stay standalone-useful: someone mid-browse should never need
// to open a tab just to see download progress. Everything else is one click
// away ("Open the full queue" hands over to the library tab).

import {
    BookmarkItem,
    BookmarkState,
    emptyBookmarkState,
    normalizeBookmarkState,
    parseGalleryInput
} from "../utils/bookmarkQueue";
import { readListSettings, ListModeSettings } from "../utils/listSettings";
import { getActiveNhentaiTabId } from "./activeTabGallery";
import { groupIdsBySite, QueueStartDeps, startQueueDownload } from "../library/queueStart";
import { buildCompactRow, compactQueueRows } from "../library/queueRows";

function el<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
    return document.createElement(tag);
}

function send(message: any): Promise<any> {
    return new Promise((resolve) => {
        try {
            chrome.runtime.sendMessage(message, (response: any) => {
                // Reading lastError keeps Chrome quiet when the worker is
                // mid-restart; the UI then shows its "worker unreachable" note.
                try { void chrome.runtime.lastError; } catch (_) { /* no runtime */ }
                resolve(response || null);
            });
        } catch (_) {
            resolve(null);
        }
    });
}

let state: BookmarkState = emptyBookmarkState();
let built = false;
let noticeTimer: any = null;

// ---- notices -------------------------------------------------------------

function showNotice(text: string, isError: boolean = false): void {
    const notice = document.getElementById("nhdwBmNotice");
    if (notice === null) {
        return;
    }
    notice.textContent = text;
    notice.className = "nhdwBmNotice" + (isError ? " nhdwBmNoticeError" : "");
    notice.hidden = text === "";
    if (noticeTimer !== null) {
        clearTimeout(noticeTimer);
    }
    if (text !== "") {
        noticeTimer = setTimeout(() => {
            notice.textContent = "";
            notice.hidden = true;
        }, 6000);
    }
}

// ---- the shared start pipeline (same module the library tab calls) -------

const queueDeps: QueueStartDeps = {
    send: send,
    notice: showNotice,
    resolveTabId: getActiveNhentaiTabId,
    readListSettings: (): Promise<ListModeSettings> => readListSettings()
};

async function downloadOne(item: BookmarkItem): Promise<void> {
    const titles: Record<string, string> = {};
    titles[item.id] = item.title !== "" ? item.title : item.id;
    // A single row is always a single-site job; its site is the row's own.
    await startQueueDownload(queueDeps, [{ site: item.site, titles: titles }], true);
}

// ---- paste ---------------------------------------------------------------

async function addPasted(downloadNow: boolean): Promise<void> {
    const box = document.getElementById("nhdwBmPaste") as HTMLTextAreaElement | null;
    if (box === null) {
        return;
    }
    const parsed = parseGalleryInput(box.value);
    if (parsed.ids.length === 0) {
        showNotice(parsed.rejected.length > 0
            ? "No gallery ids found in: " + parsed.rejected.slice(0, 5).join(", ")
            : "Paste gallery ids or links first.", true);
        return;
    }
    const rejectedNote = parsed.rejected.length > 0 ? " (ignored " + parsed.rejected.length + " unreadable)" : "";
    const truncatedNote = parsed.truncated ? " (list capped)" : "";

    if (downloadNow) {
        // Download straight away without bookmarking: the paste box doubles as
        // a "just get these" entry point. Grouping is the shared per-site rule.
        const groups = groupIdsBySite(parsed.ids);
        box.value = "";
        await startQueueDownload(queueDeps, groups, false);
        return;
    }

    const items = parsed.ids.map((id) => ({ id: id, source: "paste" as const, sourceUrl: "" }));
    const response = await send({ action: "bookmarkAdd", items: items });
    if (response === null) {
        showNotice("The extension worker did not answer.", true);
        return;
    }
    const added = Array.isArray(response.added) ? response.added.length : parsed.ids.length;
    box.value = "";
    const bookmarkedNote = "Bookmarked " + added + (added === 1 ? " title" : " titles") + rejectedNote + truncatedNote + ".";
    showNotice(bookmarkedNote + " Resolving titles\u2026");
    // A pasted id has no title and no thumbnail: ask the worker to resolve it
    // through the open nhentai tab. Rows stay usable (and downloadable) even
    // when this fails.
    const enriched = await send({ action: "bookmarkEnrich", ids: parsed.ids });
    if (enriched && enriched.state) {
        state = normalizeBookmarkState(enriched.state);
        renderList();
    }
    // Say what actually happened. "Resolving..." that never resolves is worse
    // than naming the reason, and the reason is actionable.
    if (!enriched || enriched.result !== "success") {
        showNotice(bookmarkedNote + " Titles could not be resolved - the rows are still downloadable by id.", true);
    } else if (enriched.skipped) {
        showNotice(bookmarkedNote + (enriched.resolved > 0 ? " Resolved " + enriched.resolved + (enriched.resolved === 1 ? " title." : " titles.") : "")
            + " Open an nhentai.net tab to fill in the nhentai titles and covers.", true);
    } else if (enriched.resolved === 0) {
        showNotice(bookmarkedNote + " No metadata came back - nhentai may be challenging this session. The rows are still downloadable by id.", true);
    } else {
        const missing = parsed.ids.length - enriched.resolved;
        showNotice(bookmarkedNote + " Resolved " + enriched.resolved + (enriched.resolved === 1 ? " title." : " titles.")
            + (missing > 0 ? " " + missing + " still unresolved." : ""));
    }
}

// ---- compact list rendering ----------------------------------------------

function renderList(): void {
    const list = document.getElementById("nhdwBmList");
    const counts = document.getElementById("nhdwBmCounts");
    const dockButton = document.getElementById("nhdwBmToggle");
    if (list === null || counts === null || dockButton === null) {
        return;
    }

    const total = state.items.length;
    const downloading = state.items.filter((item) => item.status === "downloading").length;
    const failed = state.items.filter((item) => item.status === "failed").length;
    counts.textContent = total + " bookmarked \u00b7 " + downloading + " downloading \u00b7 " + failed + " failed";

    dockButton.textContent = state.collapsed ? "Expand \u25be" : "Minimise \u25b4";
    dockButton.title = state.collapsed
        ? "Show the now list"
        : "Collapse to a single bar - the list itself is saved either way";

    const body = document.getElementById("nhdwBmBody");
    if (body !== null) {
        body.hidden = !!state.collapsed;
    }

    // Show the launcher only when this document is the hovering popup. The
    // nhdwPanel class is applied by preview.ts from the stored uiMode - the same
    // value the worker uses to decide what the toolbar click opens - so it is a
    // setting-driven proxy, not true context detection: Chrome exposes no "am I
    // a side panel" API. Re-evaluated on every render because applyUiModeClass
    // resolves asynchronously and may not have run when the chrome was built.
    const openPanel = document.getElementById("nhdwBmOpenPanel");
    if (openPanel !== null) {
        openPanel.hidden = document.documentElement.classList.contains("nhdwPanel");
    }

    list.textContent = "";
    if (total === 0) {
        const empty = el("div");
        empty.className = "nhdwBmEmpty";
        empty.textContent = "Nothing bookmarked yet. Tap the bookmark icon on a card or the Bookmark button on a gallery page, paste ids below, or turn on auto-capture in Settings.";
        list.appendChild(empty);
        return;
    }
    // §4: the panel shows what needs attention NOW — anything downloading or
    // failed. The full list (search, filters, reorder, bulk ops) lives in the
    // library tab's Queue section; both surfaces render the same rows.
    const rows = compactQueueRows(state);
    if (rows.length === 0) {
        const empty = el("div");
        empty.className = "nhdwBmEmpty";
        empty.textContent = "All quiet \u2014 nothing is downloading or failed right now. The full queue, its filters and reorder handles live in the Library tab.";
        list.appendChild(empty);
        return;
    }
    for (const item of rows) {
        list.appendChild(buildCompactRow(item, { send: send, downloadOne: downloadOne }));
    }
}

// ---- static chrome -------------------------------------------------------

function buildChrome(container: HTMLElement): void {
    container.textContent = "";

    // Dock header: the "small taskbar" the request asked for. Collapsing hides
    // the rows but keeps the counts, and the flag is stored with the list so it
    // comes back the same way after a restart.
    const header = el("div");
    header.className = "nhdwBmHeader";

    const heading = el("div");
    const title = el("strong");
    title.textContent = "Queue";
    heading.appendChild(title);
    const counts = el("span");
    counts.className = "nhdwBmCounts";
    counts.id = "nhdwBmCounts";
    heading.appendChild(counts);
    header.appendChild(heading);

    // The Twitter sibling makes its popup a pure launcher for the side panel,
    // because its popup had nothing else to do. This popup is the primary UI
    // for quick single-title downloads, so it stays functional - but the
    // launcher belongs HERE, not buried in Settings: the panel is the one
    // place where a hovering popup is actively the wrong surface, since it
    // dies on blur and a queue is meant to be watched.
    const openPanel = el("button");
    openPanel.type = "button";
    openPanel.id = "nhdwBmOpenPanel";
    openPanel.className = "nhdwBmToggle";
    openPanel.textContent = "Open docked \u2197";
    openPanel.title = "Open this panel in the resizable side panel, which stays open while you browse";
    openPanel.addEventListener("click", () => {
        const sidePanelApi: any = (chrome as any).sidePanel;
        if (!sidePanelApi || typeof sidePanelApi.open !== "function") {
            showNotice("This browser has no side panel (Chrome 116+). The list is saved either way.", true);
            return;
        }
        try {
            chrome.windows.getCurrent((currentWindow: any) => {
                const options: any = currentWindow && currentWindow.id !== undefined ? { windowId: currentWindow.id } : {};
                const opened = sidePanelApi.open(options);
                if (opened && typeof opened.catch === "function") {
                    opened.catch((error: any) => {
                        showNotice("Chrome refused to open the panel: " + (error && error.message ? error.message : String(error)), true);
                    });
                }
            });
        } catch (error: any) {
            showNotice("Could not open the panel: " + (error && error.message ? error.message : String(error)), true);
        }
    });
    header.appendChild(openPanel);

    const toggle = el("button");
    toggle.type = "button";
    toggle.id = "nhdwBmToggle";
    toggle.className = "nhdwBmToggle";
    toggle.addEventListener("click", () => {
        send({ action: "bookmarkCollapse", collapsed: !state.collapsed }).then((response) => {
            if (response && response.state) {
                state = normalizeBookmarkState(response.state);
            } else {
                state.collapsed = !state.collapsed;
            }
            renderList();
        });
    });
    header.appendChild(toggle);
    container.appendChild(header);

    const notice = el("div");
    notice.id = "nhdwBmNotice";
    notice.className = "nhdwBmNotice";
    notice.hidden = true;
    container.appendChild(notice);

    const body = el("div");
    body.id = "nhdwBmBody";
    container.appendChild(body);

    // Paste box (§4: small here, full/bulk in the library): ids or links, with
    // the two intents over the same text — keep for later, or get it now.
    const pasteBox = el("div");
    pasteBox.className = "nhdwBmPasteBox";

    const pasteLabel = el("label");
    pasteLabel.textContent = "Paste gallery ids or links";
    pasteLabel.htmlFor = "nhdwBmPaste";
    pasteBox.appendChild(pasteLabel);

    const paste = el("textarea");
    paste.id = "nhdwBmPaste";
    paste.rows = 3;
    // Some browsers offer no right-click menu on extension pages, which made
    // pasting a long id list impossible. Same workaround as the API-key field.
    paste.addEventListener("paste", (event: ClipboardEvent) => {
        const data = event.clipboardData ? event.clipboardData.getData("text") : "";
        if (data && data.trim().length > 0) {
            event.preventDefault();
            paste.value = data.trim();
        }
    });
    pasteBox.appendChild(paste);

    const pasteHint = el("small");
    pasteHint.textContent = "Accepts 366224, https://nhentai.net/g/366224/, /v/366224, ranges like 366220-366224, mixed and separated by commas, spaces or new lines.";
    pasteBox.appendChild(pasteHint);

    const pasteActions = el("div");
    pasteActions.className = "nhdwBmActions";

    const addButton = el("button");
    addButton.type = "button";
    addButton.textContent = "Add to queue";
    addButton.title = "Bookmark every id in the box; titles and covers resolve in the background";
    addButton.addEventListener("click", () => { void addPasted(false); });
    pasteActions.appendChild(addButton);

    const nowButton = el("button");
    nowButton.type = "button";
    nowButton.textContent = "Download now";
    nowButton.title = "Download every id in the box immediately, without bookmarking it";
    nowButton.addEventListener("click", () => { void addPasted(true); });
    pasteActions.appendChild(nowButton);

    pasteBox.appendChild(pasteActions);
    body.appendChild(pasteBox);

    // Compact list: only what needs attention now (downloading / failed).
    const list = el("div");
    list.id = "nhdwBmList";
    list.className = "nhdwBmList";
    body.appendChild(list);

    // Hand-over to the library tab (§4): management lives there.
    const footer = el("div");
    footer.className = "nhdwBmFooter";
    const openLibrary = el("button");
    openLibrary.type = "button";
    openLibrary.className = "nhdwBmPrimary";
    openLibrary.textContent = "Open the full queue in Library \u2197";
    openLibrary.title = "Search, filters, drag-reorder, bulk selection and backups live in the Library tab's Queue section";
    openLibrary.addEventListener("click", () => {
        try {
            chrome.tabs.create({ url: chrome.runtime.getURL("library.html#queue") });
        } catch (_) { /* no tabs API (rare hosts): nothing to hand over to */ }
    });
    footer.appendChild(openLibrary);
    const footerHint = el("small");
    footerHint.textContent = "Progress stays visible here while you browse. Search, filters, reordering and backups are in the Library tab.";
    footer.appendChild(footerHint);
    body.appendChild(footer);
}

// ---- entry point ---------------------------------------------------------

export function renderBookmarks(container: HTMLElement): void {
    if (!built) {
        buildChrome(container);
        built = true;
    }
    // Then keep watching: a download that settles while the panel is open
    // repaints its row without a reopen.
    void refreshMarksAndList();
    send({ action: "bookmarkGet" }).then((response) => {
        state = response && response.state ? normalizeBookmarkState(response.state) : emptyBookmarkState();
        renderList();
    });
}

// Live updates: the worker broadcasts after every mutation, including the ones
// it makes on its own when a download settles. Registered once.
let listening = false;
export function watchBookmarkChanges(): void {
    if (listening) {
        return;
    }
    listening = true;
    try {
        chrome.runtime.onMessage.addListener((request: any) => {
            if (!request || request.action !== "bookmarkChanged") {
                return;
            }
            if (request.state) {
                state = normalizeBookmarkState(request.state);
            }
            if (built) {
                renderList();
            }
        });
    } catch (_) { /* no runtime: single-shot render only */ }
}

// The compact list carries no history marks of its own (the ✓ lives in the
// library manager), so nothing else to refresh — kept as a named hook so a
// future "now" mark has one obvious place.
function refreshMarksAndList(): Promise<void> {
    return Promise.resolve();
}
