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

// ---------------------------------------------------------------------------
// Catalog + dry-run plan (§4 of NHDW_WIRING.md): `GET /api/models`,
// `GET /api/drive/info`, and `POST /api/build` (JSON plan → command lines,
// `executed: false`, never runs anything). The build route is display-only
// evidence for the operator; the multipart upscale above is the only call
// that processes an image, and callers still can never send command text or
// backend paths (the slot rejects those keys outright).
// ---------------------------------------------------------------------------

export interface UpscaleModelDetail {
    value: string;
    label: string;
    content: string;
    pros: string;
    cons: string;
    downloadUrl: string | null;
}

export interface UpscaleModels {
    models: UpscaleModelDetail[];
    recommendations: Record<string, string[]>;
}

/** `GET /api/models` — still-image model catalog + per-content recommendations. */
export async function fetchUpscaleModels(
    base: string, token = "", fetchImpl: UpscaleFetch = fetch, timeoutMs: number = UPSCALE_PROBE_TIMEOUT_MS,
): Promise<UpscaleModels> {
    const root = normalizeUpscaleUrl(base);
    if (!root) throw new Error("Save an Upscale URL first.");
    const response = await fetchWithTimeout(fetchImpl, root + "/api/models", { method: "GET", headers: headers(token) }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    let data: any;
    try { data = await response.json(); } catch (_) { throw new Error("Upscale slot returned an invalid models response."); }
    if (!data || !Array.isArray(data.models)) throw new Error("Upscale slot returned an invalid models response.");
    const recommendations: Record<string, string[]> = {};
    if (data.recommendations && typeof data.recommendations === "object" && !Array.isArray(data.recommendations)) {
        for (const [content, models] of Object.entries(data.recommendations)) {
            if (Array.isArray(models)) recommendations[content] = models.filter((m: any) => typeof m === "string");
        }
    }
    return {
        models: data.models.filter((m: any) => m && typeof m.value === "string" && m.value).map((m: any) => ({
            value: m.value,
            label: typeof m.label === "string" && m.label ? m.label : m.value,
            content: typeof m.content === "string" ? m.content : "",
            pros: typeof m.pros === "string" ? m.pros : "",
            cons: typeof m.cons === "string" ? m.cons : "",
            downloadUrl: typeof m.download_url === "string" && m.download_url ? m.download_url : null,
        })),
        recommendations,
    };
}

export interface UpscaleDriveInfo extends UpscaleHealth {
    driveThru: boolean;
    learnedModelsRunnable: boolean;
    stillImageUpscale: boolean;
    stripSlicing: boolean;
    uploadDownload: boolean;
    dryRunBuild: boolean;
}

/**
 * `GET /api/drive/info` — health + presets + `drive_thru: true` in one
 * payload: what this slot can actually do right now (learned backend
 * configured or lanczos-only, FFmpeg present, upload cap).
 */
export async function fetchUpscaleDriveInfo(
    base: string, token = "", fetchImpl: UpscaleFetch = fetch, timeoutMs: number = UPSCALE_PROBE_TIMEOUT_MS,
): Promise<UpscaleDriveInfo> {
    const root = normalizeUpscaleUrl(base);
    if (!root) throw new Error("Save an Upscale URL first.");
    const response = await fetchWithTimeout(fetchImpl, root + "/api/drive/info", { method: "GET", headers: headers(token) }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    let data: any;
    try { data = await response.json(); } catch (_) { throw new Error("Upscale slot returned an invalid drive info response."); }
    if (!data || data.result !== "MangaPictureUpscale" || data.slot !== "manga-picture-upscale") {
        throw new Error("This endpoint is not a compatible Manga Upscale slot.");
    }
    const caps = data.capabilities && typeof data.capabilities === "object" ? data.capabilities : {};
    return {
        version: typeof data.version === "string" ? data.version : "",
        slot: "manga-picture-upscale",
        ffmpegAvailable: data.ffmpeg_available === true,
        learnedBackendConfigured: data.learned_backend_configured === true,
        modelsBundled: data.models_bundled === true,
        contentTypes: Array.isArray(data.content_types) ? data.content_types.filter((v: any) => typeof v === "string") : [],
        imageFormats: Array.isArray(data.image_formats) ? data.image_formats.filter((v: any) => typeof v === "string") : [],
        maxUploadBytes: typeof data.max_upload_bytes === "number" && Number.isFinite(data.max_upload_bytes) ? data.max_upload_bytes : 0,
        driveThru: data.drive_thru === true,
        learnedModelsRunnable: data.learned_models_runnable === true,
        stillImageUpscale: caps.still_image_upscale === true,
        stripSlicing: caps.strip_slicing === true,
        uploadDownload: caps.upload_download === true,
        dryRunBuild: caps.dry_run_build === true,
    };
}

export interface UpscaleBuildRequest {
    /** Operator-host source path (display only — the slot reads no file). */
    input: string;
    /** Operator-host output path (display only). */
    output: string;
    options?: UpscaleOptions;
    /** Required by the slot when stripHeight is set (build-only requests read no file). */
    inputHeight?: number;
}

export interface UpscaleBuildResult {
    commands: string[][];
    commandLines: string[];
    output: string;
    scaleFactor: number | null;
    warnings: string[];
    executed: boolean;
    findings: Array<{ level: string; code: string; message: string }>;
}

function validateBuildPath(value: unknown, label: string): string {
    if (typeof value !== "string" || !value.trim()) throw new Error("Enter an " + label + " path for the dry-run build (a path on the operator host).");
    if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error("The " + label + " path must be a single line without control characters.");
    return value.trim();
}

/**
 * `POST /api/build` — dry-run: JSON plan in, command lines out, nothing
 * executed (`executed: false` is asserted when the slot reports it
 * honestly; a missing/false-wrong flag is surfaced by the caller). Options
 * go through the same allowlist as the upload path; `inputHeight` is only
 * sent when provided (the slot requires it alongside `stripHeight`).
 */
export async function buildUpscalePlan(
    base: string, request: UpscaleBuildRequest,
    token = "", fetchImpl: UpscaleFetch = fetch, timeoutMs: number = UPSCALE_PROBE_TIMEOUT_MS,
): Promise<UpscaleBuildResult> {
    const root = normalizeUpscaleUrl(base);
    if (!root) throw new Error("Save an Upscale URL first.");
    if (!request || typeof request !== "object") throw new Error("Enter an input and output path for the dry-run build.");
    const input = validateBuildPath(request.input, "input");
    const output = validateBuildPath(request.output, "output");
    const clean = validateUpscaleOptions(request.options || {});
    const plan: Record<string, unknown> = {
        content_type: clean.contentType,
        scale: clean.scale,
        format: clean.format,
        upscale_model: clean.upscaleModel,
    };
    if (clean.stripHeight != null) {
        if (request.inputHeight == null) {
            throw new Error("Strip height needs the source image height (input height) for a dry-run build — the slot reads no file to measure it.");
        }
        if (!Number.isInteger(request.inputHeight) || request.inputHeight <= 0) {
            throw new Error("Input height must be a positive whole number.");
        }
        plan.strip_height = clean.stripHeight;
        plan.input_height = request.inputHeight;
    }
    if (clean.overlap != null) plan.overlap = clean.overlap;
    if (clean.imageQuality != null) plan.image_quality = clean.imageQuality;
    const response = await fetchWithTimeout(fetchImpl, root + "/api/build", {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/json" }, headers(token)),
        body: JSON.stringify({ plan, input, output }),
    }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    let data: any;
    try { data = await response.json(); } catch (_) { throw new Error("Upscale slot returned an invalid build response."); }
    if (!data || !Array.isArray(data.command_lines)) throw new Error("Upscale slot returned an invalid build response (no command lines).");
    return {
        commands: Array.isArray(data.commands)
            ? data.commands.filter((c: any) => Array.isArray(c)).map((c: any[]) => c.filter((a) => typeof a === "string"))
            : [],
        commandLines: data.command_lines.filter((line: any) => typeof line === "string"),
        output: typeof data.output === "string" ? data.output : output,
        scaleFactor: typeof data.scale_factor === "number" && Number.isFinite(data.scale_factor) ? data.scale_factor : null,
        warnings: Array.isArray(data.warnings) ? data.warnings.filter((w: any) => typeof w === "string") : [],
        executed: data.executed === true,
        findings: Array.isArray(data.findings)
            ? data.findings.filter((f: any) => f && typeof f.message === "string").map((f: any) => ({
                level: typeof f.level === "string" ? f.level : "info",
                code: typeof f.code === "string" ? f.code : "",
                message: f.message,
            }))
            : [],
    };
}
