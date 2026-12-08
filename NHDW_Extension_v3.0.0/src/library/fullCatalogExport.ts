// Companion full-metadata catalog export (<root>/library/<site>.full.jsonl).
//
// Additive sidecar requested by the koboldcpp librarian (library-app/librarian.py)
// for hybrid search (exact author/genre/status filters + /v1/embeddings text
// vectors over title + tags + description + VLM local cover lookup).
//
// Rules:
//  * Existing positional <root>/library/<site>.jsonl stays 100% unchanged.
//  * Line 1: {"_meta":{"schema":1,"kind":"full","site":"<site>","count":N}}
//  * Entry lines: one JSON object per gallery with `key === "<site>:<id>"`
//    matching <root>/library/visual-tags/<site>.jsonl.
//  * Pure module — no chrome.*, no DOM, no fs — shared by library.html and
//    Node tests / CLI tools.

import { IndexFormatError, IndexTag, ParsedIndex, ROW } from "./indexFormat";
import { thumbUrlFor } from "./sendQueue";
import { thumbKeyFor } from "./thumbLru";
import { getSourceForSite } from "../sources";
import { composeGalleryKey, normalizeSite } from "../utils/siteKeys";

export const FULL_CATALOG_SCHEMA = 1;
export const FULL_CATALOG_KIND = "full";
export const VECS_CATALOG_KIND = "vecs";

export type CatalogWorkStatus = "ongoing" | "completed" | "unknown";

export interface FullCatalogMeta {
    schema: number;
    kind: "full";
    site: string;
    count: number;
}

export interface FullCatalogEntry {
    key: string;
    id: string;
    media_id: string;
    title: string;
    authors: string[];
    genres: string[];
    tags: string[];
    description: string;
    status: CatalogWorkStatus;
    pages: number;
    uploaded: number;
    thumb_ext: string;
    source_url: string;
    thumb_path?: string;
}

export interface FullCatalogEnrichment {
    authors?: string[];
    categories?: string[];
    genres?: string[];
    description?: string;
    status?: string;
    sourceUrl?: string;
    coverUrl?: string;
    thumbPath?: string;
}

export interface BuildFullCatalogOptions {
    enrichments?: Record<string, FullCatalogEnrichment>;
    sha256Hex?: (input: string) => Promise<string> | string;
}

export const GENRE_TAG_SET: ReadonlySet<string> = new Set([
    "doujinshi",
    "manga",
    "artist cg",
    "game cg",
    "western",
    "non-h",
    "imageset",
    "anthology",
    "webtoon",
    "4-koma",
    "full color",
    "uncensored",
    "romance",
    "vanilla",
    "wholesome",
    "comedy",
    "fantasy",
    "sci-fi",
    "horror",
    "mystery",
    "action",
    "adventure",
    "drama",
    "slice of life",
    "supernatural",
    "historical",
    "school life",
    "sports",
    "isekai",
    "harem",
    "yuri",
    "yaoi",
    "shoujo ai",
    "shounen ai",
    "ecchi",
]);

function siteFileSlug(site: string): string {
    const slug = String(site || "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!slug) throw new Error('Source slug "' + site + '" cannot name a full catalog file.');
    return slug;
}

export function fullCatalogFileNameForSite(site: string): string {
    return siteFileSlug(site) + ".full.jsonl";
}

export function vecsCatalogFileNameForSite(site: string): string {
    return siteFileSlug(site) + ".vecs.jsonl";
}

export function isFullCatalogFileName(fileName: string): boolean {
    return /\.full\.jsonl$/i.test(String(fileName || ""));
}

export function isVecsCatalogFileName(fileName: string): boolean {
    return /\.vecs\.jsonl$/i.test(String(fileName || ""));
}

export function isLibrarianCompanionFileName(fileName: string): boolean {
    return isFullCatalogFileName(fileName) || isVecsCatalogFileName(fileName);
}

/**
 * True only for primary compact <site>.jsonl catalog files inside <root>/library/:
 *  - <site>.jsonl      -> true  (parsed by library.html / export-full.js)
 *  - <site>.full.jsonl -> false (skipped; exported companion for librarian.py)
 *  - <site>.vecs.jsonl -> false (skipped; librarian.py text-vector cache)
 *  - *.tmp             -> false (skipped; stage-then-promote temp files)
 */
export function isCatalogIndexFileName(fileName: string): boolean {
    const name = String(fileName || "");
    if (!name || /\.tmp$/i.test(name) || !/\.jsonl$/i.test(name)) return false;
    if (isLibrarianCompanionFileName(name)) return false;
    return true;
}

function pushDeduped(list: string[], seen: Set<string>, raw: string | null | undefined): void {
    if (typeof raw !== "string") return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const folded = trimmed.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(folded)) return;
    seen.add(folded);
    list.push(trimmed);
}

function normalizeGenreCandidate(raw: string): string {
    return raw.trim().toLowerCase().replace(/^(?:female|male):/, "").replace(/\s+/g, " ");
}

