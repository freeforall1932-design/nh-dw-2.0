// Library index persistence: OPFS fallback or all mounted volumes. Reads union
// by source; writes go to primary (or next online writable volume).

import { DATA_ROOT_LIBRARY_DIR, volumeReadDirectories, volumeWriteDirectory } from "./volumeManager";
import { fullCatalogFileNameForSite, isCatalogIndexFileName, vecsCatalogFileNameForSite } from "./fullCatalogExport";
import { ParsedIndex, parseIndexText, serializeIndex } from "./indexFormat";
import { mergeVolumeIndexes } from "./volumeIndexMerge";

const LIBRARY_DIR = "library";

function fileNameForSite(site: string): string {
    const slug = site.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!slug) throw new Error('Source slug "' + site + '" cannot name an index file.');
    return slug + ".jsonl";
}

async function libraryDirectory(): Promise<any> {
    const chosen = await volumeWriteDirectory(DATA_ROOT_LIBRARY_DIR);
    if (chosen) return chosen.dir;
    throw new Error("This browser has no OPFS root; imported indexes cannot be stored.");
}

export async function saveIndexFile(site: string, text: string): Promise<void> {
    const dir = await libraryDirectory();
    const handle = await dir.getFileHandle(fileNameForSite(site), { create: true });
    const writable = await handle.createWritable();
    try { await writable.write(text); } finally { await writable.close(); }
}

/** Online volume indexes union in memory; OPFS is used only when no volume is online. */
export async function loadAllIndexes(): Promise<{ site: string; text: string; error?: boolean }[]> {
    const dirs = await volumeReadDirectories(DATA_ROOT_LIBRARY_DIR);
    const out: { site: string; text: string; error?: boolean }[] = [];
    const bySite = new Map<string, ParsedIndex[]>(); const rawBySite = new Map<string, string>();
    for (const entry of dirs) {
        let names: string[] = [];
        try { for await (const name of (entry.dir as any).keys()) names.push(name); } catch (_) { continue; }
        names.sort();
        for (const name of names) {
            if (!isCatalogIndexFileName(name)) continue;
            try {
                const file = await (await entry.dir.getFileHandle(name)).getFile();
                const text = await file.text();
                const parsed = parseIndexText(text);
                const list = bySite.get(parsed.meta.site) || []; list.push(parsed); bySite.set(parsed.meta.site, list);
                if (!rawBySite.has(parsed.meta.site)) rawBySite.set(parsed.meta.site, text);
            } catch (_) { out.push({ site: name.replace(/\.jsonl$/i, ""), text: "", error: true }); }
        }
    }
    for (const [site, indexes] of Array.from(bySite.entries())) {
        const merged = mergeVolumeIndexes(indexes);
        if (merged) out.push({ site, text: indexes.length === 1 ? rawBySite.get(site) || "" : serializeIndex(merged) });
    }
    return out.sort((a, b) => a.site.localeCompare(b.site));
}

export async function saveFullCatalogFile(site: string, text: string): Promise<string> {
    const dir = await libraryDirectory(); const targetName = fullCatalogFileNameForSite(site); const tmpName = targetName + ".tmp";
    const tmpHandle = await dir.getFileHandle(tmpName, { create: true }); const tmpWritable = await tmpHandle.createWritable();
    try { await tmpWritable.write(text); } finally { await tmpWritable.close(); }
    if (typeof tmpHandle.move === "function") { await tmpHandle.move(targetName); return targetName; }
    const finalHandle = await dir.getFileHandle(targetName, { create: true }); const finalWritable = await finalHandle.createWritable();
    try { await finalWritable.write(text); } finally { await finalWritable.close(); }
    try { await dir.removeEntry(tmpName); } catch (_) { /* optional staging */ }
    return targetName;
}

export async function hasFullCatalogFile(site: string): Promise<boolean> {
    const dirs = await volumeReadDirectories(DATA_ROOT_LIBRARY_DIR);
    for (const entry of dirs) { try { await entry.dir.getFileHandle(fullCatalogFileNameForSite(site)); return true; } catch (_) { /* next volume */ } }
    return false;
}

/** Explicit source removal; online copies are removed across volumes, offline copies stay untouched. */
export async function deleteIndexFile(site: string): Promise<boolean> {
    const dirs = await volumeReadDirectories(DATA_ROOT_LIBRARY_DIR);
    const indexName = fileNameForSite(site); const fullName = fullCatalogFileNameForSite(site); const vecsName = vecsCatalogFileNameForSite(site);
    let removed = false;
    for (const entry of dirs) {
        try { await entry.dir.removeEntry(indexName); removed = true; } catch (_) { /* absent */ }
        for (const extra of [indexName + ".tmp", fullName, fullName + ".tmp", vecsName, vecsName + ".tmp"]) {
            try { await entry.dir.removeEntry(extra); } catch (_) { /* optional companion */ }
        }
    }
    return removed;
}

/** Browser storage estimate only; mounted drive capacity is reported by the OS. */
export async function libraryUsageEstimate(): Promise<{ usage: number; quota: number } | null> {
    try {
        const nav: any = typeof navigator === "undefined" ? null : navigator;
        if (!nav || !nav.storage || typeof nav.storage.estimate !== "function") return null;
        const est = await nav.storage.estimate(); return { usage: est.usage || 0, quota: est.quota || 0 };
    } catch (_) { return null; }
}
