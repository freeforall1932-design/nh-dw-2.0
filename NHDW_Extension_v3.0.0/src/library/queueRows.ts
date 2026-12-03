// Shared bookmark-row renderers (INDEXER_PLAN.md §4 migration rule, phase 5).
// The full row (select, drag-reorder, thumb, marks, actions) and the compact
// "now" row (status, cancel/retry) live HERE so the slim panel and the library
// tab's Queue manager render identical rows from identical markup rules — the
// surfaces choose which builder to call, never how a row is built.
//
// Rendering rules (inherited from the panel):
//   * Built with createElement / textContent, never innerHTML with a value
//     that came from a web page. nhentai titles are attacker-controlled text.
//   * Every mutation is a worker message through deps.send; the worker is the
//     single writer, the caller repaints from the state it gets back.
//
// IMPORTANT CONTEXT RULE: document is touched only inside the builder
// functions, so the node test build imports the pure halves
// (statusLabel / compactQueueRows) freely.

import { BookmarkItem, BookmarkState } from "../utils/bookmarkQueue";
import { bookmarkHistoryName, bookmarkIsDownloaded } from "../utils/bookmarkFilters";
import { toGalleryKey } from "../utils/siteKeys";

function el<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
    return document.createElement(tag);
}

export function statusLabel(item: BookmarkItem): string {
    switch (item.status) {
        case "downloading": return "downloading";
        case "done": return "done";
        case "failed": return "failed";
        default: return "bookmarked";
    }
}

/**
 * The slim panel's "now" view (§4): only rows that need attention right now —
 * anything downloading (cancelable) or failed (retryable). Done and saved rows
 * stay in the library Queue manager; progress itself is visible regardless.
 */
export function compactQueueRows(state: BookmarkState): BookmarkItem[] {
    return state.items.filter((item) => item.status === "downloading" || item.status === "failed");
}

export interface BookmarkRowDeps {
    send(message: any): Promise<any>;
    /** Normalize + store + re-render on the caller side. */
    applyState(state: any): void;
    downloadOne(item: BookmarkItem): Promise<void>;
    /** "The file is really there" marks come from the download history. */
    historyKeys: string[];
    historyMap: any;
    /** Drag-reorder bookkeeping (module-level on each surface). */
    dragging: { get(): string | null; set(id: string | null): void };
    /** A drop asks the CALLER to move movingId onto targetId's position:
        the caller owns the list snapshot this row was rendered from. */
    reorder(movingId: string, targetId: string): void;
}

