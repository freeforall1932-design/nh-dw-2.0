// Phase 12 Hitomi-Downloader adapter seam (LIBRARIAN_AND_MULTIROOT_PLAN.md §7.3).
//
// Grounded in the verified static inspection of
// https://github.com/freeforall1932-design/Hitomi-Downloader (main @ 15ddfe53):
//   * src/extractor/{nhentai_downloader.py, nhentai_com_downloader.py,
//     asmhentai_downloader.py, hf_downloader.py, mrm_downloader.py,
//     luscious_downloader.py}
//   * exe-reference/DOWNLOAD-FLOW.md (hitomi_cli.main -> cli_session.Session.run_task
//     -> hitomi_downloader.download_hitomi)
//   * exe-reference/test-payload.tsv (hitomi_server, hitomi_server.api,
//     hitomi_server.events, hitomi_server.webkeys, tasks, sqlite3)
//
// Pure module — no chrome.*, no DOM, no shell interpolation — so both the
// browser extension (Settings -> Import Hitomi History / local sidecar RPC) and
// the C# Nhdw.Desktop wrapper (ProcessStartInfo.ArgumentList) share one tested
// normalization & safety boundary.

import { DownloadHistory, normalizeHistory } from "../utils/downloadHistory";
import { mergeImportedHistory } from "../utils/queueTransfer";
import { composeGalleryKey, GALLERY_KEY_SEPARATOR } from "../utils/siteKeys";
import { tailspaceIdFromUrl, TAILSPACE_SITE } from "../utils/tailspaceIds";

export interface HitomiTaskRecord {
    type?: string | null;
    url?: string | null;
    id?: string | number | null;
    gal_num?: string | number | null;
    title?: string | null;
    dir?: string | null;
    filename?: string | null;
    filenames?: string[] | null;
    complete?: boolean | null;
    done?: boolean | null;
    status?: string | null;
    timestamp?: number | string | null;
}

export interface ParsedHitomiHistoryExport {
    records: HitomiTaskRecord[];
    skippedMalformed: number;
}

export interface HitomiServerDispatchOptions {
    webKey?: string;
    outputDir?: string;
    cookiesFile?: string;
}

export interface HitomiServerJobRequest {
    url: string;
    method: "POST";
    headers: Record<string, string>;
    body: string;
}

export interface HitomiCliDispatchOptions {
    outputDir?: string;
    cookiesFile?: string;
}

const SAFE_SITE_SLUG = /^[a-z0-9_]+$/;
const SAFE_SLUG_ID = /^[A-Za-z0-9\-_.~%]+$/;

const HOST_TO_SITE: Array<[RegExp, string]> = [
    [/(^|\.)nhentai\.net$/i, "nhentai"],
    [/(^|\.)nhentai\.com$/i, "nhentai_com"],
    [/(^|\.)hitomi\.la$/i, "hitomi"],
    [/(^|\.)asmhentai\.com$/i, "asmhentai"],
    [/(^|\.)myreadingmanga\.info$/i, "mrm"],
    [/(^|\.)luscious\.net$/i, "luscious"],
    [/(^|\.)hentai-foundry\.com$/i, "hf"],
    [/(^|\.)e-hentai\.org$/i, "ehen"],
    [/(^|\.)exhentai\.org$/i, "exhen"],
    [/(^|\.)hentaifox\.com$/i, "hentaifox"],
    [/(^|\.)imhentai\.(xxx|com)$/i, "imhentai"],
    [/(^|\.)hentaiera\.com$/i, "hentaiera"],
    [/(^|\.)hentaienvy\.com$/i, "hentaienvy"],
    [/(^|\.)tailspace\.com$/i, TAILSPACE_SITE],
];

function parseHttpUrl(raw: unknown): URL | null {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("-")) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return null;
        }
        return parsed;
    } catch (_) {
        return null;
    }
}

