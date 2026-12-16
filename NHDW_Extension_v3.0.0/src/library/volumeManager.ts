// Chromium File System Access: multiple self-identifying folders (D:, E:, OPFS fallback).
// The registry lives in IndexedDB; handles never go into chrome.storage. Offline drives
// are retained and skipped; writes use the primary, then the next writable volume.

import { clearStoredHandle, deleteVolumeRecord, getStoredHandle, getVolumeRecords, putVolumeRecord } from "../utils/libraryDb";

export const DATA_ROOT_HANDLE_NAME = "dataRoot";
export const VOLUME_MARKER = ".nhdw-volume.json";
export const VOLUME_LEDGER = "volume-ledger.json";
export const DATA_ROOT_LIBRARY_DIR = "library";
export const DATA_ROOT_THUMBS_DIR = "thumbs";

export type VolumeStatus = "online" | "offline" | "needs-grant" | "denied";
export type VolumeRole = "primary" | "secondary";

export interface RegisteredVolume {
    volumeId: string;
    label: string;
    handle: any;
    role: VolumeRole;
    addedAt: number;
    lastOnlineAt: number;
    lastStatus?: VolumeStatus;
}

export interface VolumeState extends RegisteredVolume {
    name: string;
    status: VolumeStatus;
    writable: boolean;
    permission: string | null;
}

export interface VolumeDirectory { volumeId: string; label: string; dir: any; }

function uuid(): string {
    try {
        if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
        if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
            const bytes = crypto.getRandomValues(new Uint8Array(16));
            bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
            const hex = Array.from(bytes).map((n) => n.toString(16).padStart(2, "0")).join("");
            return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
        }
    } catch (_) { /* fallback for older contexts */ }
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) + "-" + Math.random().toString(36).slice(2);
}

function handleName(handle: any): string {
    try { return handle && typeof handle.name === "string" ? handle.name : ""; } catch (_) { return ""; }
}

function validId(value: any): boolean {
    return typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(value);
}

export function volumeLabel(label: unknown, fallback: string = "Library folder"): string {
    const value = typeof label === "string" ? label.trim().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 100) : "";
    return value || fallback;
}

function picker(): any | null {
    try { const w = window as any; return typeof w.showDirectoryPicker === "function" ? w.showDirectoryPicker : null; }
    catch (_) { return null; }
}

export function dataRootSupported(): boolean {
    return picker() !== null && typeof indexedDB !== "undefined";
}

async function permission(handle: any, mode: "read" | "readwrite"): Promise<string | null> {
    if (!handle || typeof handle.queryPermission !== "function") return null;
    try { return await handle.queryPermission({ mode }); } catch (_) { return null; }
}

async function markerId(handle: any): Promise<string | null> {
    try {
        const fileHandle = await handle.getFileHandle(VOLUME_MARKER, { create: false });
        const file = await fileHandle.getFile();
        const data = JSON.parse(await file.text());
        if (!data || typeof data !== "object" || data.version !== 1 || !validId(data.volumeId)) throw new Error("invalid-volume-marker");
        return data.volumeId;
    } catch (error: any) {
        if (error && (error.name === "NotFoundError" || String(error.message || error).includes("NotFoundError"))) return null;
        throw error;
    }
}

async function writeText(dir: any, name: string, text: string | Blob): Promise<void> {
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    try { await writable.write(text); } finally { await writable.close(); }
}

async function ensureMarker(handle: any, preferredId?: string): Promise<string> {
    const existing = await markerId(handle);
    if (existing) {
        if (preferredId && preferredId !== existing) throw new Error("This folder belongs to a different registered volume. Choose the original folder or register it separately.");
        return existing;
    }
    const id = preferredId && validId(preferredId) ? preferredId : uuid();
    await writeText(handle, VOLUME_MARKER, JSON.stringify({ version: 1, volumeId: id }) + "\n");
    return id;
}