export function buildBookmarkRow(item: BookmarkItem, deps: BookmarkRowDeps): HTMLElement {
    const key = toGalleryKey(item.id, item.site);
    const row = el("div");
    row.className = "nhdwBmRow nhdwBmStatus-" + item.status;

    const select = el("input");
    select.type = "checkbox";
    select.className = "nhdwBmSelect";
    select.checked = item.selected;
    select.title = "Include this title in Download selected";
    select.addEventListener("change", () => {
        deps.send({ action: "bookmarkSelect", ids: [key], selected: select.checked }).then((response) => {
            if (response && response.state) {
                deps.applyState(response.state);
            }
        });
    });
    row.appendChild(select);

    // Drag handle. Only the handle is draggable, so a drag can never start by
    // accident on the row's checkbox, Download button or Remove button - those
    // keep their own hit targets (item 44's explicit requirement).
    const dragHandle = el("span");
    dragHandle.className = "nhdwBmDrag";
    dragHandle.textContent = "\u28ff\u28ff";
    dragHandle.title = "Drag to reorder - the queue downloads in this order";
    dragHandle.setAttribute("draggable", "true");
    dragHandle.addEventListener("dragstart", (event: any) => {
        deps.dragging.set(key);
        row.className = row.className + " nhdwBmDragging";
        if (event && event.dataTransfer && typeof event.dataTransfer.setData === "function") {
            // Firefox refuses to start a drag without data in the transfer.
            try { event.dataTransfer.setData("text/plain", key); } catch (_) { /* ignore */ }
        }
    });
    dragHandle.addEventListener("dragend", () => {
        deps.dragging.set(null);
        row.className = row.className.replace(" nhdwBmDragging", "");
    });
    row.appendChild(dragHandle);

    // Drop target: dropping on a row moves the dragged bookmark to that row's
    // position. Reordering happens in the WORKER (single writer) - the surface
    // only asks for the move and repaints from the state it gets back.
    row.addEventListener("dragover", (event: any) => {
        const draggingId = deps.dragging.get();
        if (draggingId === null || draggingId === key) {
            return;
        }
        if (event && typeof event.preventDefault === "function") {
            event.preventDefault(); // required so the drop event fires
        }
        row.className = row.className.indexOf("nhdwBmDropTarget") === -1
            ? row.className + " nhdwBmDropTarget"
            : row.className;
    });
    row.addEventListener("dragleave", () => {
        row.className = row.className.replace(" nhdwBmDropTarget", "");
    });
    row.addEventListener("drop", (event: any) => {
        row.className = row.className.replace(" nhdwBmDropTarget", "");
        if (event && typeof event.preventDefault === "function") {
            event.preventDefault();
        }
        const movingId = deps.dragging.get();
        deps.dragging.set(null);
        if (movingId === null || movingId === key) {
            return;
        }
        // The target index is resolved from the CALLER's current state: the
        // caller owns the list snapshot this row was rendered from.
        deps.reorder(movingId, key);
    });

    // Thumbnail. Display only: a remote <img> needs no host permission, and no
    // thumbnail ever reaches the download path.
    appendThumb(row, item);

    const info = el("div");
    info.className = "nhdwBmInfo";

    const title = el("div");
    title.className = "nhdwBmTitle";
    title.textContent = item.title !== "" ? item.title : "(untitled) " + item.id;
    title.title = title.textContent;
    info.appendChild(title);

    // Item 68: the mark is drawn from HISTORY, never from item.status. A row
    // that only says "done" gets no check (the owner's rule: a green check
    // means the file is really there), and a row whose retry failed after an
    // earlier success keeps it, because the artifact is still on disk.
    if (bookmarkIsDownloaded(item, deps.historyKeys)) {
        const mark = el("span");
        mark.className = "nhdwBmAlready";
        mark.textContent = "\u2713";
        const artifact = bookmarkHistoryName(item, deps.historyMap);
        mark.title = artifact !== ""
            ? "Already downloaded: " + artifact
            : "Already downloaded (the history records this title)";
        info.appendChild(mark);
    }

    appendMeta(info, item);
    row.appendChild(info);

    const right = el("div");
    right.className = "nhdwBmRight";

    const status = el("span");
    status.className = "nhdwBmStatus nhdwBmStatusBadge-" + item.status;
    status.textContent = statusLabel(item);
    right.appendChild(status);

    appendStatusActions(right, item, deps);

    const removeButton = el("button");
    removeButton.type = "button";
    removeButton.className = "nhdwBmRemove";
    removeButton.textContent = "\u00d7";
    removeButton.title = "Take this title off the bookmark list (nothing is un-downloaded)";
    removeButton.addEventListener("click", () => {
        deps.send({ action: "bookmarkRemove", ids: [key] }).then((response) => {
            if (response && response.state) {
                deps.applyState(response.state);
            }
        });
    });
    right.appendChild(removeButton);

    row.appendChild(right);
    return row;
}

export interface CompactRowDeps {
    send(message: any): Promise<any>;
    downloadOne(item: BookmarkItem): Promise<void>;
}

/** The panel's slim "now" row: thumb, title, status, Cancel/Retry. No drag,
    no select, no remove — management lives in the library Queue manager. */
