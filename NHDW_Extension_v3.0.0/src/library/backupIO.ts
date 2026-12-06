// Shared backup export/import (Item 52, INDEXER_PLAN.md §4 phase 5): ONE
// implementation used by the library tab's Settings section — the panel no
// longer carries backups after the slim-down (§4: backups move to the library
// settings). Extracted verbatim from the panel so the merge semantics stay
// exactly as settled: import MERGES, never replaces; a wrong file cannot wipe
// the list; this machine's records win, because only it knows whether the
// file is still on disk.
//
// IMPORTANT CONTEXT RULE: chrome.* is reachable only through the injected
// deps (send / getState), so the node test build imports the payload logic
// from queueTransfer directly and this module harmlessly.

import { BookmarkState } from "../utils/bookmarkQueue";
import { readHistory } from "../utils/downloadHistory";
import {
    buildTransferPayload,
    mergeImportedHistory,
    parseTransferPayload,
    serializeTransfer
} from "../utils/queueTransfer";
import {
    hitomiTasksToHistory,
    mergeHitomiHistory,
    parseHitomiHistoryExport
} from "./hitomiBridge";

export interface BackupDeps {
    send(message: any): Promise<any>;
    /** Surface-level status line (library Settings status paragraph). */
    notice(text: string, isError?: boolean): void;
    getState(): BookmarkState;
    /** Normalize + store + re-render on the caller side (post-import). */
    applyState(state: any): void;
}

export async function exportBackupFile(deps: BackupDeps, button: HTMLButtonElement): Promise<void> {
    button.disabled = true;
    try {
        const history = await readHistory();
        // Library section (phase 4b): watches + visited log + dead marks, read
        // by the worker so the snapshot is consistent. An older worker or a
        // missed reply just means the backup has no library section.
        let library: any = undefined;
        try {
            const libraryResponse = await deps.send({ action: "libraryBackupData" });
            if (libraryResponse && libraryResponse.result === "success" && libraryResponse.library) {
                library = libraryResponse.library;
            }
        } catch (_) { /* the backup stays valid without it */ }
        const payload = buildTransferPayload(deps.getState(), history, new Date(), library);
        const text = serializeTransfer(payload);
        // A blob URL plus a plain <a download> click: an extension page can do
        // this with no permission and it never passes through the download
        // path (exports stay out of chrome.downloads).
        const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "nh-downloader-backup-" + new Date().toISOString().slice(0, 10) + ".json";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) { /* already gone */ } }, 30000);
        let libraryNotice = "";
        if (payload.library) {
            const deadCount = Array.isArray(payload.library.dead) ? payload.library.dead.length : 0;
            libraryNotice = ", " + payload.library.watches.length + " watches, "
                + payload.library.visits.length + " visited titles and " + deadCount + " dead mark(s)";
        }
        deps.notice("Exported " + payload.bookmarkCount + " bookmarks and " + payload.historyCount + " history records" + libraryNotice + ".");
    } catch (_) {
        deps.notice("Could not build the backup file.", true);
    } finally {
        button.disabled = false;
    }
}

export async function importBackupFile(deps: BackupDeps, input: HTMLInputElement): Promise<void> {
    const file = input.files && input.files[0] ? input.files[0] : null;
    input.value = ""; // so picking the SAME file again still fires change
    if (file === null) {
        return;
    }
    let text = "";
    try {
        text = await file.text();
    } catch (_) {
        deps.notice("Could not read that file.", true);
        return;
    }
    const parsed = parseTransferPayload(text);
    if (!parsed.ok) {
        deps.notice("Import failed: " + parsed.error, true);
        return;
    }

    // History first (its write does not depend on the worker's reply), then the
    // queue through the worker so the single-writer rule holds.
    let localHistory: any = {};
    try {
        localHistory = await readHistory();
    } catch (_) { /* an unreadable history just means nothing to merge with */ }
    const mergedHistory = mergeImportedHistory(localHistory, parsed.history as any);
    const beforeBookmarks = deps.getState().items.length;

    const response = await deps.send({ action: "bookmarkImport", state: parsed.bookmarks });
    if (response === null) {
        deps.notice("The extension worker did not answer. Nothing was imported.", true);
        return;
    }
    if (response.state) {
        deps.applyState(response.state);
    }
    // The history merge is expressed as what is NEW, so a re-import of the same
    // file is a no-op rather than a rewrite.
    const addedHistory = Object.keys(mergedHistory).length - Object.keys(localHistory || {}).length;
    if (addedHistory > 0) {
        await deps.send({ action: "historyImport", history: mergedHistory });
    }
    const addedBookmarks = Math.max(0, deps.getState().items.length - beforeBookmarks);
    // Library section restore (phase 4b): union merge in the worker — local
    // wins, never deletes. Fail-soft: an older worker just means the backup's
    // library data was not restored.
    let libraryNotice = "";
    if (parsed.library && (parsed.library.watches.length > 0 || parsed.library.visits.length > 0 ||
        parsed.library.dead.length > 0)) {
        try {
            const restoreResponse = await deps.send({ action: "libraryRestoreData", library: parsed.library });
            if (restoreResponse && restoreResponse.result === "success") {
                libraryNotice = ", " + restoreResponse.watchesAdded + " watch(es), "
                    + restoreResponse.visitsAdded + " visited title(s) and "
                    + (restoreResponse.deadAdded || 0) + " dead mark(s) added";
            } else {
                libraryNotice = "; the library section (watches, visited log, dead marks) was not restored";
            }
        } catch (_) {
            libraryNotice = "; the library section (watches, visited log, dead marks) was not restored";
        }
    }
    deps.notice("Import done: added " + addedBookmarks + " bookmark" + (addedBookmarks === 1 ? "" : "s") +
        " and " + addedHistory + " history record" + (addedHistory === 1 ? "" : "s") +
        libraryNotice + ". Rows already here were kept unchanged.");
}

export async function importHitomiHistoryFile(deps: BackupDeps, input: HTMLInputElement): Promise<void> {
    const file = input.files && input.files[0] ? input.files[0] : null;
    input.value = "";
    if (file === null) {
        return;
    }
    let text = "";
    try {
        text = await file.text();
    } catch (_) {
        deps.notice("Could not read that Hitomi history file.", true);
        return;
    }
    const parsed = parseHitomiHistoryExport(text);
    if (parsed.records.length === 0) {
        deps.notice("Import failed: no Hitomi task rows found in that file.", true);
        return;
    }
    const incomingHistory = hitomiTasksToHistory(parsed.records);
    const completedCount = Object.keys(incomingHistory).length;
    if (completedCount === 0) {
        deps.notice("No completed gallery tasks found in that Hitomi export (incomplete/failed tasks are skipped).", true);
        return;
    }
    let localHistory: any = {};
    try {
        localHistory = await readHistory();
    } catch (_) { /* unreadable local history merges as empty */ }
    const { merged, addedCount } = mergeHitomiHistory(localHistory, incomingHistory);
    if (addedCount > 0) {
        const reply = await deps.send({ action: "historyImport", history: merged });
        if (reply === null) {
            deps.notice("The extension worker did not answer. Hitomi history was not saved.", true);
            return;
        }
    }
    deps.notice(
        "Hitomi import done: added " + addedCount + " completed gallery record" +
        (addedCount === 1 ? "" : "s") + " (" + completedCount + " completed in file). Existing local records were kept."
    );
}