function normalizeRecords(rows: any[]): RegisteredVolume[] {
    const out: RegisteredVolume[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
        if (!row || !validId(row.volumeId) || !row.handle || seen.has(row.volumeId)) continue;
        seen.add(row.volumeId);
        const lastStatus = row.lastStatus === "online" || row.lastStatus === "offline" || row.lastStatus === "needs-grant" || row.lastStatus === "denied" ? row.lastStatus : undefined;
        out.push({ volumeId: row.volumeId, label: volumeLabel(row.label, handleName(row.handle)), handle: row.handle,
            role: row.role === "primary" ? "primary" : "secondary", addedAt: Number.isFinite(row.addedAt) ? row.addedAt : 0,
            lastOnlineAt: Number.isFinite(row.lastOnlineAt) ? row.lastOnlineAt : 0, lastStatus });
    }
    out.sort((a, b) => (a.role === "primary" ? -1 : 1) - (b.role === "primary" ? -1 : 1) || a.addedAt - b.addedAt || a.volumeId.localeCompare(b.volumeId));
    return out;
}

let migration: Promise<void> | null = null;
let migrationDb: any = null;
let migrationDone = false;
async function migrateLegacy(): Promise<void> {
    if (typeof indexedDB === "undefined") return;
    if (migrationDb !== indexedDB) { migrationDb = indexedDB; migrationDone = false; migration = null; }
    if (migrationDone) return;
    if (migration) return migration;
    migration = (async () => {
        const rows = await getVolumeRecords<RegisteredVolume>();
        if (rows.length > 0) { try { await clearStoredHandle(DATA_ROOT_HANDLE_NAME); } catch (_) { /* optional legacy cleanup */ } return; }
        const handle = await getStoredHandle(DATA_ROOT_HANDLE_NAME);
        if (!handle) return;
        const readwrite = await permission(handle, "readwrite");
        const id = readwrite === "granted" || readwrite === null ? await ensureMarker(handle).catch(() => uuid()) : uuid();
        const existing = await getVolumeRecords<RegisteredVolume>();
        if (!existing.some((row) => row.volumeId === id)) {
            await putVolumeRecord<RegisteredVolume>({ volumeId: id, label: volumeLabel(handleName(handle)), handle, role: "primary", addedAt: Date.now(), lastOnlineAt: 0 });
        }
        await clearStoredHandle(DATA_ROOT_HANDLE_NAME);
    })().then(() => { migrationDone = true; }).catch(() => { /* no IDB or inaccessible legacy root: OPFS remains available */ }).finally(() => { migration = null; });
    return migration;
}

export async function listVolumes(): Promise<RegisteredVolume[]> {
    try { await migrateLegacy(); return normalizeRecords(await getVolumeRecords<RegisteredVolume>()); }
    catch (_) { return []; }
}

export async function probeVolume(volume: RegisteredVolume): Promise<VolumeState> {
    const name = handleName(volume.handle);
    const read = await permission(volume.handle, "read");
    const write = await permission(volume.handle, "readwrite");
    const base: VolumeState = Object.assign({}, volume, { name, status: "offline" as VolumeStatus, writable: false, permission: read });
    if (read === "prompt") { base.status = "needs-grant"; return base; }
    if (read === "denied") { base.status = "denied"; return base; }
    try {
        const found = await markerId(volume.handle);
        if (found !== volume.volumeId) { base.status = "offline"; return base; }
        base.status = "online";
        base.writable = write === "granted" || (write === null && read === null && typeof volume.handle.queryPermission !== "function");
        base.lastOnlineAt = Date.now();
        return base;
    } catch (error: any) {
        const errorName = error && error.name ? error.name : "";
        if (errorName === "NotAllowedError" || errorName === "SecurityError") base.status = read === "granted" ? "offline" : "needs-grant";
        else base.status = "offline";
        return base;
    }
}

let stateFlight: { db: any; promise: Promise<VolumeState[]> } | null = null;
export async function volumeStates(): Promise<VolumeState[]> {
    const db = typeof indexedDB === "undefined" ? null : indexedDB;
    if (stateFlight && stateFlight.db === db) return stateFlight.promise;
    const promise = listVolumes().then((rows) => Promise.all(rows.map(probeVolume)));
    const entry = { db, promise }; stateFlight = entry;
    try { return await promise; } finally { if (stateFlight === entry) stateFlight = null; }
}