export function buildCompactRow(item: BookmarkItem, deps: CompactRowDeps): HTMLElement {
    const row = el("div");
    row.className = "nhdwBmRow nhdwBmStatus-" + item.status;
    appendThumb(row, item);

    const info = el("div");
    info.className = "nhdwBmInfo";
    const title = el("div");
    title.className = "nhdwBmTitle";
    title.textContent = item.title !== "" ? item.title : "(untitled) " + item.id;
    title.title = title.textContent;
    info.appendChild(title);
    appendMeta(info, item);
    row.appendChild(info);

    const right = el("div");
    right.className = "nhdwBmRight";
    const status = el("span");
    status.className = "nhdwBmStatus nhdwBmStatusBadge-" + item.status;
    status.textContent = statusLabel(item);
    right.appendChild(status);
    appendStatusActions(right, item, deps);
    row.appendChild(right);
    return row;
}

/** The thumbnail every row shape shares: remote <img>, lazy, broken-image
    proof (a stale or blocked URL must not leave a broken-image icon). */
function appendThumb(row: HTMLElement, item: BookmarkItem): void {
    const thumbBox = el("div");
    thumbBox.className = "nhdwBmThumb";
    if (item.thumbnail !== "") {
        const img = el("img");
        img.src = item.thumbnail;
        // setAttribute rather than the .loading property: the typed property
        // is not in every lib.dom.d.ts this project builds against.
        img.setAttribute("loading", "lazy");
        img.alt = "";
        img.addEventListener("error", () => {
            img.remove();
            thumbBox.textContent = "#";
        });
        thumbBox.appendChild(img);
    } else {
        thumbBox.textContent = "#";
        thumbBox.title = "No cover yet - it fills in once the title is resolved";
    }
    row.appendChild(thumbBox);
}

/** Title meta line: id, pages, how the row got here. */
function appendMeta(info: HTMLElement, item: BookmarkItem): void {
    const meta = el("div");
    meta.className = "nhdwBmMeta";
    const metaBits: string[] = ["#" + item.id];
    if (item.pages > 0) {
        metaBits.push(item.pages + (item.pages === 1 ? " page" : " pages"));
    }
    if (item.source === "auto") {
        metaBits.push("auto-captured");
    } else if (item.source === "paste") {
        metaBits.push("pasted");
    }
    meta.textContent = metaBits.join(" \u00b7 ");
    info.appendChild(meta);

    if (item.error !== "") {
        const error = el("div");
        error.className = "nhdwBmError";
        error.textContent = item.error;
        info.appendChild(error);
    } else if (item.filename !== "") {
        const saved = el("div");
        saved.className = "nhdwBmSaved";
        saved.textContent = item.filename;
        saved.title = "Saved as " + item.filename;
        info.appendChild(saved);
    }
}

/** Cancel while downloading, Download (retry) otherwise — both row shapes. */
function appendStatusActions(right: HTMLElement, item: BookmarkItem, deps: { send(message: any): Promise<any>; downloadOne(item: BookmarkItem): Promise<void> }): void {
    if (item.status === "downloading") {
        const cancelButton = el("button");
        cancelButton.type = "button";
        cancelButton.className = "nhdwBmCancel";
        cancelButton.textContent = "Cancel";
        cancelButton.title = "Cancel downloading this title";
        cancelButton.addEventListener("click", () => {
            cancelButton.disabled = true;
            deps.send({ action: "cancelGallery", id: item.id, site: item.site });
        });
        right.appendChild(cancelButton);
    } else {
        const downloadButton = el("button");
        downloadButton.type = "button";
        downloadButton.className = "nhdwBmDownload";
        downloadButton.textContent = "Download";
        downloadButton.title = "Download just this title now, using the list-mode settings";
        downloadButton.addEventListener("click", () => {
            downloadButton.disabled = true;
            deps.downloadOne(item).then(() => {
                downloadButton.disabled = false;
            });
        });
        right.appendChild(downloadButton);
    }
}
