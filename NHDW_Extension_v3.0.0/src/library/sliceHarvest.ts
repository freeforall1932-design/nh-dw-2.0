// Slice Builder pack IO (LIBRARIAN_AND_MULTIROOT_PLAN §3.1/§3.2, Phase 8):
// the pure core behind the Sources -> Slice Builder panel. It plans and
// builds the optional sample-pack chunks for one gallery — the download
// constrained by the two 1–1000 sliders (start page + pages to save),
// stored a few pages per load under samples/<site>/<id_shard>/ — writes
// the assets-ledger lines that index them, builds the §3.2 slice _meta
// block, and reads pages back out of built chunks (the same partial read
// the offline Preview and the Librarian sample stage both use). All byte
// work delegates to samplePack.ts; this module owns site/path safety,
// image-type sniffing for chunk headers, and the slice-level shapes.

import {
    buildSamplePackChunks,
    chunkSampleRange,
    readSamplePackChunksPage,
    resolveSampleRange,
    samplePackFileName,
    samplePackShard,
    validateSampleId,
    SAMPLE_PACK_CHUNK_PAGES,
    SAMPLE_PACK_SLIDER_MAX,
    SAMPLE_PACK_SLIDER_MIN,
    ResolvedSampleRange,
    SamplePackOptions,
} from "./samplePack";

export type LegacySamplePreset = "none" | "1-5" | "6-10" | "1-10";

/** Legacy sample-pack radio presets mapped onto the two sliders (§3.1). */
export function samplePackOptionsFromPreset(preset: unknown): SamplePackOptions {
    switch (preset) {
        case "none":
            return { enabled: false };
        case "6-10":
            return { enabled: true, startPage: 6, pageCount: 5 };
        case "1-10":
            return { enabled: true, startPage: 1, pageCount: 10 };
        case "1-5":
        default:
            return { enabled: true, startPage: 1, pageCount: 5 };
    }
}

/** A site slug becomes one path segment under samples/. Lowercases and rejects separators/traversal. */
export function normalizeSiteSlug(site: unknown): string {
    if (typeof site !== "string") throw new Error("Slice site must be a non-empty slug.");
    const clean = site.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(clean) || clean.includes("..")) {
        throw new Error("Slice site must be a slug like \"nhentai\" (letters, digits, '.', '_' or '-'; no path separators).");
    }
    return clean;
}

export interface SlicePackChunkPlan {
    fileName: string;
    /** Path relative to the library root: samples/<site>/<id_shard>/<id>__<start>-<end>.pack */
    relPath: string;
    startPage: number;
    endPage: number;
    range: string;
    index: number;
    chunkCount: number;
}

export interface SlicePackPlan {
    site: string;
    id: string;
    /** The slider-constrained range actually stored (clamped to the title). */
    range: ResolvedSampleRange;
    /** Whole title stored — the chunks together are a complete download. */
    complete: boolean;
    /** Subset stored — a partial download, read partially by both readers. */
    partial: boolean;
    chunks: SlicePackChunkPlan[];
}

/**
 * Plan the chunk files for one gallery's pack, or null when no pack should
 * be written (feature off, empty/unknown title, start beyond the title).
 * Throws on an unsafe site slug or gallery id.
 */
export function planSlicePack(
    site: string,
    id: string,
    titlePageCount: number,
    options: SamplePackOptions = {},
    chunkPages: number = SAMPLE_PACK_CHUNK_PAGES,
): SlicePackPlan | null {
    const cleanSite = normalizeSiteSlug(site);
    const cleanId = validateSampleId(id);
    const range = resolveSampleRange(titlePageCount, options);
    if (!range) return null;
    const shard = samplePackShard(cleanId);
    const chunks = chunkSampleRange(range, chunkPages).map((chunk) => {
        const fileName = samplePackFileName(cleanId, chunk);
        return {
            fileName,
            relPath: "samples/" + cleanSite + "/" + shard + "/" + fileName,
            startPage: chunk.startPage,
            endPage: chunk.endPage,
            range: chunk.range,
            index: chunk.index,
            chunkCount: chunk.chunkCount,
        };
    });
    return { site: cleanSite, id: cleanId, range, complete: range.complete, partial: range.partial, chunks };
}

/** Sniff a page image's container from its magic bytes, for the chunk header `exts`. Unknown bytes fall back to jpg (the pack default). */
export function sniffImageExt(bytes: Uint8Array): string {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
    if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
    if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "gif";
    if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
        && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "webp";
    if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
        const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
        if (brand === "avif" || brand === "avis") return "avif";
    }
    return "jpg";
}

export interface SlicePackFile {
    fileName: string;
    relPath: string;
    startPage: number;
    endPage: number;
    range: string;
    bytes: Uint8Array;
    blob: Blob;
}

/**
 * Build the chunk files for a resolved range from its page blobs (in page
 * order; count must match the range — buildSamplePackChunks enforces).
 * Page image types are sniffed per page so mixed-format titles keep exact
 * extensions in the chunk headers.
 */
