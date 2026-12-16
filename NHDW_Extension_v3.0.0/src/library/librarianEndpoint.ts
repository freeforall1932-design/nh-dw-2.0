import { FetchLike, normalizeLibrarianToken } from "./translatorEndpoint";
import { readWebUiBlob, readWebUiJson, webUiRequest } from "./webUiApi";

export interface LibrarianItem {
    key: string;
    title: string;
    tags: string[];
    thumb: string;
    nsfw: string;
    hasTranslation: boolean;
}

export interface LibrarianSearchResult {
    count: number;
    items: LibrarianItem[];
}

export interface LibrarianSearchOptions {
    q?: string;
    tag?: string;
    nsfw?: string;
    token?: string;
    timeoutMs?: number;
}

function normalizeItem(raw: any): LibrarianItem | null {
    if (!raw || typeof raw !== "object" || typeof raw.key !== "string" || !raw.key.trim()) return null;
    return {
        key: raw.key.trim(),
        title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : raw.key.trim(),
        tags: Array.isArray(raw.tags) ? raw.tags.filter((tag: any) => typeof tag === "string" && tag.trim()).map((tag: string) => tag.trim()) : [],
        thumb: typeof raw.thumb === "string" ? raw.thumb.trim() : "",
        nsfw: typeof raw.nsfw === "string" ? raw.nsfw.trim() : "",
        hasTranslation: raw.has_translation === true || raw.hasTranslation === true,
    };
}

export async function searchLibrarian(base: string, options: LibrarianSearchOptions = {}, fetchImpl?: FetchLike): Promise<LibrarianSearchResult> {
    const token = normalizeLibrarianToken(options.token);
    const response = await webUiRequest(base, "library/search", {
        label: "Librarian", token, timeoutMs: options.timeoutMs || 15000, fetchImpl,
        query: { q: options.q || "", tag: options.tag || "", nsfw: options.nsfw || "" },
    });
    const data = await readWebUiJson(response, "Librarian", token);
    const rawItems = Array.isArray(data.items) ? data.items : (data.items && typeof data.items === "object" ? Object.keys(data.items).map((key) => Object.assign({ key }, data.items[key])) : []);
    const items = rawItems.map(normalizeItem).filter((item: LibrarianItem | null): item is LibrarianItem => item !== null);
    return { count: typeof data.count === "number" && Number.isFinite(data.count) ? Math.max(0, data.count) : items.length, items };
}

/** Current servers accept exact nested keys; older servers only handled a flat name or directory. */
function thumbCandidates(item: Pick<LibrarianItem, "key" | "thumb">): string[] {
    const exact: string[] = []; const legacy: string[] = [];
    for (const value of [item.thumb, item.key]) {
        if (typeof value !== "string") continue;
        const raw = value.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        const parts = raw.split("/");
        if (!raw || parts.some((part) => !part || part === "." || part === "..") || /^[a-z]:/i.test(raw) || /[\u0000-\u001f\u007f]/.test(raw)) continue;
        exact.push(raw);
        const leaf = parts[parts.length - 1];
        if (parts.length > 1) {
            if (/^thumb(?:\.[^.]*)?$/i.test(leaf)) legacy.push(parts[parts.length - 2]);
            else legacy.push(leaf, parts[parts.length - 2]);
        }
    }
    return Array.from(new Set(exact.concat(legacy)));
}

export function librarianThumbKey(item: Pick<LibrarianItem, "key" | "thumb">): string { return thumbCandidates(item)[0] || ""; }

export async function fetchLibrarianThumbnail(base: string, item: Pick<LibrarianItem, "key" | "thumb">, token: string = "", fetchImpl?: FetchLike): Promise<Blob> {
    const keys = thumbCandidates(item);
    if (!keys.length) throw new Error("This Librarian item has no thumbnail key.");
    const cleanToken = normalizeLibrarianToken(token);
    let last: any = null;
    for (const key of keys) {
        const response = await webUiRequest(base, "library/thumb", {
            label: "Librarian", token: cleanToken, timeoutMs: 15000, fetchImpl,
            query: { key }, headers: { Accept: "image/*" },
        });
        if (response.status === 404) {
            try { await readWebUiBlob(response, "Librarian", cleanToken); } catch (_) { /* release body/timer; try the next supported key */ }
            const needsDecode = /[^\x21-\x7e]/.test(key) || encodeURIComponent(key) !== key;
            last = new Error(needsDecode ? "Librarian could not find this thumbnail. Check the index path; older Web UIs may not decode spaces or Unicode in thumbnail keys. Update that Web UI or use a flat ASCII filename." : "Librarian could not find this thumbnail. Check the thumbnail path in its index.");
            continue;
        }
        return readWebUiBlob(response, "Librarian", cleanToken);
    }
    throw last || new Error("Librarian could not find this thumbnail.");
}