/** Persist only UI observations: reconnects still surface after the Library tab was closed. */
export async function rememberVolumeObservations(states: VolumeState[]): Promise<void> {
    const rows = await listVolumes();
    for (const state of states) {
        const row = rows.find((volume) => volume.volumeId === state.volumeId);
        if (!row) continue;
        const changed = row.lastStatus !== state.status;
        const online = state.status === "online";
        if (!changed && (!online || Date.now() - row.lastOnlineAt < 60000)) continue;
        const lastOnlineAt = online ? Date.now() : row.lastOnlineAt;
        try { await putVolumeRecord<RegisteredVolume>(Object.assign({}, row, { lastStatus: state.status, lastOnlineAt })); }
        catch (_) { /* in-memory liveness still works when storage is unavailable */ }
    }
}

export function chooseWriteVolume(states: VolumeState[]): VolumeState | null {
    const primary = states.find((v) => v.role === "primary" && v.status === "online" && v.writable);
    if (primary) return primary;
    return states.find((v) => v.status === "online" && v.writable) || null;
}

export function onlineVolumes(states: VolumeState[]): VolumeState[] {
    return states.filter((v) => v.status === "online");
}

async function subdir(root: any, name: string, create: boolean): Promise<any> {
    if (!name) return root;
    return root.getDirectoryHandle(name, { create });
}

/** Read all online volumes in primary-first order, then OPFS only when none are online. */
export async function volumeReadDirectories(name: string): Promise<VolumeDirectory[]> {
    const states = await volumeStates();
    const online = onlineVolumes(states);
    const out: VolumeDirectory[] = [];
    for (const state of online) {
        try { out.push({ volumeId: state.volumeId, label: state.label, dir: await subdir(state.handle, name, false) }); }
        catch (_) { /* absent/temporarily unreadable volume directory */ }
    }
    if (online.length === 0) {
        try {
            const nav: any = typeof navigator === "undefined" ? null : navigator;
            if (nav && nav.storage && typeof nav.storage.getDirectory === "function") {
                const root = await nav.storage.getDirectory();
                out.push({ volumeId: "opfs", label: "Browser storage", dir: await subdir(root, name, true) });
            }
        } catch (_) { /* OPFS absent */ }
    }
    return out;
}

/** Primary if writable, otherwise next writable volume; OPFS only when none is writable. */
export async function volumeWriteDirectory(name: string): Promise<VolumeDirectory | null> {
    const states = await volumeStates();
    const target = chooseWriteVolume(states);
    if (target) {
        try { return { volumeId: target.volumeId, label: target.label, dir: await subdir(target.handle, name, true) }; }
        catch (_) { /* try a different writable volume before falling back */ }
        for (const other of states.filter((v) => v !== target && v.status === "online" && v.writable)) {
            try { return { volumeId: other.volumeId, label: other.label, dir: await subdir(other.handle, name, true) }; } catch (_) { /* next */ }
        }
    }
    try {
        const nav: any = typeof navigator === "undefined" ? null : navigator;
        if (nav && nav.storage && typeof nav.storage.getDirectory === "function") {
            const root = await nav.storage.getDirectory();
            return { volumeId: "opfs", label: "Browser storage", dir: await subdir(root, name, true) };
        }
    } catch (_) { /* no OPFS */ }
    return null;
}

export async function volumeRootForWrite(): Promise<any | null> {
    const states = await volumeStates();
    const target = chooseWriteVolume(states);
    return target ? target.handle : null;
}

export async function volumeRootById(id: string): Promise<any | null> {
    const found = (await volumeStates()).find((v) => v.volumeId === id && v.status === "online");
    return found ? found.handle : null;
}

