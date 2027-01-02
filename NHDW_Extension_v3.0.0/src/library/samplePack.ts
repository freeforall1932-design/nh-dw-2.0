// Sample `.pack` core (Phase 8 groundwork; owner spec 2027-01-02):
//
// - **Optional feature.** A pack is only created when the user opts in
//   (Slice Builder toggle, Phase 8 UI). Disabled → no pack, no sample pages
//   on disk; the Librarian Task sample stage simply stays unavailable and
//   cover-only search continues.
// - **Two sliders, 1–1000:** *start page* and *how many pages to save*
//   (long multi-story titles run far past 100 pages). The requested range
//   is clamped to the title's real page count: sliders at max on a title
//   of ≤1000 pages store every page — a **complete download**; any other
//   resolved range is a **partial download**.
// - **A pack is literally the download, constrained by the sliders.** Same
//   store-mode mini-archive file format as a normal download; the sliders
//   only choose which pages of that download are stored. Both partial
//   readers (user Preview and the Librarian sample stage) slice pages out
//   of the same bytes. Storage keeps the plan's sharded layout:
//   `<root>/samples/<site>/<id_shard>/<id>__<start>-<end>.pack`.
// - **Chunked a few pages per load (owner direction).** Pages are stored
//   in chunk files (default `SAMPLE_PACK_CHUNK_PAGES` = 3 pages, or 1 by
//   1), never one giant file: 1000 offsets cannot fit the 128-byte JSON
//   header the koboldcpp reader hard-codes, while each chunk's
//   `offsets/sizes/exts` header fits with room — and the filename range
//   carries the chunk's first page exactly as `pack_slice` expects
//   (entry i = page chunkStart+i), so per-file reading already works on
//   the koboldcpp side. `parseSamplePack` additionally accepts legacy
//   `pages[...]` first-128 indexes and the earlier v2 footer-index shape.
//   Remaining P1 item: koboldcpp-side discovery of the chunk covering a
//   wanted page (preset `find_pack` ranges do not cover arbitrary slider
//   ranges). This module is the writer + tolerant reader core; streaming
//   file IO and the Slice Builder sliders land with the Phase 8 UI.

export const SAMPLE_PACK_SLIDER_MIN = 1;
export const SAMPLE_PACK_SLIDER_MAX = 1000;
export const SAMPLE_PACK_HEADER_BYTES = 128;
/** Pages per chunk file/load by default (a few; 1 = one page per chunk). */
export const SAMPLE_PACK_CHUNK_PAGES = 3;

export interface SamplePackOptions {
    /** Opt-in toggle. `false` → no pack. Undefined defaults to enabled here; the UI owns the default-off policy. */
    enabled?: boolean;
    /** First saved page (slider, 1–1000). Default 1. */
    startPage?: number;
    /** How many pages to save (slider, 1–1000). Default 5 (the old 1–5 preset). */
    pageCount?: number;
}

export interface ResolvedSampleRange {
    enabled: true;
    /** Effective first page (after slider clamping). */
    startPage: number;
    /** Effective last page, clamped to the title's page count. */
    endPage: number;
    /** Pages actually stored: endPage - startPage + 1. */
    pageCount: number;
    /** Slider-requested count before clamping to the title length. */
    requestedPages: number;
    titlePages: number;
    /** Start is page 1 and every page of the title is stored — treat as a full download. */
    complete: boolean;
    /** Stored subset only — a partial download, read partially by user and Librarian alike. */
    partial: boolean;
    /** `<start>-<end>` filename range segment. */
    range: string;
}

function sliderValue(value: number | undefined, fallback: number, label: string): number {
    if (value == null) return fallback;
    if (typeof value !== "number" || !Number.isInteger(value)) {
        throw new Error("Sample pack " + label + " must be a whole number between " + SAMPLE_PACK_SLIDER_MIN + " and " + SAMPLE_PACK_SLIDER_MAX + ".");
    }
    return Math.min(SAMPLE_PACK_SLIDER_MAX, Math.max(SAMPLE_PACK_SLIDER_MIN, value));
}

/**
 * Resolve slider settings against a title's real page count. Returns null
 * when no pack should be written (feature off, unknown/empty title, or the
 * start page lies beyond the title). Slider values outside 1–1000 are
 * clamped; non-integer slider input is a programming error and throws.
 */