function inferSiteFromUrl(parsed: URL | null): string | null {
    if (!parsed) return null;
    const host = parsed.hostname.toLowerCase();
    for (const [pattern, site] of HOST_TO_SITE) {
        if (pattern.test(host)) return site;
    }
    return null;
}

function extractGalleryId(site: string, parsed: URL | null, fallbackId: unknown): string | null {
    if (site === TAILSPACE_SITE) {
        return parsed ? tailspaceIdFromUrl(parsed.toString()) : null;
    }

    const pathname = parsed ? parsed.pathname : "";
    let candidate: string | null = null;

    if (site === "nhentai" || site === "asmhentai" || site === "ehen" || site === "exhen") {
        const match = /\/g\/([0-9]+)/.exec(pathname);
        if (match) candidate = match[1];
    } else if (site === "hitomi") {
        const match = /(?:\/galleries\/|\/reader\/|-)([0-9]+)(?:\.html)?$/i.exec(pathname);
        if (match) candidate = match[1];
    } else if (site === "hentaifox" || site === "imhentai" || site === "hentaiera" || site === "hentaienvy") {
        const match = /\/gallery\/([0-9]+)/i.exec(pathname);
        if (match) candidate = match[1];
    } else if (site === "nhentai_com") {
        const match = /\/comic\/([^/?#]+)/i.exec(pathname);
        if (match) candidate = match[1];
    } else if (site === "mrm") {
        const match = /^\/([^/?#]+)\/?$/.exec(pathname);
        if (match && match[1].toLowerCase() !== "page") candidate = match[1];
    } else if (site === "luscious") {
        const match = /\/albums\/(?:[^/?#]*_)?([0-9]+)(?:\/|$)/i.exec(pathname);
        if (match) candidate = match[1];
    } else if (site === "hf") {
        const picMatch = /\/pictures\/user\/[^/?#]+\/([0-9]+)/i.exec(pathname);
        if (picMatch) {
            candidate = picMatch[1];
        } else {
            const userMatch = /\/(?:pictures\/)?user\/([^/?#]+)/i.exec(pathname);
            if (userMatch) candidate = userMatch[1];
        }
    }

    if (candidate === null && (typeof fallbackId === "string" || typeof fallbackId === "number")) {
        const rawFallback = String(fallbackId).trim();
        if (/^[0-9]+$/.test(rawFallback)) {
            candidate = rawFallback;
        }
    }

    if (!candidate || candidate.includes(GALLERY_KEY_SEPARATOR)) {
        return null;
    }
    if (/^[0-9]+$/.test(candidate)) {
        return candidate;
    }
    if ((site === "nhentai_com" || site === "mrm" || site === "hf") && SAFE_SLUG_ID.test(candidate)) {
        return candidate;
    }
    return null;
}

/**
 * Map a Hitomi-Downloader task/history row into nh-dw-2.0's canonical
 * `<site>:<id>` gallery key, or `null` when the site/id cannot be verified.
 */
export function mapHitomiTaskKey(task: HitomiTaskRecord | null | undefined): string | null {
    if (!task || typeof task !== "object") return null;

    const rawType = typeof task.type === "string" ? task.type.trim().toLowerCase() : "";
    if (rawType !== "" && !SAFE_SITE_SLUG.test(rawType)) {
        return null;
    }

    const parsedUrl = parseHttpUrl(task.url);
    const site = rawType !== "" ? rawType : inferSiteFromUrl(parsedUrl);
    if (!site || !SAFE_SITE_SLUG.test(site)) {
        return null;
    }

    const id = extractGalleryId(site, parsedUrl, task.gal_num ?? task.id);
    if (!id) return null;
    const key = composeGalleryKey(site, id);
    return key === "" ? null : key;
}

function isCompletedHitomiTask(task: HitomiTaskRecord): boolean {
    if (task.complete === false || task.done === false) return false;
    if (task.complete === true || task.done === true) return true;
    const status = typeof task.status === "string" ? task.status.trim().toLowerCase() : "";
    return status === "done" || status === "complete" || status === "completed" || status === "finished";
}

function normalizeEpochMillis(raw: unknown, fallbackNowMs: number): number {
    const num = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
    if (!Number.isFinite(num) || num <= 0) {
        return fallbackNowMs;
    }
    // Python time.time() exports seconds (~1.7e9); JS Date.now() is ms (~1.7e12).
    return num < 1e11 ? Math.round(num * 1000) : Math.round(num);
}

function basenameOfPath(rawPath: string): string {
    const trimmed = rawPath.trim().replace(/[\\/]+$/, "");
    if (!trimmed) return "";
    const parts = trimmed.split(/[\\/]/);
    return parts[parts.length - 1] || "";
}

function inferArtifactLabel(task: HitomiTaskRecord): string {
    if (typeof task.filename === "string" && task.filename.trim() !== "") {
        return basenameOfPath(task.filename);
    }
    if (typeof task.dir === "string" && task.dir.trim() !== "") {
        return basenameOfPath(task.dir);
    }
    if (Array.isArray(task.filenames) && task.filenames.length > 0 && typeof task.filenames[0] === "string") {
        const first = task.filenames[0].trim().replace(/[\\/]+$/, "");
        const segments = first.split(/[\\/]/).filter(Boolean);
        if (segments.length >= 2) {
            return segments[segments.length - 2];
        }
        if (segments.length === 1) {
            return segments[0];
        }
    }
    if (typeof task.title === "string" && task.title.trim() !== "") {
        return task.title.trim();
    }
    return "Hitomi-Downloader";
}

/**
 * Parse either JSONL (emitted by `scripts/nhdw_export.hds`) or a JSON
 * array/envelope (`{ tasks: [...] }`, emitted by `hitomi_server.api`).
 */
export function parseHitomiHistoryExport(rawText: string): ParsedHitomiHistoryExport {
    const text = typeof rawText === "string" ? rawText.trim() : "";
    if (!text) {
        return { records: [], skippedMalformed: 0 };
    }

    if (text.startsWith("[") || (text.startsWith("{") && !text.includes("\n"))) {
        try {
            const parsed = JSON.parse(text);
            if (Array.isArray(parsed)) {
                return { records: parsed.filter((r) => r && typeof r === "object"), skippedMalformed: 0 };
            }
            if (parsed && typeof parsed === "object") {
                if (Array.isArray((parsed as any).tasks)) {
                    return {
                        records: (parsed as any).tasks.filter((r: any) => r && typeof r === "object"),
                        skippedMalformed: 0
                    };
                }
                return { records: [parsed as HitomiTaskRecord], skippedMalformed: 0 };
            }
        } catch (_) {
            // Fall through to line-by-line JSONL parsing.
        }
    }

    const records: HitomiTaskRecord[] = [];
    let skippedMalformed = 0;
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
            const obj = JSON.parse(line);
            if (obj && typeof obj === "object" && !Array.isArray(obj)) {
                records.push(obj as HitomiTaskRecord);
            } else {
                skippedMalformed += 1;
            }
        } catch (_) {
            skippedMalformed += 1;
        }
    }
    return { records, skippedMalformed };
}

/**
 * Convert Hitomi task records into `nh-dw-2.0` `DownloadHistory` entries.
 * Strictly honors the green-check invariant: incomplete ("orange"), failed
 * ("red"), or queued/reading tasks are NEVER recorded as downloaded.
 */
export function hitomiTasksToHistory(
    records: HitomiTaskRecord[],
    nowMs: number = Date.now()
): DownloadHistory {
    const out: DownloadHistory = {};
    if (!Array.isArray(records)) return out;

    for (const task of records) {
        if (!task || typeof task !== "object" || !isCompletedHitomiTask(task)) {
            continue;
        }
        const key = mapHitomiTaskKey(task);
        if (!key) continue;
        const when = normalizeEpochMillis(task.timestamp, nowMs);
        const filename = inferArtifactLabel(task);
        const existing = out[key];
        if (!existing || when > existing.when) {
            out[key] = { filename, when };
        }
    }
    return out;
}

/**
 * Non-destructive union with existing extension history: local records always
 * win and nothing is ever deleted (delegates directly to `mergeImportedHistory`).
 */
export function mergeHitomiHistory(
    local: DownloadHistory,
    incoming: DownloadHistory
): { merged: DownloadHistory; addedCount: number } {
    const safeLocal = normalizeHistory(local);
    const merged = mergeImportedHistory(safeLocal, incoming);
    const addedCount = Math.max(0, Object.keys(merged).length - Object.keys(safeLocal).length);
    return { merged, addedCount };
}

function isLoopbackHostname(hostname: string): boolean {
    const lower = hostname.toLowerCase();
    return lower === "127.0.0.1" || lower === "localhost" || lower === "[::1]" || lower === "::1";
}

function normalizeValidatedUrls(urls: string[]): string[] {
    if (!Array.isArray(urls) || urls.length === 0) {
        throw new Error("At least one gallery URL is required.");
    }
    const clean: string[] = [];
    for (const raw of urls) {
        const parsed = parseHttpUrl(raw);
        if (!parsed) {
            throw new Error(`Invalid gallery URL (expected valid http/https URL): ${String(raw)}`);
        }
        clean.push(parsed.toString());
    }
    return clean;
}

/**
 * Build a loopback-only HTTP POST descriptor targeting `hitomi_server.api` in
 * the 2026-11-15 test build (`hitomi_server`, `hitomi_server.api`,
 * `hitomi_server.webkeys`). Refuses non-loopback origins so `X-Web-Key` and
 * cookie paths can never be sent off-machine.
 */
export function buildHitomiServerJobRequest(
    baseEndpoint: string,
    urls: string[],
    options: HitomiServerDispatchOptions = {}
): HitomiServerJobRequest {
    const endpoint = parseHttpUrl(baseEndpoint);
    if (!endpoint || !isLoopbackHostname(endpoint.hostname)) {
        throw new Error("Hitomi sidecar endpoint must be a loopback http://127.0.0.1 or localhost URL.");
    }
    const normalizedUrls = normalizeValidatedUrls(urls);
    const target = new URL("/api/tasks", endpoint.origin).toString();
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
    };
    if (typeof options.webKey === "string" && options.webKey.trim() !== "") {
        headers["X-Web-Key"] = options.webKey.trim();
    }
    const payload: Record<string, unknown> = { urls: normalizedUrls };
    if (typeof options.outputDir === "string" && options.outputDir.trim() !== "") {
        payload.dir = options.outputDir.trim();
    }
    if (typeof options.cookiesFile === "string" && options.cookiesFile.trim() !== "") {
        payload.cookies = options.cookiesFile.trim();
    }
    return {
        url: target,
        method: "POST",
        headers,
        body: JSON.stringify(payload),
    };
}

/**
 * Build a shell-free `string[]` `ArgumentList` for spawning `hitomi_cli`
 * (`hitomi_cli.main -> cli_session.Session.run_task -> download_hitomi` in the
 * 2026-11-15 test build) from C# `ProcessStartInfo.ArgumentList` or Node
 * `execFile`. Always inserts `--` before positional URLs and rejects leading
 * `-` arguments.
 */
export function buildHitomiCliArgv(
    urls: string[],
    options: HitomiCliDispatchOptions = {}
): string[] {
    const normalizedUrls = normalizeValidatedUrls(urls);
    const argv: string[] = [];
    if (typeof options.outputDir === "string" && options.outputDir.trim() !== "") {
        argv.push("--dir", options.outputDir.trim());
    }
    if (typeof options.cookiesFile === "string" && options.cookiesFile.trim() !== "") {
        argv.push("--cookies", options.cookiesFile.trim());
    }
    argv.push("--", ...normalizedUrls);
    return argv;
}
