// Multi-drive duplicate planning and explicit, verify-before-delete cleanup.
// Index files are only redundant when their content hashes match; gallery archives
// are grouped by site:id. No automatic deletion occurs in this module.

import { DATA_ROOT_LIBRARY_DIR, DATA_ROOT_THUMBS_DIR, readVolumeLedger, RegisteredVolume, volumeStates, volumeRootById, VOLUME_LEDGER, VOLUME_MARKER, withVolumeLock, writeVolumeLedger } from "./volumeManager";
import { isCatalogIndexFileName } from "./fullCatalogExport";

export type VolumeAssetKind = "archive" | "slice" | "sample" | "thumb";
export interface VolumeAsset { volumeId: string; kind: VolumeAssetKind; key: string; relPath: string; bytes: number; format?: string; site?: string; queryKey?: string; range?: string; sha256?: string; savedAt?: number; }
export interface DuplicateGroup { key: string; kind: VolumeAssetKind; copies: VolumeAsset[]; }
export interface VolumeLedger { version: 1; volumeId: string; slices: VolumeAsset[]; samples: VolumeAsset[]; archives: VolumeAsset[]; thumbs: VolumeAsset[]; }
export interface CleanupResult { deleted: number; bytes: number; skipped: number; errors: string[]; }

export function safeRelativePath(raw: unknown): string | null {
    if (typeof raw !== "string") return null;
    if (raw !== raw.trim()) return null;
    const value = raw.replace(/\\/g, "/");
    if (!value || value.length > 4096 || value.indexOf("\u0000") !== -1 || value.startsWith("/") || /^[a-z]:/i.test(value)) return null;
    const parts = value.split("/");
    if (parts.some((part) => !part || part === "." || part === ".." || /[<>:"|?*\u0000-\u001f]/.test(part) || /[. ]$/.test(part))) return null;
    if (parts[0] === VOLUME_MARKER || parts[parts.length - 1] === VOLUME_LEDGER || parts[parts.length - 1] === VOLUME_LEDGER + ".tmp") return null;
    return parts.join("/");
}

function number(value: any): number { return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0; }
function text(value: any): string { return typeof value === "string" ? value.trim() : ""; }

function asset(raw: any, volumeId: string, kind: VolumeAssetKind): VolumeAsset | null {
    if (!raw || typeof raw !== "object" || (raw.volumeId && raw.volumeId !== volumeId)) return null;
    const relPath = safeRelativePath(raw.relPath || raw.path);
    if (!relPath) return null;
    const key = kind === "slice" && text(raw.site) && text(raw.queryKey || raw.sliceId) ? text(raw.site) + "\u0000" + text(raw.queryKey || raw.sliceId) : text(raw.key) || (kind === "slice" ? text(raw.site) + "\u0000" + text(raw.queryKey || raw.sliceId) : "");
    if (!key) return null;
    const out: VolumeAsset = { volumeId, kind, key, relPath, bytes: number(raw.bytes), savedAt: number(raw.savedAt || raw.updatedAt) };
    if (text(raw.format)) out.format = text(raw.format);
    if (text(raw.site)) out.site = text(raw.site);
    if (text(raw.queryKey || (kind === "slice" ? raw.sliceId : ""))) out.queryKey = text(raw.queryKey || (kind === "slice" ? raw.sliceId : ""));
    if (kind === "slice" && key.indexOf("\u0000") !== -1) { const parts = key.split("\u0000"); if (!out.site) out.site = parts[0]; if (!out.queryKey) out.queryKey = parts[1]; }
    if (text(raw.range)) out.range = text(raw.range);
    if (/^[a-f0-9]{64}$/i.test(text(raw.sha256))) out.sha256 = text(raw.sha256).toLowerCase();
    return out;
}

function emptyLedger(volumeId: string): VolumeLedger { return { version: 1, volumeId, slices: [], samples: [], archives: [], thumbs: [] }; }

function normalizeLedger(raw: any, volumeId: string): VolumeLedger {
    const out = emptyLedger(volumeId);
    if (!raw || typeof raw !== "object" || (raw.volumeId && raw.volumeId !== volumeId)) return out;
    for (const kind of ["slice", "sample", "archive", "thumb"] as VolumeAssetKind[]) {
        const field = kind === "slice" ? "slices" : kind === "sample" ? "samples" : kind === "archive" ? "archives" : "thumbs";
        if (Array.isArray(raw[field])) out[field] = raw[field].map((row: any) => asset(row, volumeId, kind)).filter((row: VolumeAsset | null): row is VolumeAsset => row !== null);
    }
    return out;
}

function fieldFor(kind: VolumeAssetKind): "slices" | "samples" | "archives" | "thumbs" { return kind === "slice" ? "slices" : kind === "sample" ? "samples" : kind === "archive" ? "archives" : "thumbs"; }

function uniqueAssets(list: VolumeAsset[]): VolumeAsset[] {
    const seen = new Set<string>();
    return list.filter((row) => {
        const key = row.volumeId + "\u0000" + row.kind + "\u0000" + (row.kind === "slice" || row.kind === "thumb" ? "" : row.key + "\u0000") + row.relPath;
        if (seen.has(key)) return false; seen.add(key); return true;
    });
}

async function fileAt(root: any, relPath: string, create: boolean = false): Promise<{ dir: any; name: string; handle: any }> {
    const safe = safeRelativePath(relPath);
    if (!safe) throw new Error("Unsafe volume path refused.");
    const parts = safe.split("/");
    let dir = root;
    for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i], { create });
    const name = parts[parts.length - 1];
    return { dir, name, handle: await dir.getFileHandle(name, { create }) };
}

async function fileExists(root: any, relPath: string): Promise<boolean> {
    try { await fileAt(root, relPath); return true; } catch (_) { return false; }
}

export async function verifyVolumeFile(root: any, relPath: string): Promise<File | null> {
    try {
        const target = await fileAt(root, relPath);
        const file = await target.handle.getFile();
        if (!file || typeof file.size !== "number" || file.size <= 0) return null;
        if (typeof file.slice === "function") {
            const first = file.slice(0, 1);
            if (typeof first.arrayBuffer === "function") { if ((await first.arrayBuffer()).byteLength === 0) return null; }
            else if (typeof first.text === "function") { if ((await first.text()).length === 0) return null; }
        } else if (file.size <= 1024 * 1024 && typeof file.text === "function") { await file.text(); }
        return file;
    } catch (_) { return null; }
}

async function hashFile(file: File): Promise<string | null> {
    try {
        if (typeof crypto === "undefined" || !crypto.subtle || typeof crypto.subtle.digest !== "function") return null;
        if (typeof file.arrayBuffer === "function") {
            const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
            return Array.from(new Uint8Array(hash)).map((n) => n.toString(16).padStart(2, "0")).join("");
        }
        if (typeof file.text === "function") {
            const bytes = new TextEncoder().encode(await file.text());
            const hash = await crypto.subtle.digest("SHA-256", bytes);
            return Array.from(new Uint8Array(hash)).map((n) => n.toString(16).padStart(2, "0")).join("");
        }
    } catch (_) { /* no trustworthy hash */ }
    return null;
}

function rangeBounds(raw?: string): [number, number] | null {
    const match = /^(\d+)\s*[-–]\s*(\d+)$/.exec(text(raw));
    if (!match) return null;
    const a = Number(match[1]); const b = Number(match[2]);
    return a > 0 && b >= a ? [a, b] : null;
}

export function sampleRangeCovers(keeper: string | undefined, redundant: string | undefined): boolean {
    if (keeper === redundant && !!keeper) return true;
    const a = rangeBounds(keeper); const b = rangeBounds(redundant);
    return !!a && !!b && a[0] <= b[0] && a[1] >= b[1];
}

function sameIdentity(a: VolumeAsset, b: VolumeAsset): boolean {
    if (a.kind !== b.kind || a.volumeId === b.volumeId) return false;
    if (a.kind === "slice") {
        if (a.site && b.site && a.site !== b.site) return false;
        if (a.queryKey && b.queryKey && a.queryKey !== b.queryKey) return false;
        if (a.key !== b.key && !(a.site && b.site && a.site === b.site && a.queryKey && b.queryKey && a.queryKey === b.queryKey)) return false;
        if (a.bytes && b.bytes && a.bytes !== b.bytes) return false;
        return !!a.sha256 && !!b.sha256 && a.sha256 === b.sha256;
    }
    if (a.kind === "sample") return a.key === b.key && !!a.range && !!b.range && (sampleRangeCovers(a.range, b.range) || sampleRangeCovers(b.range, a.range));
    if (a.kind === "thumb") return a.key === b.key && (!a.bytes || !b.bytes || a.bytes === b.bytes);
    return a.key === b.key;
}

export function findDuplicateGroups(assets: VolumeAsset[]): DuplicateGroup[] {
    const unique = uniqueAssets(assets);
    const groups: DuplicateGroup[] = [];
    for (const row of unique) {
        let group = groups.find((candidate) => candidate.copies.some((copy) => sameIdentity(copy, row)));
        if (!group) { group = { key: row.key, kind: row.kind, copies: [] }; groups.push(group); }
        group.copies.push(row);
    }
    return groups.filter((group) => new Set(group.copies.map((row) => row.volumeId)).size > 1);
}

export function canKeep(group: DuplicateGroup, keepId: string, candidate: VolumeAsset): boolean {
    if (candidate.volumeId === keepId) return false;
    return group.copies.some((keeper) => keeper.volumeId === keepId && (group.kind !== "sample" || sampleRangeCovers(keeper.range, candidate.range)) && sameIdentity(keeper, candidate));
}

export function redundantCopies(groups: DuplicateGroup[], keepId: string): VolumeAsset[] {
    const rows: VolumeAsset[] = [];
    for (const group of groups) for (const candidate of group.copies) if (canKeep(group, keepId, candidate)) rows.push(candidate);
    return uniqueAssets(rows);
}

async function discoverDirectory(root: any, volumeId: string, kind: "slice" | "thumb"): Promise<VolumeAsset[]> {
    const out: VolumeAsset[] = [];
    try {
        const dir = await root.getDirectoryHandle(kind === "slice" ? DATA_ROOT_LIBRARY_DIR : DATA_ROOT_THUMBS_DIR, { create: false });
        const names: string[] = [];
        if (typeof dir.keys !== "function") return out;
        for await (const name of dir.keys()) names.push(name);
        for (const name of names) {
            if (kind === "slice" ? !isCatalogIndexFileName(name) : !/^[a-f0-9]{64}$/i.test(name)) continue;
            try {
                const file = await (await dir.getFileHandle(name)).getFile();
                if (!file || file.size <= 0) continue;
                if (kind === "slice") {
                    const head = typeof file.slice === "function" ? await file.slice(0, 65536).text() : await file.text();
                    const meta = JSON.parse(head.split("\n")[0])._meta;
                    if (!meta || !meta.site || meta.delta === true) continue;
                    const site = String(meta.site); const queryKey = typeof meta.queryKey === "string" ? meta.queryKey : (meta.slice && meta.slice.queryKey ? String(meta.slice.queryKey) : "all");
                    out.push({ volumeId, kind, key: site + "\u0000" + queryKey, site, queryKey, relPath: DATA_ROOT_LIBRARY_DIR + "/" + name, bytes: file.size, savedAt: 0 });
                } else out.push({ volumeId, kind, key: name, relPath: DATA_ROOT_THUMBS_DIR + "/" + name, bytes: file.size });
            } catch (_) { /* one unreadable file does not abort a scan */ }
        }
    } catch (_) { /* absent directory / unplugged drive */ }
    return out;
}

export async function scanVolumeDuplicates(volumes?: RegisteredVolume[]): Promise<{ assets: VolumeAsset[]; groups: DuplicateGroup[] }> {
    const live = await volumeStates();
    const states = volumes ? volumes.map((volume) => ({ volume, state: live.find((v) => v.volumeId === volume.volumeId) })) : live.map((state) => ({ volume: state, state }));
    const all: VolumeAsset[] = [];
    for (const entry of states) {
        if (!entry.state || entry.state.status !== "online") continue;
        const root = entry.volume.handle;
        let raw: any = null; try { raw = await readVolumeLedger(root); } catch (_) { /* malformed ledger: discover indexes/thumbs, never overwrite */ }
        const ledger = normalizeLedger(raw, entry.volume.volumeId);
        for (const row of [...ledger.archives, ...ledger.slices, ...ledger.samples, ...ledger.thumbs]) {
            const file = await verifyVolumeFile(root, row.relPath);
            if (file) { row.bytes = file.size; all.push(row); }
        }
        all.push(...await discoverDirectory(root, entry.volume.volumeId, "slice"));
        all.push(...await discoverDirectory(root, entry.volume.volumeId, "thumb"));
    }
    // For indexes sharing site/query and size, compute content hashes before offering
    // deletion. This avoids treating distinct snapshots as redundant merely because
    // their filenames happen to match. Archives are never hashed in bulk.
    const indexBuckets = new Map<string, VolumeAsset[]>();
    for (const row of all.filter((a) => a.kind === "slice")) {
        const key = row.site + "\u0000" + (row.queryKey || row.key) + "\u0000" + row.bytes;
        const list = indexBuckets.get(key) || []; list.push(row); indexBuckets.set(key, list);
    }
    for (const bucket of Array.from(indexBuckets.values())) {
        if (new Set(bucket.map((row) => row.volumeId)).size < 2) continue;
        for (const row of bucket) {
            if (row.sha256) continue;
            const state = states.find((item) => item.volume.volumeId === row.volumeId);
            if (!state) continue;
            const file = await verifyVolumeFile(state.volume.handle, row.relPath);
            if (file) { const hash = await hashFile(file); if (hash) row.sha256 = hash; }
        }
    }
    const unique = uniqueAssets(all);
    return { assets: unique, groups: findDuplicateGroups(unique) };
}

async function mutateLedger(root: any, volumeId: string, action: (ledger: VolumeLedger) => void): Promise<void> {
    await withVolumeLock(volumeId, async () => {
        const ledger = normalizeLedger(await readVolumeLedger(root), volumeId);
        action(ledger);
        await writeVolumeLedger(root, ledger);
    });
}

export async function recordVolumeAsset(root: any, volumeId: string, row: Omit<VolumeAsset, "volumeId">): Promise<void> {
    if (volumeId === "opfs") return;
    const clean = asset(row, volumeId, row.kind);
    if (!clean) return;
    await mutateLedger(root, volumeId, (ledger) => {
        const list = ledger[fieldFor(clean.kind)];
        const previous = list.findIndex((item) => item.key === clean.key && item.relPath === clean.relPath);
        if (previous >= 0) list[previous] = clean; else list.push(clean);
    });
}

export async function recordArchiveForRoot(root: any, key: string, relPath: string, bytes: number, format: string): Promise<void> {
    try {
        const handle = await root.getFileHandle(VOLUME_MARKER, { create: false });
        const marker = JSON.parse(await (await handle.getFile()).text());
        if (!marker || !marker.volumeId) return;
        await recordVolumeAsset(root, marker.volumeId, { kind: "archive", key, relPath, bytes, format, savedAt: Date.now() });
    } catch (_) { /* artifact was saved; ledger failure must never trigger a second browser download */ }
}

async function removeLedgerEntry(root: any, row: VolumeAsset): Promise<void> {
    try { await mutateLedger(root, row.volumeId, (ledger) => { ledger[fieldFor(row.kind)] = ledger[fieldFor(row.kind)].filter((item) => item.relPath !== row.relPath); }); } catch (_) { /* file already removed; next scan rechecks */ }
}

export async function cleanDuplicates(groups: DuplicateGroup[], keepId: string): Promise<CleanupResult> {
    const out: CleanupResult = { deleted: 0, bytes: 0, skipped: 0, errors: [] };
    const plan = redundantCopies(groups, keepId);
    for (const row of plan) {
        try {
            const group = groups.find((g) => g.kind === row.kind && g.copies.some((copy) => copy.volumeId === row.volumeId && copy.relPath === row.relPath));
            if (!group) { out.skipped++; continue; }
            const keeper = group.copies.find((copy) => copy.volumeId === keepId && (row.kind !== "sample" || sampleRangeCovers(copy.range, row.range)) && sameIdentity(copy, row));
            if (!keeper) { out.skipped++; continue; }
            const target = await volumeRootById(keepId); const source = await volumeRootById(row.volumeId);
            if (!target || !source) { out.skipped++; continue; }
            const kept = await verifyVolumeFile(target, keeper.relPath);
            const redundant = await verifyVolumeFile(source, row.relPath);
            if (!kept || !redundant) { out.skipped++; continue; }
            if (row.kind === "slice" || row.kind === "thumb") {
                if (kept.size !== redundant.size) { out.skipped++; continue; }
                const [a, b] = await Promise.all([hashFile(kept), hashFile(redundant)]);
                if (!a || !b || a !== b) { out.skipped++; continue; }
            }
            const path = await fileAt(source, row.relPath);
            await path.dir.removeEntry(path.name);
            await removeLedgerEntry(source, row);
            out.deleted++; out.bytes += redundant.size;
        } catch (error: any) { out.skipped++; out.errors.push(error && error.message ? error.message : String(error)); }
    }
    return out;
}

async function writeFile(dir: any, name: string, file: File): Promise<void> {
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    try { await writable.write(file); } finally { await writable.close(); }
}

/** Copy a unique item into a destination volume, then verify size before removing source. */
export async function moveUniqueAsset(row: VolumeAsset, targetId: string): Promise<CleanupResult> {
    const out: CleanupResult = { deleted: 0, bytes: 0, skipped: 0, errors: [] };
    if (row.volumeId === targetId) { out.skipped++; return out; }
    const source = await volumeRootById(row.volumeId); const target = await volumeRootById(targetId);
    const targetState = (await volumeStates()).find((volume) => volume.volumeId === targetId);
    if (!source || !target || !targetState || !targetState.writable) { out.skipped++; return out; }
    const original = await verifyVolumeFile(source, row.relPath);
    if (!original) { out.skipped++; return out; }
    if (await fileExists(target, row.relPath)) { out.skipped++; return out; }
    const rel = safeRelativePath(row.relPath);
    if (!rel) { out.skipped++; return out; }
    const parts = rel.split("/"); const name = parts[parts.length - 1]; const tmp = name + ".nhdw-copy.tmp";
    let dir: any = target;
    try { await withVolumeLock(targetId, async () => {
        if (await fileExists(target, rel)) { out.skipped++; return; }
        for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i], { create: true });
        try {
            await writeFile(dir, tmp, original);
            const staged = await (await dir.getFileHandle(tmp)).getFile();
            if (staged.size !== original.size) throw new Error("The copied file size did not match; source kept.");
            if (await fileExists(target, rel)) throw new Error("The destination appeared while copying; source kept.");
            const tempHandle = await dir.getFileHandle(tmp);
            if (typeof tempHandle.move === "function") await tempHandle.move(name);
            else await writeFile(dir, name, original);
            const kept = await verifyVolumeFile(target, rel);
            if (!kept || kept.size !== original.size) throw new Error("The destination could not be verified; source kept.");
            try { await dir.removeEntry(tmp); } catch (_) { /* move already removed it */ }
            const ledger = normalizeLedger(await readVolumeLedger(target), targetId);
            const copied = asset(Object.assign({}, row, { volumeId: targetId }), targetId, row.kind);
            if (copied) {
                const list = ledger[fieldFor(row.kind)];
                const at = list.findIndex((item) => item.key === copied.key && item.relPath === copied.relPath);
                if (at >= 0) list[at] = copied; else list.push(copied);
                await writeVolumeLedger(target, ledger);
            }
            const sourcePath = await fileAt(source, rel);
            await sourcePath.dir.removeEntry(sourcePath.name);
            await removeLedgerEntry(source, row);
            out.deleted++; out.bytes += original.size;
        } catch (error: any) {
            try { await dir.removeEntry(tmp); } catch (_) { /* absent */ }
            out.skipped++; out.errors.push(error && error.message ? error.message : String(error));
        }
    }); } catch (error: any) { out.skipped++; out.errors.push(error && error.message ? error.message : String(error)); }
    return out;
}
