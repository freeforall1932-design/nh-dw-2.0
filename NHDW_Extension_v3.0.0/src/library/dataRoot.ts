// Backward-compatible data-root facade. Multi-volume routing now lives in
// volumeManager.ts; Downloader and older imports keep their existing API.

import { clearStoredHandle } from "../utils/libraryDb";
import { chooseVolume, DATA_ROOT_HANDLE_NAME, DATA_ROOT_LIBRARY_DIR, DATA_ROOT_THUMBS_DIR, dataRootSupported, forgetVolume, listVolumes, regrantVolume, volumeRootForWrite, volumeStates, volumeWriteDirectory } from "./volumeManager";

export { DATA_ROOT_LIBRARY_DIR, DATA_ROOT_THUMBS_DIR, dataRootSupported };
export const DOWNLOAD_TO_ROOT_STORAGE = "libraryDownloadToRoot";

export function downloadToRootFlag(): Promise<boolean> {
    return new Promise((resolve) => {
        try { chrome.storage.local.get({ [DOWNLOAD_TO_ROOT_STORAGE]: false }, (elems: any) => resolve(!!elems && elems[DOWNLOAD_TO_ROOT_STORAGE] === true)); }
        catch (_) { resolve(false); }
    });
}

export type RootPermission = "granted" | "prompt" | "denied" | null;
export interface DataRootStatus { supported: boolean; configured: boolean; name: string | null; permission: RootPermission; usable: boolean; }
export interface ChooseOutcome { ok: boolean; error?: string; name?: string | null; migrated?: { library: number; thumbs: number }; }

export async function dataRootStatus(): Promise<DataRootStatus> {
    const states = await volumeStates();
    const primary = states.find((volume) => volume.role === "primary") || states[0];
    const write = states.find((volume) => volume.status === "online" && volume.writable);
    return { supported: dataRootSupported(), configured: states.length > 0, name: primary ? primary.label : null,
        permission: primary && (primary.permission === "granted" || primary.permission === "prompt" || primary.permission === "denied") ? primary.permission : null,
        usable: !!write };
}

/** Root itself for Downloader (never OPFS); named subdirectories for older callers. */
export async function resolveRootDir(subdir: string): Promise<any | null> {
    if (subdir === "") return volumeRootForWrite();
    const chosen = await volumeWriteDirectory(subdir);
    return chosen && chosen.volumeId !== "opfs" ? chosen.dir : null;
}

export async function chooseDataRoot(): Promise<ChooseOutcome> { return chooseVolume(); }

export async function regrantDataRoot(): Promise<{ ok: boolean; error?: string; name?: string | null }> {
    const rows = await listVolumes();
    const primary = rows.find((row) => row.role === "primary") || rows[0];
    if (!primary) return { ok: false, error: "no data root was chosen yet" };
    return regrantVolume(primary.volumeId);
}

export async function clearDataRoot(): Promise<void> {
    const rows = await listVolumes();
    const primary = rows.find((row) => row.role === "primary") || rows[0];
    if (primary) await forgetVolume(primary.volumeId);
    try { await clearStoredHandle(DATA_ROOT_HANDLE_NAME); } catch (_) { /* already absent */ }
}

/** Write without overwriting; return the actual uniquified relative path for the volume ledger. */
export async function writeArtifactIntoDirectory(dir: any, filename: string, blob: Blob): Promise<string> {
    const segments = String(filename).split("/").map((s) => s.trim()).filter((s) => s !== "" && s !== "." && s !== "..");
    if (segments.length === 0) throw new Error("the artifact name is empty after sanitizing");
    for (const segment of segments) {
        if (/[<>:"|?*\u0000-\u001f]/.test(segment)) throw new Error('the artifact name contains a character no file system accepts: "' + segment + '"');
    }
    let current = dir;
    for (let i = 0; i < segments.length - 1; i++) current = await current.getDirectoryHandle(segments[i], { create: true });
    const leafDir = current; const filenameBase = segments[segments.length - 1];
    for (let attempt = 0; attempt < 500; attempt++) {
        const candidate = attempt === 0 ? filenameBase : (() => {
            const dot = filenameBase.lastIndexOf("."); const stem = dot > 0 ? filenameBase.slice(0, dot) : filenameBase;
            const ext = dot > 0 ? filenameBase.slice(dot) : ""; return stem + " (" + attempt + ")" + ext;
        })();
        const exists = await leafDir.getFileHandle(candidate).then(() => true).catch(() => false);
        if (exists) continue;
        const handle = await leafDir.getFileHandle(candidate, { create: true });
        try {
            const writable = await handle.createWritable(); await writable.write(blob); await writable.close();
            return segments.slice(0, -1).concat(candidate).join("/");
        } catch (error) {
            try { await leafDir.removeEntry(candidate); } catch (_) { /* already gone */ }
            throw error;
        }
    }
    throw new Error("could not find a unique name for the artifact in the data root");
}
