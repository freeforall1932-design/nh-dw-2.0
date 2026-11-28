// FS Access data root (INDEXER_PLAN.md §7.1, phase 4b): the user can point
// the library's own data — imported index files and the thumbnail cache —
// at a real folder on any drive ("store my data on D:"). This is data-loss
// protection as much as a convenience (§8.2): an unpacked extension gets a
// new extension ID whenever its folder moves, and OPFS dies with it; a
// chosen folder survives.
//
// Mechanics, honestly:
//  * showDirectoryPicker() runs in extension tab pages (secure contexts).
//  * The directory handle persists in the library IndexedDB (libraryDb.ts,
//    handles store) — chrome.storage cannot hold handles.
//  * Chrome 122+ keeps the grant across sessions; when it does not, the
//    status reports "needs re-grant" and one click re-grants. No silent
//    failures: every resolver falls back to OPFS with a reason when the
//    folder is unusable.
//  * Choosing a root MIGRATES: existing OPFS library files and thumbs are
//    copied into <root>/library and <root>/thumbs, then the OPFS copies are
//    left in place (harmless leftovers; never deleted silently).
//  * A data root is ONLY read back when its permission is currently granted
//    — a revoked folder must never look like lost data; the UI says why.

import { clearStoredHandle, getStoredHandle, putStoredHandle } from "../utils/libraryDb";

const DATA_ROOT_HANDLE_NAME = "dataRoot";
/** Subdirectory names inside the chosen folder — stable on purpose. */
export const DATA_ROOT_LIBRARY_DIR = "library";
export const DATA_ROOT_THUMBS_DIR = "thumbs";

export type RootPermission = "granted" | "prompt" | "denied" | null;

export interface DataRootStatus {
    supported: boolean;
    configured: boolean;
    name: string | null;
    permission: RootPermission;
    usable: boolean;
}

function picker(): any | null {
    const w = window as any;
    return typeof w.showDirectoryPicker === "function" ? w.showDirectoryPicker : null;
}

export function dataRootSupported(): boolean {
    return picker() !== null && typeof indexedDB !== "undefined";
}

async function storedRoot(): Promise<any | null> {
    try {
        return await getStoredHandle(DATA_ROOT_HANDLE_NAME);
    } catch (_) {
        return null;
    }
}

async function permissionOf(handle: any): Promise<RootPermission> {
    if (!handle) return null;
    try {
        return await handle.queryPermission({ mode: "readwrite" });
    } catch (_) {
        return null;
    }
}

/** Current status for the Settings readout. Never throws. */
export async function dataRootStatus(): Promise<DataRootStatus> {
    const supported = dataRootSupported();
    const handle = await storedRoot();
    if (!handle) {
        return { supported, configured: false, name: null, permission: null, usable: false };
    }
    const permission = await permissionOf(handle);
    let name: string | null = null;
    try {
        name = typeof handle.name === "string" ? handle.name : null;
    } catch (_) { /* a stale handle can lose even its name */ }
    return {
        supported,
        configured: true,
        name,
        permission,
        usable: permission === "granted",
    };
}

/**
 * The resolved directory for a library subdirectory, or null when the data
 * root is absent, unsupported or not currently granted (the caller then
 * falls back to OPFS). `mode` names the subdir: "library" or "thumbs".
 */
export async function resolveRootDir(subdir: string): Promise<any | null> {
    const handle = await storedRoot();
    if (!handle) return null;
    const permission = await permissionOf(handle);
    if (permission !== "granted") return null;
    try {
        return await handle.getDirectoryHandle(subdir, { create: true });
    } catch (_) {
        return null;
    }
}

async function copyDirectoryInto(sourceDir: any, destDir: any): Promise<number> {
    let copied = 0;
    let names: string[] = [];
    try {
        for await (const name of (sourceDir as any).keys()) names.push(name);
    } catch (_) {
        return 0; // nothing enumerable: nothing to copy
    }
    for (const name of names) {
        try {
            const handle = await sourceDir.getFileHandle(name);
            const file = await handle.getFile();
            const dest = await destDir.getFileHandle(name, { create: true });
            const writable = await (dest as any).createWritable();
            await writable.write(file);
            await writable.close();
            copied++;
        } catch (_) {
            // One unreadable file must not abort the migration.
        }
    }
    return copied;
}

