// Manga Upscale slot client (koboldcpp `manga-picture-upscale/`, port 5012).
// Cloned from redrawEndpoint.ts's shape on purpose: per-slot URL/token storage
// with the token bound to its URL, an identity-gated health probe, explicit
// user-chosen uploads only, and the result saved as a NEW file — the source
// image is never overwritten and no command text is ever sent by callers
// (the operator configures `--upscale-command`/`--models-dir` at slot startup).
// Contract: koboldcpp `manga-picture-upscale/INTEGRATION.md`.
export const UPSCALE_URL_STORAGE = "libraryUpscaleUrl";
export const UPSCALE_TOKEN_STORAGE = "libraryUpscaleToken";
export const UPSCALE_TOKEN_URL_STORAGE = "libraryUpscaleTokenUrl";

export type UpscaleFetch = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

export function normalizeUpscaleUrl(raw: unknown): string {
    if (raw == null || raw === "") return "";
    if (typeof raw !== "string") throw new Error("Enter a valid Upscale URL.");
    const value = raw.trim();
    if (!value || /[\\\u0000-\u0020\u007f]/.test(value)) throw new Error("Enter a valid Upscale URL without spaces or backslashes.");
    let url: URL;
    try { url = new URL(value); } catch (_) { throw new Error("Enter a valid Upscale URL beginning with https:// (or http://localhost)."); }
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const loopback = host === "localhost" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw new Error("Use HTTPS for remote Upscale URLs; HTTP is allowed only on localhost.");
    if (url.username || url.password || url.search || url.hash) throw new Error("Upscale URL must not contain credentials, query parameters, or fragments.");
    return url.origin + url.pathname.replace(/\/+$/, "");
}

function headers(token: string): HeadersInit { return token ? { "X-Manga-Upscale-Token": token } : {}; }

export const UPSCALE_PROBE_TIMEOUT_MS = 15000;
// Learned upscaling (and tall-strip stitching) is slow server-side; the slot
// itself allows 1800s per run. 600s keeps the tab from hanging forever while
// leaving headroom over redraw's 120s inpaint budget.
export const UPSCALE_TIMEOUT_MS = 600000;

