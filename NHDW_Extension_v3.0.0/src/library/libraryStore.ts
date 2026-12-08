// OPFS persistence for imported library indexes (INDEXER_PLAN.md §8.1): the
// index never goes into chrome.storage.local — that store has a ~10 MB cap
// and the manifest (deliberately) has no unlimitedStorage yet. One file per
// source slug, named by that slug: a re-import replaces the file wholesale
// (per-source snapshot policy, §2 merge rules).
//
// Data root (§7.1, phase 4b): when a folder is chosen AND currently granted,
// these files live in <root>/library instead of OPFS; without a usable data
// root everything falls back to OPFS unchanged. All writes go through
// libraryDirectory(), so the routing decision is made once.
//
// Browser-only module (Origin Private File System / File System Access).
// Every failure is a named Error the UI can print in words, per house style.

import { DATA_ROOT_LIBRARY_DIR, resolveRootDir } from "./dataRoot";
import {
    fullCatalogFileNameForSite,
    isCatalogIndexFileName,
    vecsCatalogFileNameForSite,
} from "./fullCatalogExport";

const LIBRARY_DIR = "library";

function storageRoot(): FileSystemDirectoryHandle {
    const navAny = navigator as any;
    if (!navAny || !navAny.storage || typeof navAny.storage.getDirectory !== "function") {
        throw new Error("This browser has no OPFS root; imported indexes cannot be stored.");
    }
    return navAny.storage.getDirectory();
}

function fileNameForSite(site: string): string {
    const slug = site.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!slug) throw new Error('Source slug "' + site + '" cannot name an index file.');
    return slug + ".jsonl";
}

async function libraryDirectory(): Promise<FileSystemDirectoryHandle> {
    const root = await resolveRootDir(DATA_ROOT_LIBRARY_DIR);
    if (root) return root;
    const opfs = await storageRoot();
    return opfs.getDirectoryHandle(LIBRARY_DIR, { create: true });
}

/** Persist one source's index text. Replaces any previous file for the slug. */
export async function saveIndexFile(site: string, text: string): Promise<void> {
    const dir = await libraryDirectory();
    const handle = await dir.getFileHandle(fileNameForSite(site), { create: true });
    // createWritable postdates the DOM lib this build compiles against.
    const writable = await (handle as any).createWritable();
    try {
        await writable.write(text);
    } finally {
        await writable.close();
    }
}

/** All persisted indexes, best-effort order (slug asc). */
export async function loadAllIndexes(): Promise<{ site: string; text: string }[]> {
    const dir = await libraryDirectory();
    const out: { site: string; text: string }[] = [];
    // async iterator support varies; wrap defensively and degrade to empty.
    let names: string[] = [];
    try {
        for await (const name of (dir as any).keys()) names.push(name);
    } catch (_) {
        return out;
    }
    names.sort();
    for (const name of names) {
        if (!isCatalogIndexFileName(name)) continue;
        try {
            const handle = await dir.getFileHandle(name);
            const file = await handle.getFile();
            const text = await file.text();
            out.push({ site: name.replace(/\.jsonl$/i, ""), text });
        } catch (_) {
            // A single unreadable file must not kill the whole library load.
        }
    }
    return out;
}

/**
 * Persist <root>/library/<site>.full.jsonl via stage-then-promote:
 * writes <site>.full.jsonl.tmp first, then atomically moves -> <site>.full.jsonl
 * when FileSystemFileHandle.move() is available, or promotes through a
 * swap-backed createWritable() and deletes the .tmp staging file.
 */
export async function saveFullCatalogFile(site: string, text: string): Promise<string> {
    const dir = await libraryDirectory();
    const targetName = fullCatalogFileNameForSite(site);
    const tmpName = targetName + ".tmp";
    const tmpHandle = await dir.getFileHandle(tmpName, { create: true });
    const tmpWritable = await (tmpHandle as any).createWritable();
    try {
        await tmpWritable.write(text);
    } finally {
        await tmpWritable.close();
    }

    if (typeof (tmpHandle as any).move === "function") {
        await (tmpHandle as any).move(targetName);
        return targetName;
    }

    const finalHandle = await dir.getFileHandle(targetName, { create: true });
    const finalWritable = await (finalHandle as any).createWritable();
    try {
        await finalWritable.write(text);
    } finally {
        await finalWritable.close();
    }
    try {
        await dir.removeEntry(tmpName);
    } catch (_) { /* best-effort cleanup */ }
    return targetName;
}

/** True when <root>/library/<site>.full.jsonl already exists (for auto-refresh on index updates). */
export async function hasFullCatalogFile(site: string): Promise<boolean> {
    const dir = await libraryDirectory();
    try {
        await dir.getFileHandle(fullCatalogFileNameForSite(site));
        return true;
    } catch (_) {
        return false;
    }
}

/** Remove one source's index file (and any companion .full.jsonl / .vecs.jsonl / .tmp). Returns whether a file was removed. */
export async function deleteIndexFile(site: string): Promise<boolean> {
    const dir = await libraryDirectory();
    const indexName = fileNameForSite(site);
    const fullName = fullCatalogFileNameForSite(site);
    const vecsName = vecsCatalogFileNameForSite(site);
    let removed = false;
    try {
        await dir.removeEntry(indexName);
        removed = true;
    } catch (_) {
        removed = false;
    }
    for (const extra of [
        indexName + ".tmp",
        fullName,
        fullName + ".tmp",
        vecsName,
        vecsName + ".tmp",
    ]) {
        try { await dir.removeEntry(extra); } catch (_) { /* optional companion / staging */ }
    }
    return removed;
}

/** Bytes used by the library directory (for the Settings readout). Best-effort. */
export async function libraryUsageEstimate(): Promise<{ usage: number; quota: number } | null> {
    try {
        const navAny = navigator as any;
        if (!navAny || !navAny.storage || typeof navAny.storage.estimate !== "function") return null;
        const est = await navAny.storage.estimate();
        return { usage: est.usage || 0, quota: est.quota || 0 };
    } catch (_) {
        return null;
    }
}