function normalizeWorkStatus(raw: string | null | undefined): CatalogWorkStatus | null {
    if (typeof raw !== "string") return null;
    const folded = raw.trim().toLowerCase();
    if (folded === "ongoing" || folded === "incomplete" || folded === "in progress") return "ongoing";
    if (folded === "completed" || folded === "complete" || folded === "finished") return "completed";
    if (folded === "unknown") return "unknown";
    return null;
}

export function classifyCatalogTags(
    tagIds: number[],
    tagsById: Map<number, IndexTag>,
    extraCategories?: string[],
    explicitStatus?: string
): {
    authors: string[];
    genres: string[];
    tags: string[];
    status: CatalogWorkStatus;
} {
    const authors: string[] = [];
    const authorsSeen = new Set<string>();
    const genres: string[] = [];
    const genresSeen = new Set<string>();
    const tags: string[] = [];
    const tagsSeen = new Set<string>();

    if (Array.isArray(extraCategories)) {
        for (const cat of extraCategories) {
            pushDeduped(genres, genresSeen, cat);
        }
    }

    let inferredStatus: CatalogWorkStatus = "unknown";
    const resolvedArtists: string[] = [];
    const resolvedGroups: string[] = [];

    for (const tagId of Array.isArray(tagIds) ? tagIds : []) {
        const entry = tagsById.get(tagId);
        if (!entry || typeof entry.n !== "string") continue;
        const name = entry.n.trim();
        if (!name) continue;

        if (entry.ns === "artist") {
            resolvedArtists.push(name);
            continue;
        }
        if (entry.ns === "group") {
            resolvedGroups.push(name);
            continue;
        }

        pushDeduped(tags, tagsSeen, name);

        if (entry.ns === "tag") {
            const genreKey = normalizeGenreCandidate(name);
            if (GENRE_TAG_SET.has(genreKey)) {
                pushDeduped(genres, genresSeen, genreKey);
            }
            if (inferredStatus === "unknown") {
                if (genreKey === "ongoing" || genreKey === "incomplete") {
                    inferredStatus = "ongoing";
                } else if (genreKey === "complete" || genreKey === "completed") {
                    inferredStatus = "completed";
                }
            }
        }
    }

    for (const artist of resolvedArtists) pushDeduped(authors, authorsSeen, artist);
    for (const group of resolvedGroups) pushDeduped(authors, authorsSeen, group);

    const forced = normalizeWorkStatus(explicitStatus);
    const status: CatalogWorkStatus = forced !== null && forced !== "unknown" ? forced : inferredStatus;

    return { authors, genres, tags, status };
}

export function sanitizeRelativeThumbPath(raw: string | null | undefined): string | undefined {
    if (typeof raw !== "string") return undefined;
    const normalized = raw.trim().replace(/\\/g, "/");
    if (!normalized) return undefined;
    if (
        normalized.startsWith("/") ||
        /^[A-Za-z]:/.test(normalized) ||
        /[\u0000-\u001f\u007f]/.test(normalized)
    ) {
        return undefined;
    }
    const parts = normalized.split("/");
    for (const part of parts) {
        if (!part || part === "." || part === "..") return undefined;
    }
    return parts.join("/");
}

export function sourceUrlForGallery(site: string, id: string, overrideUrl?: string): string {
    if (typeof overrideUrl === "string" && overrideUrl.trim() !== "") {
        try {
            const parsed = new URL(overrideUrl.trim());
            if (parsed.protocol === "http:" || parsed.protocol === "https:") {
                return parsed.toString();
            }
        } catch (_) {
            // Fall through to adapter derivation.
        }
    }
    const cleanSite = normalizeSite(site);
    const cleanId = String(id === undefined || id === null ? "" : id).trim();
    if (!cleanId) return "";

    const adapter = getSourceForSite(cleanSite);
    if (adapter && typeof adapter.getGalleryUrl === "function") {
        return adapter.getGalleryUrl(cleanId);
    }

    const enc = encodeURIComponent(cleanId);
    switch (cleanSite) {
        case "nhentai_com":
            return "https://nhentai.com/en/comic/" + enc;
        case "asmhentai":
            return "https://asmhentai.com/g/" + enc + "/";
        case "mrm":
            return "https://myreadingmanga.info/" + enc + "/";
        case "luscious":
            return "https://www.luscious.net/albums/" + enc + "/";
        case "hf":
            return "https://www.hentai-foundry.com/pictures/user/_/" + enc;
        case "ehen":
            return "https://e-hentai.org/g/" + enc + "/";
        case "exhen":
            return "https://exhentai.org/g/" + enc + "/";
        default:
            return "";
    }
}