export function resolveSampleRange(titlePageCount: number, options: SamplePackOptions = {}): ResolvedSampleRange | null {
    if (options.enabled === false) return null;
    if (typeof titlePageCount !== "number" || !Number.isFinite(titlePageCount) || titlePageCount < 1) return null;
    const titlePages = Math.floor(titlePageCount);
    const startPage = sliderValue(options.startPage, 1, "start page");
    const requestedPages = sliderValue(options.pageCount, 5, "page count");
    if (startPage > titlePages) return null;
    const endPage = Math.min(startPage + requestedPages - 1, titlePages);
    const complete = startPage === 1 && endPage === titlePages;
    return {
        enabled: true,
        startPage,
        endPage,
        pageCount: endPage - startPage + 1,
        requestedPages,
        titlePages,
        complete,
        partial: !complete,
        range: startPage + "-" + endPage,
    };
}

/** Validate a gallery id as one safe path segment (no separators, no `..`). */
export function validateSampleId(id: unknown): string {
    if (typeof id !== "string" || !id.trim()) throw new Error("Sample pack gallery id must be a non-empty string.");
    const clean = id.trim();
    if (/[/\\]/.test(clean) || clean === "." || clean === ".." || clean.includes("..") || /[\u0000-\u001f\u007f]/.test(clean)) {
        throw new Error("Sample pack gallery id must be a single path segment without separators or '..'.");
    }
    return clean;
}

/** Shard directory for a gallery id (first two characters, plan §3.2). */
export function samplePackShard(id: string): string {
    return validateSampleId(id).slice(0, 2);
}

/** `<id>__<start>-<end>.pack` — the filename range the koboldcpp reader keys on. */
export function samplePackFileName(id: string, range: { startPage: number; endPage: number }): string {
    const cleanId = validateSampleId(id);
    const { startPage, endPage } = range;
    if (!Number.isInteger(startPage) || !Number.isInteger(endPage) || startPage < 1 || endPage < startPage) {
        throw new Error("Sample pack range must be whole pages with end >= start >= 1.");
    }
    return cleanId + "__" + startPage + "-" + endPage + ".pack";
}

export interface SamplePackMeta {
    version: 2;
    startPage: number;
    pageCount: number;
    titlePages: number;
    complete: boolean;
}

export interface SamplePackEntry {
    /** Absolute file offset of the blob. */
    off: number;
    len: number;
    ext: string;
    /** Absolute page number within the title (startPage + index). */
    page: number;
}

export interface ParsedSamplePack {
    meta: SamplePackMeta;
    entries: SamplePackEntry[];
    /** Footer index offset for v2 packs; null for legacy first-128 headers. */
    indexOff: number | null;
}

const EXT_PATTERN = /^[A-Za-z0-9]+$/;

function cleanExt(ext: unknown, fallback = "jpg"): string {
    if (typeof ext !== "string" || !EXT_PATTERN.test(ext)) return fallback;
    return ext.toLowerCase();
}

export interface SamplePackChunkRange {
    startPage: number;
    endPage: number;
    /** `<start>-<end>` filename segment for this chunk. */
    range: string;
    index: number;
    chunkCount: number;
}

/**
 * Split a resolved range into per-load chunks of at most `chunkPages`
 * pages (default a few; 1 = one page per chunk file). Chunking keeps each
 * file's 128-byte header indexable and lets the eventual writer stream a
 * few pages per load instead of holding a whole title in memory.
 */
export function chunkSampleRange(
    range: { startPage: number; endPage: number },
    chunkPages: number = SAMPLE_PACK_CHUNK_PAGES,
): SamplePackChunkRange[] {
    if (!Number.isInteger(range.startPage) || !Number.isInteger(range.endPage) || range.startPage < 1 || range.endPage < range.startPage) {
        throw new Error("Sample pack chunk range must be whole pages with end >= start >= 1.");
    }
    if (!Number.isInteger(chunkPages) || chunkPages < 1) {
        throw new Error("Sample pack chunk size must be a positive whole number of pages.");
    }
    const chunkCount = Math.ceil((range.endPage - range.startPage + 1) / chunkPages);
    const chunks: SamplePackChunkRange[] = [];
    for (let index = 0; index < chunkCount; index += 1) {
        const startPage = range.startPage + index * chunkPages;
        const endPage = Math.min(startPage + chunkPages - 1, range.endPage);
        chunks.push({ startPage, endPage, range: startPage + "-" + endPage, index, chunkCount });
    }
    return chunks;
}

/**
 * Serialize one chunk (a few pages) in the legacy-compatible layout the
 * koboldcpp reader already parses per file: 128-byte JSON header
 * (`offsets`/`sizes`, plus `exts` unless every page is jpg; absolute
 * offsets, NUL-padded), then the blobs back-to-back. Entry i holds page
 * `startPage + i`. Throws when the header would exceed 128 bytes (reduce
 * pages per chunk) — with the default of a few pages it always fits.
 */