export function buildSlicePackFiles(
    site: string,
    id: string,
    blobs: Uint8Array[],
    range: ResolvedSampleRange,
    chunkPages: number = SAMPLE_PACK_CHUNK_PAGES,
): SlicePackFile[] {
    const cleanSite = normalizeSiteSlug(site);
    const cleanId = validateSampleId(id);
    const exts = Array.isArray(blobs) ? blobs.map((blob) => sniffImageExt(blob)) : undefined;
    const built = buildSamplePackChunks(cleanId, blobs, range, { chunkPages, exts });
    const shard = samplePackShard(cleanId);
    return built.map((chunk) => ({
        fileName: chunk.fileName,
        relPath: "samples/" + cleanSite + "/" + shard + "/" + chunk.fileName,
        startPage: chunk.startPage,
        endPage: chunk.endPage,
        range: chunk.range,
        bytes: chunk.bytes,
        blob: new Blob([new Uint8Array(chunk.bytes).buffer as ArrayBuffer], { type: "application/octet-stream" }),
    }));
}

/**
 * Partial read across built slice files (user Preview and Librarian alike):
 * the Blob holding one absolute page, or null when no chunk covers it.
 */
export function readSlicePackPage(files: SlicePackFile[], absolutePage: number): Blob | null {
    const bytes = readSamplePackChunksPage(files, absolutePage);
    if (!bytes) return null;
    return new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], { type: "application/octet-stream" });
}

/**
 * assets-ledger.jsonl lines indexing the built chunks (§3.2): one JSON
 * object per chunk file with its root-relative path and page coverage.
 */
export function buildAssetsLedgerLines(plan: SlicePackPlan, files: SlicePackFile[]): string {
    if (!Array.isArray(files) || files.length !== plan.chunks.length) {
        throw new Error("Assets ledger files must match the planned chunk count (" + plan.chunks.length + ").");
    }
    const lines = files.map((file, index) => {
        const chunk = plan.chunks[index];
        if (file.fileName !== chunk.fileName) {
            throw new Error("Assets ledger file " + index + " does not match the plan (" + chunk.fileName + ").");
        }
        return JSON.stringify({
            path: file.relPath,
            site: plan.site,
            id: plan.id,
            startPage: file.startPage,
            endPage: file.endPage,
            complete: plan.complete,
            partial: plan.partial,
            bytes: file.bytes.byteLength,
        });
    });
    return lines.length > 0 ? lines.join("\n") + "\n" : "";
}

export interface SliceMetaPackSettings {
    enabled: boolean;
    startPage: number;
    pageCount: number;
}

export interface SliceMeta {
    id: string;
    label: string;
    includeTags: string[];
    excludeTags: string[];
    assets: {
        thumbs: boolean;
        pack: SliceMetaPackSettings;
    };
    updatedAt: string;
}

export interface SliceMetaInput {
    id: string;
    label?: string;
    includeTags?: string[];
    excludeTags?: string[];
    thumbs?: boolean;
    pack?: SamplePackOptions;
    /** ISO timestamp override (tests); defaults to now. */
    nowIso?: string;
}

function normalizeMetaTags(tags: unknown): string[] {
    if (!Array.isArray(tags)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const tag of tags) {
        if (typeof tag !== "string") continue;
        const clean = tag.trim();
        if (clean === "") continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(clean);
    }
    return out;
}

function metaSlider(value: number | undefined, fallback: number, label: string): number {
    if (value == null) return fallback;
    if (typeof value !== "number" || !Number.isInteger(value)) {
        throw new Error("Slice pack " + label + " must be a whole number between " + SAMPLE_PACK_SLIDER_MIN + " and " + SAMPLE_PACK_SLIDER_MAX + ".");
    }
    return Math.min(SAMPLE_PACK_SLIDER_MAX, Math.max(SAMPLE_PACK_SLIDER_MIN, value));
}

/**
 * The §3.2 slice `_meta` block: identity/label, tag query, asset toggles,
 * and the sample-pack slider settings (pack off by default — the UI owns
 * the opt-in; stored sliders are the requested 1–1000 values).
 */
export function buildSliceMeta(input: SliceMetaInput): SliceMeta {
    const id = validateSampleId(input.id);
    const label = typeof input.label === "string" && input.label.trim() !== "" ? input.label.trim() : id;
    const pack = input.pack || {};
    return {
        id,
        label,
        includeTags: normalizeMetaTags(input.includeTags),
        excludeTags: normalizeMetaTags(input.excludeTags),
        assets: {
            thumbs: input.thumbs !== false,
            pack: {
                enabled: pack.enabled === true,
                startPage: metaSlider(pack.startPage, 1, "start page"),
                pageCount: metaSlider(pack.pageCount, 5, "page count"),
            },
        },
        updatedAt: typeof input.nowIso === "string" && input.nowIso !== "" ? input.nowIso : new Date().toISOString(),
    };
}