export async function buildFullCatalogEntriesAsync(
    index: ParsedIndex,
    options: BuildFullCatalogOptions = {}
): Promise<FullCatalogEntry[]> {
    const site = normalizeSite(index.meta.site);
    const enrichments = options.enrichments || {};
    const hasher = options.sha256Hex || thumbKeyFor;
    const out: FullCatalogEntry[] = [];

    for (const row of index.rows) {
        const id = String(row[ROW.ID]);
        const mediaId = String(row[ROW.MEDIA_ID]);
        const title = String(row[ROW.TITLE] || "");
        const pages = row[ROW.PAGES];
        const uploaded = row[ROW.UPLOADED];
        const tagIds = row[ROW.TAG_IDS];
        const rawThumbExt = typeof row[ROW.THUMB_EXT] === "string" ? row[ROW.THUMB_EXT]!.trim() : "";
        const thumbExt = rawThumbExt || (site === "nhentai" ? "jpg" : "");

        const key = composeGalleryKey(site, id);
        const extra = enrichments[key];
        const extraCategories: string[] = [];
        if (extra && Array.isArray(extra.categories)) extraCategories.push(...extra.categories);
        if (extra && Array.isArray(extra.genres)) extraCategories.push(...extra.genres);

        const classified = classifyCatalogTags(tagIds, index.tags, extraCategories, extra?.status);
        if (extra && Array.isArray(extra.authors)) {
            const seen = new Set(classified.authors.map((a) => a.toLowerCase()));
            for (const author of extra.authors) {
                pushDeduped(classified.authors, seen, author);
            }
        }

        const description = extra && typeof extra.description === "string" ? extra.description.trim() : "";
        const sourceUrl = sourceUrlForGallery(site, id, extra?.sourceUrl);

        let thumbPath = sanitizeRelativeThumbPath(extra?.thumbPath);
        if (!thumbPath) {
            const coverUrl =
                (extra && typeof extra.coverUrl === "string" && extra.coverUrl.trim() !== ""
                    ? extra.coverUrl.trim()
                    : null) || thumbUrlFor(site, mediaId, thumbExt || undefined);
            if (coverUrl) {
                try {
                    const hex = await hasher(coverUrl);
                    if (typeof hex === "string" && /^[0-9a-f]{64}$/i.test(hex)) {
                        thumbPath = "thumbs/" + hex.toLowerCase();
                    }
                } catch (_) {
                    // Omit thumb_path rather than failing export if Web Crypto is unavailable.
                }
            }
        }

        const entry: FullCatalogEntry = {
            key,
            id,
            media_id: mediaId,
            title,
            authors: classified.authors,
            genres: classified.genres,
            tags: classified.tags,
            description,
            status: classified.status,
            pages,
            uploaded,
            thumb_ext: thumbExt,
            source_url: sourceUrl,
        };
        if (thumbPath) {
            entry.thumb_path = thumbPath;
        }
        out.push(entry);
    }

    return out;
}

export function serializeFullCatalog(site: string, entries: FullCatalogEntry[]): string {
    const cleanSite = normalizeSite(site);
    const lines: string[] = [];
    lines.push(JSON.stringify({
        _meta: {
            schema: FULL_CATALOG_SCHEMA,
            kind: FULL_CATALOG_KIND,
            site: cleanSite,
            count: entries.length,
        },
    }));
    for (const entry of entries) {
        lines.push(JSON.stringify(entry));
    }
    return lines.join("\n") + "\n";
}

export function parseFullCatalogText(text: string): { meta: FullCatalogMeta; entries: FullCatalogEntry[] } {
    const lines = String(text || "").split(/\r?\n/);
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    if (lines.length === 0) {
        throw new IndexFormatError("full catalog file is empty");
    }

    let headerObj: any;
    try {
        headerObj = JSON.parse(lines[0]);
    } catch (_) {
        throw new IndexFormatError("first line must be valid _meta JSON", 1);
    }
    const meta = headerObj && headerObj._meta;
    if (!meta || typeof meta !== "object") {
        throw new IndexFormatError('first line must carry a "_meta" object', 1);
    }
    if (meta.schema !== FULL_CATALOG_SCHEMA || meta.kind !== FULL_CATALOG_KIND) {
        throw new IndexFormatError('expected _meta { schema: 1, kind: "full" }', 1);
    }
    if (typeof meta.site !== "string" || !meta.site) {
        throw new IndexFormatError("_meta.site must be a non-empty string", 1);
    }

    const entries: FullCatalogEntry[] = [];
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        let row: any;
        try {
            row = JSON.parse(line);
        } catch (_) {
            throw new IndexFormatError("entry line is not valid JSON", i + 1);
        }
        if (!row || typeof row !== "object" || Array.isArray(row)) {
            throw new IndexFormatError("entry line must be a JSON object", i + 1);
        }
        if (typeof row.key !== "string" || !row.key.includes(":")) {
            throw new IndexFormatError('entry requires composite "key" ("<site>:<id>")', i + 1);
        }
        entries.push(row as FullCatalogEntry);
    }

    if (typeof meta.count === "number" && meta.count !== 0 && meta.count !== entries.length) {
        throw new IndexFormatError("_meta.count says " + meta.count + " but file holds " + entries.length + " entries");
    }

    return {
        meta: {
            schema: FULL_CATALOG_SCHEMA,
            kind: FULL_CATALOG_KIND,
            site: meta.site,
            count: entries.length,
        },
        entries,
    };
}