async function fetchWithTimeout(fetchImpl: UpscaleFetch, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetchImpl(url, Object.assign({}, init, { signal: controller.signal }));
    } catch (error) {
        if (controller.signal.aborted) {
            throw new Error("Upscale request timed out after " + Math.round(timeoutMs / 1000) + " seconds.");
        }
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

async function responseError(response: Response): Promise<Error> {
    let detail = "";
    try { const data = await response.clone().json(); if (data && typeof data.error === "string") detail = data.error; } catch (_) { /* non-JSON server response */ }
    if (detail) return new Error(detail);
    const statusMessages: Record<number, string> = {
        400: "The Upscale slot rejected the image or options (invalid format, scale, strip, or model).",
        401: "The Upscale slot rejected the token. Enter the token from --token in Settings.",
        413: "The image exceeds the Upscale slot's upload limit.",
        502: "The Upscale slot could not run its backend (FFmpeg/operator upscaler) or verification failed. A learned model needs the slot started with --models-dir and --upscale-command.",
        500: "The Upscale slot encountered an unexpected server error.",
    };
    return new Error(statusMessages[response.status] || ("Upscale request failed (HTTP " + response.status + ")."));
}

export interface UpscaleHealth {
    version: string;
    slot: "manga-picture-upscale";
    ffmpegAvailable: boolean;
    /** True only when the operator started the slot with --upscale-command. */
    learnedBackendConfigured: boolean;
    modelsBundled: boolean;
    contentTypes: string[];
    imageFormats: string[];
    maxUploadBytes: number;
}

export async function probeUpscale(base: string, token = "", fetchImpl: UpscaleFetch = fetch, timeoutMs: number = UPSCALE_PROBE_TIMEOUT_MS): Promise<UpscaleHealth> {
    const root = normalizeUpscaleUrl(base);
    if (!root) throw new Error("Save an Upscale URL first.");
    const response = await fetchWithTimeout(fetchImpl, root + "/api/extra/version", { method: "GET", headers: headers(token) }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    let data: any;
    try { data = await response.json(); } catch (_) { throw new Error("Upscale slot returned an invalid health response."); }
    if (!data || data.result !== "MangaPictureUpscale" || data.slot !== "manga-picture-upscale" || typeof data.version !== "string") {
        throw new Error("This endpoint is not a compatible Manga Upscale slot.");
    }
    return {
        version: data.version,
        slot: "manga-picture-upscale",
        ffmpegAvailable: data.ffmpeg_available === true,
        learnedBackendConfigured: data.learned_backend_configured === true,
        modelsBundled: data.models_bundled === true,
        contentTypes: Array.isArray(data.content_types) ? data.content_types.filter((value: any) => typeof value === "string") : [],
        imageFormats: Array.isArray(data.image_formats) ? data.image_formats.filter((value: any) => typeof value === "string") : [],
        maxUploadBytes: typeof data.max_upload_bytes === "number" && Number.isFinite(data.max_upload_bytes) ? data.max_upload_bytes : 0,
    };
}

export interface UpscalePresets {
    contentTypes: string[];
    imageOutputFormats: string[];
    scaleValues: number[];
    upscaleModels: string[];
    learnedModelsRunnable: boolean;
    stillImageUpscale: boolean;
    stripSlicing: boolean;
    uploadDownload: boolean;
}

/** `GET /api/presets` — the enum catalog the settings form is built from. */
export async function fetchUpscalePresets(base: string, token = "", fetchImpl: UpscaleFetch = fetch, timeoutMs: number = UPSCALE_PROBE_TIMEOUT_MS): Promise<UpscalePresets> {
    const root = normalizeUpscaleUrl(base);
    if (!root) throw new Error("Save an Upscale URL first.");
    const response = await fetchWithTimeout(fetchImpl, root + "/api/presets", { method: "GET", headers: headers(token) }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    let data: any;
    try { data = await response.json(); } catch (_) { throw new Error("Upscale slot returned an invalid presets response."); }
    if (!data || data.slot !== "manga-picture-upscale") throw new Error("This endpoint is not a compatible Manga Upscale slot.");
    const strings = (value: any): string[] => Array.isArray(value) ? value.filter((entry: any) => typeof entry === "string") : [];
    const caps = data.capabilities && typeof data.capabilities === "object" ? data.capabilities : {};
    return {
        contentTypes: strings(data.content_types),
        imageOutputFormats: strings(data.image_output_formats),
        scaleValues: Array.isArray(data.scale_values) ? data.scale_values.filter((entry: any) => typeof entry === "number") : [],
        upscaleModels: strings(data.upscale_models),
        learnedModelsRunnable: data.learned_models_runnable === true,
        stillImageUpscale: caps.still_image_upscale === true,
        stripSlicing: caps.strip_slicing === true,
        uploadDownload: caps.upload_download === true,
    };
}

export type UpscaleContentType = "auto" | "manga" | "manhwa";
export type UpscaleFormat = "png" | "webp" | "jpg" | "jpeg";

export interface UpscaleOptions {
    contentType?: UpscaleContentType | string;
    scale?: number;
    format?: UpscaleFormat | string;
    /** Positive row count; absent = whole image. Use for tall manhwa strips. */
    stripHeight?: number;
    /** Non-negative, must be < stripHeight; 0 = no overlap. */
    overlap?: number;
    /** 1-100; JPEG/WebP only (PNG stays lossless). */
    imageQuality?: number;
    /** A filename from `GET /api/models`, or "none" (the lanczos resize path). */
    upscaleModel?: string;
}

/**
 * Client-side mirror of the slot's field allowlist (`_validate_fields`).
 * Callers can never send command text, backend paths, or output paths —
 * those are operator-only startup settings on the slot.
 */
export function validateUpscaleOptions(options: UpscaleOptions = {}): Required<Pick<UpscaleOptions, "contentType" | "scale" | "format" | "upscaleModel">> & UpscaleOptions {
    const contentType = String(options.contentType || "auto").toLowerCase();
    if (contentType !== "auto" && contentType !== "manga" && contentType !== "manhwa") {
        throw new Error("Upscale content type must be auto, manga, or manhwa.");
    }
    const format = String(options.format || "png").toLowerCase().replace(/^\./, "");
    if (format !== "png" && format !== "webp" && format !== "jpg" && format !== "jpeg") {
        throw new Error("Upscale format must be png, webp, jpg, or jpeg.");
    }
    const scale = options.scale == null ? 2 : options.scale;
    if (!Number.isInteger(scale) || scale < 1 || scale > 4) throw new Error("Upscale scale must be a whole number from 1 to 4.");
    let upscaleModel = String(options.upscaleModel || "none").trim();
    if (!upscaleModel || upscaleModel.toLowerCase() === "none") upscaleModel = "none";
    else if (upscaleModel.includes("/") || upscaleModel.includes("\\") || upscaleModel.includes("..")) {
        throw new Error("Upscale model must be a plain model filename from the slot, not a path.");
    }
    const clean: UpscaleOptions & { contentType: string; scale: number; format: string; upscaleModel: string } = {
        contentType, scale, format, upscaleModel,
    };
    if (options.stripHeight != null) {
        if (!Number.isInteger(options.stripHeight) || options.stripHeight <= 0) throw new Error("Strip height must be a positive whole number.");
        clean.stripHeight = options.stripHeight;
    }
    if (options.overlap != null) {
        if (!Number.isInteger(options.overlap) || options.overlap < 0) throw new Error("Strip overlap must be a non-negative whole number.");
        if (clean.stripHeight != null && options.overlap >= clean.stripHeight) throw new Error("Strip overlap must be smaller than strip height.");
        clean.overlap = options.overlap;
    }
    if (options.imageQuality != null) {
        if (!Number.isInteger(options.imageQuality) || options.imageQuality < 1 || options.imageQuality > 100) {
            throw new Error("Image quality must be a whole number from 1 to 100.");
        }
        clean.imageQuality = options.imageQuality;
    }
    return clean;
}

export interface UpscaleResult {
    blob: Blob;
    /** `X-Manga-Upscale-Scale` response header, when the slot sends one. */
    scale: string | null;
    /** `X-Manga-Upscale-Model` response header ("none" = lanczos resize). */
    model: string | null;
}

/** Submit one user-selected image. Output bytes are never saved over the source. */
export async function upscaleImage(
    base: string, image: File | Blob, options: UpscaleOptions = {},
    token = "", fetchImpl: UpscaleFetch = fetch, timeoutMs: number = UPSCALE_TIMEOUT_MS,
): Promise<UpscaleResult> {
    const root = normalizeUpscaleUrl(base);
    if (!root) throw new Error("Save an Upscale URL first.");
    if (!(image instanceof Blob)) throw new Error("Choose an image to upscale.");
    if (!image.size) throw new Error("The image must not be empty.");
    const clean = validateUpscaleOptions(options);
    const body = new FormData();
    body.append("file", image, image instanceof File ? image.name : "page.png");
    body.append("content_type", clean.contentType);
    body.append("scale", String(clean.scale));
    body.append("format", clean.format);
    body.append("upscale_model", clean.upscaleModel);
    if (clean.stripHeight != null) body.append("strip_height", String(clean.stripHeight));
    if (clean.overlap != null) body.append("overlap", String(clean.overlap));
    if (clean.imageQuality != null) body.append("image_quality", String(clean.imageQuality));
    const response = await fetchWithTimeout(fetchImpl, root + "/api/upscale", { method: "POST", headers: headers(token), body }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    const type = (response.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (type !== "image/png" && type !== "image/jpeg" && type !== "image/webp") {
        throw new Error("Upscale slot returned an unexpected file type; expected an image.");
    }
    return {
        blob: await response.blob(),
        scale: response.headers.get("X-Manga-Upscale-Scale"),
        model: response.headers.get("X-Manga-Upscale-Model"),
    };
}