export function buildSamplePackChunk(
    blobs: Uint8Array[],
    meta: { startPage: number },
    exts?: string[],
): Uint8Array {
    if (!Array.isArray(blobs) || !blobs.length) throw new Error("A sample pack chunk needs at least one page blob.");
    for (const blob of blobs) {
        if (!(blob instanceof Uint8Array)) throw new Error("Sample pack pages must be byte arrays.");
    }
    if (!Number.isInteger(meta.startPage) || meta.startPage < 1) throw new Error("Sample pack chunk start page must be a positive whole number.");
    const offsets: number[] = [];
    const sizes: number[] = [];
    const chunkExts: string[] = [];
    let cursor = SAMPLE_PACK_HEADER_BYTES;
    blobs.forEach((blob, index) => {
        offsets.push(cursor);
        sizes.push(blob.length);
        chunkExts.push(cleanExt(exts && exts[index]));
        cursor += blob.length;
    });
    const headerObject: Record<string, unknown> = { s: meta.startPage, offsets, sizes };
    if (chunkExts.some((ext) => ext !== "jpg")) headerObject.exts = chunkExts;
    const headerBytes = new TextEncoder().encode(JSON.stringify(headerObject));
    if (headerBytes.length > SAMPLE_PACK_HEADER_BYTES) {
        throw new Error("Sample pack chunk header exceeds 128 bytes — reduce the pages per chunk.");
    }
    const out = new Uint8Array(cursor);
    out.set(headerBytes, 0);
    let at = SAMPLE_PACK_HEADER_BYTES;
    for (const blob of blobs) {
        out.set(blob, at);
        at += blob.length;
    }
    return out;
}

export interface BuiltSamplePackChunk {
    fileName: string;
    startPage: number;
    endPage: number;
    range: string;
    bytes: Uint8Array;
}

/**
 * Build every chunk file for a resolved range from its page blobs (in page
 * order). This is the download the sliders constrained, split a few pages
 * per load: with the sliders at max on a title of ≤1000 pages the chunks
 * together are the complete download; otherwise they are the partial one.
 */
export function buildSamplePackChunks(
    id: string,
    blobs: Uint8Array[],
    range: ResolvedSampleRange,
    options: { chunkPages?: number; exts?: string[] } = {},
): BuiltSamplePackChunk[] {
    const cleanId = validateSampleId(id);
    if (!Array.isArray(blobs) || blobs.length !== range.pageCount) {
        throw new Error("Sample pack blobs must match the resolved range page count (" + range.pageCount + ").");
    }
    return chunkSampleRange(range, options.chunkPages).map((chunk) => {
        const from = chunk.startPage - range.startPage;
        const to = chunk.endPage - range.startPage + 1;
        return {
            fileName: samplePackFileName(cleanId, chunk),
            startPage: chunk.startPage,
            endPage: chunk.endPage,
            range: chunk.range,
            bytes: buildSamplePackChunk(
                blobs.slice(from, to),
                { startPage: chunk.startPage },
                options.exts ? options.exts.slice(from, to) : undefined,
            ),
        };
    });
}

/** Parse `<id>__<start>-<end>.pack` — the filename range carries the chunk's first page. */
export function parseSamplePackFileName(fileName: unknown): { id: string; startPage: number; endPage: number } | null {
    if (typeof fileName !== "string") return null;
    const match = /^([^/\\]+)__(\d+)-(\d+)\.pack$/i.exec(fileName.trim());
    if (!match) return null;
    const startPage = Number(match[2]);
    const endPage = Number(match[3]);
    if (!Number.isInteger(startPage) || !Number.isInteger(endPage) || startPage < 1 || endPage < startPage) return null;
    return { id: match[1], startPage, endPage };
}

export interface SamplePackChunkRef {
    fileName: string;
    bytes: Uint8Array;
}

/**
 * Read one absolute page across chunk files (partial read for user and
 * Librarian alike): finds the chunk whose filename range covers the page
 * and slices it out. Returns null when no chunk holds the page.
 */
export function readSamplePackChunksPage(chunks: SamplePackChunkRef[], absolutePage: number): Uint8Array | null {
    if (!Number.isInteger(absolutePage) || absolutePage < 1) return null;
    for (const chunk of chunks) {
        const named = parseSamplePackFileName(chunk.fileName);
        if (!named) throw new Error("Cannot read a page range from pack file name: " + chunk.fileName);
        if (absolutePage < named.startPage || absolutePage > named.endPage) continue;
        return readSamplePackPage(chunk.bytes, absolutePage);
    }
    return null;
}

function headerJson(bytes: Uint8Array): Record<string, unknown> {
    const text = new TextDecoder("utf-8").decode(bytes.slice(0, SAMPLE_PACK_HEADER_BYTES)).replace(/\0/g, "").trim();
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end < start) throw new Error("Sample pack has no JSON header in its first 128 bytes.");
    let parsed: unknown;
    try {
        parsed = JSON.parse(text.slice(start, end + 1));
    } catch (_) {
        throw new Error("Sample pack header is not valid JSON.");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Sample pack header must be a JSON object.");
    return parsed as Record<string, unknown>;
}