async function copyDirectoryInto(source: any, dest: any): Promise<number> {
    let copied = 0;
    let names: string[] = [];
    try { for await (const name of source.keys()) names.push(name); } catch (_) { return 0; }
    for (const name of names) {
        if (/\.tmp$/i.test(name) || name === VOLUME_LEDGER) continue;
        try {
            const handle = await source.getFileHandle(name);
            const file = await handle.getFile();
            try { await dest.getFileHandle(name, { create: false }); continue; } catch (_) { /* destination missing */ }
            await writeText(dest, name, file as any);
            copied++;
        } catch (_) { /* individual unreadable item never aborts migration */ }
    }
    return copied;
}

export async function migrateOpfsIntoVolume(handle: any): Promise<{ library: number; thumbs: number }> {
    const out = { library: 0, thumbs: 0 };
    try {
        const nav: any = typeof navigator === "undefined" ? null : navigator;
        if (!nav || !nav.storage || typeof nav.storage.getDirectory !== "function") return out;
        const root = await nav.storage.getDirectory();
        for (const name of [DATA_ROOT_LIBRARY_DIR, DATA_ROOT_THUMBS_DIR]) {
            try {
                const source = await root.getDirectoryHandle(name, { create: false });
                const dest = await handle.getDirectoryHandle(name, { create: true });
                const count = await copyDirectoryInto(source, dest);
                if (name === DATA_ROOT_LIBRARY_DIR) out.library = count; else out.thumbs = count;
            } catch (_) { /* empty OPFS dir */ }
        }
    } catch (_) { /* best-effort migration */ }
    return out;
}

export interface ChooseVolumeOutcome { ok: boolean; error?: string; name?: string; volumeId?: string; migrated?: { library: number; thumbs: number }; }

export async function chooseVolume(label?: string): Promise<ChooseVolumeOutcome> {
    const showPicker = picker();
    if (!showPicker) return { ok: false, error: "This browser has no folder picker (File System Access API) — data stays in browser storage." };
    let handle: any;
    try { handle = await showPicker.call(window, { id: "nhdw-data-root", mode: "readwrite" }); }
    catch (error: any) { return { ok: false, error: error && error.name === "AbortError" ? "folder selection was cancelled" : "could not open that folder: " + (error && error.message ? error.message : String(error)) }; }
    try {
        const state = await permission(handle, "readwrite");
        if (state !== "granted" && state !== null) {
            const requested = typeof handle.requestPermission === "function" ? await handle.requestPermission({ mode: "readwrite" }) : state;
            if (requested !== "granted") return { ok: false, error: "write access to that folder was not granted — nothing was changed" };
        }
        const rows = await listVolumes();
        const id = await ensureMarker(handle);
        let same = rows.find((row) => row.volumeId === id);
        if (!same) {
            for (const row of rows) {
                try { if (typeof row.handle.isSameEntry === "function" && await row.handle.isSameEntry(handle)) { same = row; break; } }
                catch (_) { /* stale handle */ }
            }
        }
        if (same) {
            if (same.volumeId !== id) return { ok: false, error: "This folder is already registered under a different volume identity." };
            if (label && label.trim()) await putVolumeRecord<RegisteredVolume>(Object.assign({}, same, { label: volumeLabel(label, handleName(handle)), handle }));
            return { ok: true, name: handleName(handle), volumeId: id, migrated: { library: 0, thumbs: 0 } };
        }
        const record: RegisteredVolume = { volumeId: id, label: volumeLabel(label, handleName(handle)), handle, role: rows.length === 0 ? "primary" : "secondary", addedAt: Date.now(), lastOnlineAt: Date.now(), lastStatus: "online" };
        await putVolumeRecord(record);
        const migrated = rows.length === 0 ? await migrateOpfsIntoVolume(handle) : { library: 0, thumbs: 0 };
        return { ok: true, name: handleName(handle), volumeId: id, migrated };
    } catch (error: any) { return { ok: false, error: "the folder could not be saved: " + (error && error.message ? error.message : String(error)) }; }
}