/**
 * Copy the OPFS library + thumbs into the data root. Called right after a
 * root is chosen, BEFORE anything new is written. Returns per-dir counts.
 */
async function migrateOpfsIntoRoot(rootHandle: any): Promise<{ library: number; thumbs: number }> {
    const navAny = navigator as any;
    if (!navAny || !navAny.storage || typeof navAny.storage.getDirectory !== "function") {
        return { library: 0, thumbs: 0 };
    }
    const out = { library: 0, thumbs: 0 };
    try {
        const opfs = await navAny.storage.getDirectory();
        const libSource = await opfs.getDirectoryHandle("library", { create: false }).catch(() => null);
        if (libSource) {
            const dest = await rootHandle.getDirectoryHandle(DATA_ROOT_LIBRARY_DIR, { create: true });
            out.library = await copyDirectoryInto(libSource, dest);
        }
        const thumbsSource = await opfs.getDirectoryHandle("thumbs", { create: false }).catch(() => null);
        if (thumbsSource) {
            const dest = await rootHandle.getDirectoryHandle(DATA_ROOT_THUMBS_DIR, { create: true });
            out.thumbs = await copyDirectoryInto(thumbsSource, dest);
        }
    } catch (_) {
        // Migration is best-effort: whatever copied, copied.
    }
    return out;
}

export interface ChooseOutcome {
    ok: boolean;
    error?: string;
    name?: string | null;
    migrated?: { library: number; thumbs: number };
}

/** Choose a folder, store the handle, migrate existing OPFS data into it. */
export async function chooseDataRoot(): Promise<ChooseOutcome> {
    const showPicker = picker();
    if (!showPicker) {
        return { ok: false, error: "This browser has no folder picker (File System Access API) — data stays in browser storage." };
    }
    let handle: any;
    try {
        handle = await showPicker({ id: "nhdw-data-root", mode: "readwrite" });
    } catch (error: any) {
        if (error && error.name === "AbortError") return { ok: false, error: "folder selection was cancelled" };
        return { ok: false, error: "could not open that folder: " + (error && error.message ? error.message : String(error)) };
    }
    try {
        const permission = await permissionOf(handle);
        if (permission !== "granted") {
            const requested = await handle.requestPermission({ mode: "readwrite" });
            if (requested !== "granted") {
                return { ok: false, error: "write access to that folder was not granted — nothing was changed" };
            }
        }
        await putStoredHandle(DATA_ROOT_HANDLE_NAME, handle);
        const migrated = await migrateOpfsIntoRoot(handle);
        return { ok: true, name: typeof handle.name === "string" ? handle.name : null, migrated };
    } catch (error: any) {
        return { ok: false, error: "the data root could not be saved: " + (error && error.message ? error.message : String(error)) };
    }
}

/** Re-grant a previously chosen folder (Chrome may require this per session). */
export async function regrantDataRoot(): Promise<{ ok: boolean; error?: string; name?: string | null }> {
    const handle = await storedRoot();
    if (!handle) return { ok: false, error: "no data root was chosen yet" };
    try {
        const state = await handle.requestPermission({ mode: "readwrite" });
        if (state !== "granted") {
            return { ok: false, error: "the grant was refused — the data root stays unusable and browser storage is used instead" };
        }
        return { ok: true, name: typeof handle.name === "string" ? handle.name : null };
    } catch (error: any) {
        return { ok: false, error: "the re-grant failed: " + (error && error.message ? error.message : String(error)) };
    }
}

/**
 * Stop using the chosen folder. The handle record is removed and the
 * library returns to OPFS; the folder itself and everything in it is left
 * exactly as it is — never deleted.
 */
export async function clearDataRoot(): Promise<void> {
    try {
        await clearStoredHandle(DATA_ROOT_HANDLE_NAME);
    } catch (_) { /* nothing stored */ }
}