function entriesFromList(list: unknown, startPage: number, limit: number): SamplePackEntry[] {
    if (!Array.isArray(list)) return [];
    const out: SamplePackEntry[] = [];
    list.forEach((entry, index) => {
        if (!entry || typeof entry !== "object") return;
        const record = entry as Record<string, unknown>;
        const off = record.off ?? record.offset;
        const len = record.len ?? record.length ?? record.size;
        if (typeof off !== "number" || typeof len !== "number" || !Number.isFinite(off) || !Number.isFinite(len)) return;
        if (off < SAMPLE_PACK_HEADER_BYTES || len < 0 || off + len > limit) return;
        out.push({ off, len, ext: cleanExt(record.ext), page: startPage + index });
    });
    return out;
}

/**
 * Parse a pack (v2 footer-index or legacy first-128 index shapes).
 * Throws on structurally invalid headers/indexes; entry bounds are checked
 * against the blob region so a corrupt pack fails here, not mid-read.
 */
export function parseSamplePack(bytes: Uint8Array): ParsedSamplePack {
    if (!(bytes instanceof Uint8Array) || bytes.length < SAMPLE_PACK_HEADER_BYTES) {
        throw new Error("Sample pack is too small to hold a header.");
    }
    const header = headerJson(bytes);
    const startPage = typeof header.s === "number" && Number.isInteger(header.s) && header.s >= 1
        ? header.s
        : (typeof header.start === "number" && Number.isInteger(header.start) && header.start >= 1 ? header.start : 1);

    if (typeof header.io === "number" && typeof header.il === "number") {
        const indexOff = header.io;
        const indexLen = header.il;
        if (!Number.isInteger(indexOff) || !Number.isInteger(indexLen) || indexOff < SAMPLE_PACK_HEADER_BYTES || indexLen < 0 || indexOff + indexLen > bytes.length) {
            throw new Error("Sample pack footer index location is out of bounds.");
        }
        let footer: unknown;
        try {
            footer = JSON.parse(new TextDecoder("utf-8").decode(bytes.slice(indexOff, indexOff + indexLen)));
        } catch (_) {
            throw new Error("Sample pack footer index is not valid JSON.");
        }
        const pages = footer && typeof footer === "object" ? (footer as Record<string, unknown>).pages : undefined;
        const entries = entriesFromList(pages, startPage, indexOff);
        const expected = typeof header.n === "number" ? header.n : entries.length;
        if (entries.length !== expected) throw new Error("Sample pack footer index does not match its header page count.");
        return {
            meta: {
                version: 2,
                startPage,
                pageCount: entries.length,
                titlePages: typeof header.t === "number" && Number.isInteger(header.t) ? header.t : 0,
                complete: header.c === 1 || header.complete === true,
            },
            entries,
            indexOff,
        };
    }

    // Legacy: the index itself lives in the first 128 bytes (tolerant reader shapes).
    const list = header.pages || header.entries;
    let entries = entriesFromList(list, startPage, bytes.length);
    if (!entries.length && Array.isArray(header.offsets)) {
        const sizes = (header.sizes || header.lengths || header.lens || []) as unknown[];
        const exts = (header.exts || header.extensions || []) as unknown[];
        entries = (header.offsets as unknown[]).map((off, index) => ({
            off: typeof off === "number" ? off : -1,
            len: typeof sizes[index] === "number" ? (sizes[index] as number) : 0,
            ext: cleanExt(exts[index]),
            page: startPage + index,
        })).filter((entry) => entry.off >= SAMPLE_PACK_HEADER_BYTES && entry.off + entry.len <= bytes.length);
    }
    if (!entries.length) throw new Error("Sample pack header carries no page index.");
    return {
        meta: {
            version: 2,
            startPage,
            pageCount: entries.length,
            titlePages: typeof header.t === "number" && Number.isInteger(header.t) ? header.t : 0,
            complete: header.c === 1 || header.complete === true,
        },
        entries,
        indexOff: null,
    };
}

/**
 * Read one absolute page out of a pack (partial read): returns a copy of
 * the page bytes, or null when the pack doesn't hold that page. Both the
 * user Preview and the Librarian sample stage read through this.
 */
export function readSamplePackPage(bytes: Uint8Array, absolutePage: number): Uint8Array | null {
    if (!Number.isInteger(absolutePage) || absolutePage < 1) return null;
    const parsed = parseSamplePack(bytes);
    const entry = parsed.entries.find((candidate) => candidate.page === absolutePage);
    return entry ? bytes.slice(entry.off, entry.off + entry.len) : null;
}