export async function regrantVolume(id: string): Promise<{ ok: boolean; error?: string; name?: string }> {
    const volume = (await listVolumes()).find((row) => row.volumeId === id);
    if (!volume) return { ok: false, error: "no folder was chosen yet" };
    try {
        if (typeof volume.handle.requestPermission !== "function") return { ok: false, error: "This browser cannot re-grant access to the folder." };
        const state = await volume.handle.requestPermission({ mode: "readwrite" });
        if (state !== "granted") return { ok: false, error: "the grant was refused — the folder stays unusable and browser storage is used if no volume is online" };
        const existing = await markerId(volume.handle);
        if (existing && existing !== volume.volumeId) return { ok: false, error: "The folder identity changed; it was not registered as this volume." };
        if (!existing) await ensureMarker(volume.handle, volume.volumeId);
        return { ok: true, name: handleName(volume.handle) };
    } catch (error: any) { return { ok: false, error: "the re-grant failed: " + (error && error.message ? error.message : String(error)) }; }
}

export async function forgetVolume(id: string): Promise<void> {
    const rows = await listVolumes();
    const target = rows.find((row) => row.volumeId === id);
    if (!target) return;
    await deleteVolumeRecord(id);
    if (target.role === "primary") {
        const next = rows.find((row) => row.volumeId !== id);
        if (next) await putVolumeRecord<RegisteredVolume>(Object.assign({}, next, { role: "primary" }));
    }
}

export async function setPrimaryVolume(id: string): Promise<boolean> {
    const rows = await listVolumes();
    if (!rows.some((row) => row.volumeId === id)) return false;
    for (const row of rows) {
        const role: VolumeRole = row.volumeId === id ? "primary" : "secondary";
        if (role !== row.role) await putVolumeRecord<RegisteredVolume>(Object.assign({}, row, { role }));
    }
    return true;
}

export async function renameVolume(id: string, label: string): Promise<boolean> {
    const row = (await listVolumes()).find((v) => v.volumeId === id);
    if (!row) return false;
    await putVolumeRecord<RegisteredVolume>(Object.assign({}, row, { label: volumeLabel(label, handleName(row.handle)) }));
    return true;
}

/** Volume-local ledger mutations serialize within the tab and across Chromium extension contexts when available. */
const ledgerLocks = new Map<string, Promise<void>>();
export async function withVolumeLock<T>(volumeId: string, action: () => Promise<T>): Promise<T> {
    const key = "nhdw-volume-ledger-" + volumeId;
    const nav: any = typeof navigator === "undefined" ? null : navigator;
    const run = () => nav && nav.locks && typeof nav.locks.request === "function" ? nav.locks.request(key, action) : action();
    const prev = ledgerLocks.get(volumeId) || Promise.resolve();
    const pending = prev.catch(() => undefined).then(run);
    const settled = pending.then(() => undefined, () => undefined);
    ledgerLocks.set(volumeId, settled);
    try { return await pending; }
    finally { if (ledgerLocks.get(volumeId) === settled) ledgerLocks.delete(volumeId); }
}

export async function readVolumeLedger(root: any): Promise<any | null> {
    try {
        const dir = await root.getDirectoryHandle(DATA_ROOT_LIBRARY_DIR, { create: false });
        const file = await (await dir.getFileHandle(VOLUME_LEDGER, { create: false })).getFile();
        const value = JSON.parse(await file.text());
        if (!value || typeof value !== "object") throw new Error("Invalid volume ledger.");
        if (value.version !== undefined && value.version !== 1) throw new Error("Unsupported volume ledger version; it was not overwritten.");
        return value;
    } catch (error: any) {
        if (error && (error.name === "NotFoundError" || String(error.message || error).includes("NotFoundError"))) return null;
        throw error;
    }
}

export async function writeVolumeLedger(root: any, value: any): Promise<void> {
    const dir = await root.getDirectoryHandle(DATA_ROOT_LIBRARY_DIR, { create: true });
    const tmp = VOLUME_LEDGER + ".tmp";
    const text = JSON.stringify(value) + "\n";
    await writeText(dir, tmp, text);
    const tmpHandle = await dir.getFileHandle(tmp, { create: false });
    if (typeof tmpHandle.move === "function") { await tmpHandle.move(VOLUME_LEDGER); return; }
    await writeText(dir, VOLUME_LEDGER, text);
    try { await dir.removeEntry(tmp); } catch (_) { /* already gone */ }
}
