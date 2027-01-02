// Library Sorter slot client (koboldcpp `library-app/sorter.py serve`, port
// 5013) — the Librarian-side companion feature. Same cloned shape as
// redrawEndpoint.ts/upscaleEndpoint.ts: per-slot URL/token storage with the
// token bound to its URL, an identity-gated health probe, explicit uploads
// only, and every result saved as a NEW file (a sorted/reviewed Mihon backup
// the user restores in Mihon; the uploaded backup is never overwritten).
// Contract: koboldcpp `library-app/NHDW_WIRING.md` §3. This slot sorts and
// reviews; it never upscales (that is the 5012 slot) and it never sorts a
// local folder over HTTP (`media_folder_sort` is always false by design).
export const SORTER_URL_STORAGE = "librarySorterUrl";
export const SORTER_TOKEN_STORAGE = "librarySorterToken";
export const SORTER_TOKEN_URL_STORAGE = "librarySorterTokenUrl";

export type SorterFetch = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

export function normalizeSorterUrl(raw: unknown): string {
    if (raw == null || raw === "") return "";
    if (typeof raw !== "string") throw new Error("Enter a valid Sorter URL.");
    const value = raw.trim();
    if (!value || /[\\\u0000-\u0020\u007f]/.test(value)) throw new Error("Enter a valid Sorter URL without spaces or backslashes.");
    let url: URL;
    try { url = new URL(value); } catch (_) { throw new Error("Enter a valid Sorter URL beginning with https:// (or http://localhost)."); }
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const loopback = host === "localhost" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw new Error("Use HTTPS for remote Sorter URLs; HTTP is allowed only on localhost.");
    if (url.username || url.password || url.search || url.hash) throw new Error("Sorter URL must not contain credentials, query parameters, or fragments.");
    return url.origin + url.pathname.replace(/\/+$/, "");
}

function headers(token: string): HeadersInit { return token ? { "X-Library-Sorter-Token": token } : {}; }

export const SORTER_PROBE_TIMEOUT_MS = 15000;
// Model-backed routes (classify/sort/review) call the operator's KoboldCpp
// endpoint server-side; allow the same headroom as the upscale slot.
export const SORTER_TIMEOUT_MS = 300000;

async function fetchWithTimeout(fetchImpl: SorterFetch, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetchImpl(url, Object.assign({}, init, { signal: controller.signal }));
    } catch (error) {
        if (controller.signal.aborted) {
            throw new Error("Sorter request timed out after " + Math.round(timeoutMs / 1000) + " seconds.");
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
        400: "The Sorter slot rejected the file or options.",
        401: "The Sorter slot rejected the token. Enter the token from --token in Settings.",
        413: "The upload exceeds the Sorter slot's size limit.",
        502: "The Sorter slot could not reach its model endpoint or the model failed. Start the slot with --url pointing at KoboldCpp (or use offline mode).",
        500: "The Sorter slot encountered an unexpected server error.",
    };
    return new Error(statusMessages[response.status] || ("Sorter request failed (HTTP " + response.status + ")."));
}

function requireFile(file: File | Blob, what: string): void {
    if (!(file instanceof Blob)) throw new Error("Choose " + what + " first.");
    if (!file.size) throw new Error("The selected file must not be empty.");
}

function fileName(file: File | Blob, fallback: string): string {
    return file instanceof File && file.name ? file.name : fallback;
}

export interface SorterHealth {
    version: string;
    slot: "library-sorter";
    vision: boolean;
    model: string;
    reviewCategory: string;
    buckets: string[];
    sortMihonBackup: boolean;
    classifyImage: boolean;
    reviewAnswers: boolean;
    mediaReview: boolean;
    secondOpinion: boolean;
    /** Always false by design: a browser cannot hand over a local folder. */
    mediaFolderSort: boolean;
    /** Always false: upscaling is the separate 5012 slot. */
    upscale: boolean;
}

export async function probeSorter(base: string, token = "", fetchImpl: SorterFetch = fetch, timeoutMs: number = SORTER_PROBE_TIMEOUT_MS): Promise<SorterHealth> {
    const root = normalizeSorterUrl(base);
    if (!root) throw new Error("Save a Sorter URL first.");
    const response = await fetchWithTimeout(fetchImpl, root + "/api/extra/version", { method: "GET", headers: headers(token) }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    let data: any;
    try { data = await response.json(); } catch (_) { throw new Error("Sorter slot returned an invalid health response."); }
    if (!data || data.result !== "LibrarySorter" || data.slot !== "library-sorter" || typeof data.version !== "string") {
        throw new Error("This endpoint is not a compatible Library Sorter slot.");
    }
    const caps = data.capabilities && typeof data.capabilities === "object" ? data.capabilities : {};
    const rules = data.rules && typeof data.rules === "object" ? data.rules : {};
    return {
        version: data.version,
        slot: "library-sorter",
        vision: data.vision === true,
        model: typeof data.model === "string" ? data.model : "",
        reviewCategory: typeof data.review_category === "string" && data.review_category ? data.review_category : "Needs review",
        buckets: Array.isArray(rules.buckets) ? rules.buckets.filter((bucket: any) => typeof bucket === "string") : [],
        sortMihonBackup: caps.sort_mihon_backup === true,
        classifyImage: caps.classify_image === true,
        reviewAnswers: caps.review_answers === true,
        mediaReview: caps.media_review === true,
        secondOpinion: caps.second_opinion === true,
        mediaFolderSort: caps.media_folder_sort === true,
        upscale: caps.upscale === true,
    };
}

export type SorterDoctorStatus = "ok" | "warn" | "FAIL" | "skip" | "unknown";

export interface SorterDoctorCheck {
    name: string;
    status: SorterDoctorStatus;
    detail: string;
    hint: string;
}

export interface SorterDoctorReport {
    ok: boolean;
    failures: number;
    warnings: number;
    checks: SorterDoctorCheck[];
    next: string;
    checkedAt: string;
    source: string;
}

/**
 * `GET /api/doctor` — the slot's pre-flight (`sorter.py doctor` as JSON,
 * cached 30s server-side; do not poll faster than that). `skip` means
 * "not asked", not "fine" — render all four statuses distinctly.
 */
export async function fetchSorterDoctor(
    base: string, token = "", fetchImpl: SorterFetch = fetch, timeoutMs: number = SORTER_PROBE_TIMEOUT_MS,
): Promise<SorterDoctorReport> {
    const root = normalizeSorterUrl(base);
    if (!root) throw new Error("Save a Sorter URL first.");
    const response = await fetchWithTimeout(fetchImpl, root + "/api/doctor", { method: "GET", headers: headers(token) }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    let data: any;
    try { data = await response.json(); } catch (_) { throw new Error("Sorter slot returned an invalid doctor response."); }
    if (!data || !Array.isArray(data.checks)) throw new Error("Sorter slot returned an invalid doctor response.");
    const statuses: SorterDoctorStatus[] = ["ok", "warn", "FAIL", "skip"];
    return {
        ok: data.ok === true,
        failures: typeof data.failures === "number" && Number.isFinite(data.failures) ? data.failures : 0,
        warnings: typeof data.warnings === "number" && Number.isFinite(data.warnings) ? data.warnings : 0,
        checks: data.checks.filter((check: any) => check && typeof check.name === "string").map((check: any) => ({
            name: check.name,
            status: statuses.includes(check.status) ? check.status : "unknown",
            detail: typeof check.detail === "string" ? check.detail : "",
            hint: typeof check.hint === "string" ? check.hint : "",
        })),
        next: typeof data.next === "string" ? data.next : "",
        checkedAt: typeof data.checked_at === "string" ? data.checked_at : "",
        source: typeof data.source === "string" ? data.source : "",
    };
}

export interface SorterClassifyResult {
    bucket: string;
    source: string;
    confidence: number;
    why: string;
    needsReview: boolean;
    question: string;
    labels: Record<string, unknown>;
}

/** `POST /api/classify` — "where does this picture belong?" (one explicit image). */
export async function classifyImage(
    base: string, image: File | Blob, options: { escalate?: boolean } = {},
    token = "", fetchImpl: SorterFetch = fetch, timeoutMs: number = SORTER_TIMEOUT_MS,
): Promise<SorterClassifyResult> {
    const root = normalizeSorterUrl(base);
    if (!root) throw new Error("Save a Sorter URL first.");
    requireFile(image, "an image to classify");
    const body = new FormData();
    body.append("file", image, fileName(image, "image.png"));
    if (options.escalate) body.append("escalate", "1");
    const response = await fetchWithTimeout(fetchImpl, root + "/api/classify", { method: "POST", headers: headers(token), body }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    let data: any;
    try { data = await response.json(); } catch (_) { throw new Error("Sorter slot returned an invalid classify response."); }
    if (!data || typeof data.bucket !== "string" || !data.bucket) throw new Error("Sorter slot returned an invalid classify response.");
    return {
        bucket: data.bucket,
        source: typeof data.source === "string" ? data.source : "",
        confidence: typeof data.confidence === "number" && Number.isFinite(data.confidence) ? data.confidence : 0,
        why: typeof data.why === "string" ? data.why : "",
        needsReview: data.needs_review === true,
        question: typeof data.question === "string" ? data.question : "",
        labels: data.labels && typeof data.labels === "object" && !Array.isArray(data.labels) ? data.labels : {},
    };
}

export type SorterMode = "offline" | "metadata" | "auto" | "thumbnail";

export interface SorterQuestion {
    key: string;
    title: string;
    bucket: string;
    question: string;
    confidence: number;
    candidates: Array<{ bucket: string; p: number; why: string }>;
}

export interface SorterSortSummary {
    entries: number;
    buckets: Record<string, number>;
    review: number;
    questions: SorterQuestion[];
    rules: string[];
    dryRun: boolean;
}

export type SorterSortResult =
    | { kind: "plan"; summary: SorterSortSummary }
    | { kind: "backup"; blob: Blob; bucketsHeader: string | null; reviewHeader: string | null; jobHeader: string | null };

function normalizeQuestion(raw: any): SorterQuestion | null {
    if (!raw || typeof raw !== "object" || typeof raw.key !== "string" || !raw.key) return null;
    return {
        key: raw.key,
        title: typeof raw.title === "string" && raw.title ? raw.title : raw.key,
        // The slot's own sentence — the UI must show it verbatim (§3.2).
        bucket: typeof raw.bucket === "string" ? raw.bucket : "",
        question: typeof raw.question === "string" ? raw.question : "",
        confidence: typeof raw.confidence === "number" && Number.isFinite(raw.confidence) ? raw.confidence : 0,
        candidates: Array.isArray(raw.candidates)
            ? raw.candidates.filter((c: any) => c && typeof c.bucket === "string").map((c: any) => ({
                bucket: c.bucket,
                p: typeof c.p === "number" && Number.isFinite(c.p) ? c.p : 0,
                why: typeof c.why === "string" ? c.why : "",
            }))
            : [],
    };
}

/**
 * `POST /api/sort/mihon`. With `dryRun` the slot returns the JSON plan
 * (buckets + review questions) and no file is produced; otherwise it returns
 * restorable backup bytes with `X-Sorter-Buckets` / `X-Sorter-Review` /
 * `X-Sorter-Job` headers. The uploaded backup is never modified.
 */
export async function sortMihonBackup(
    base: string, backup: File | Blob,
    options: { mode?: SorterMode | string; dryRun?: boolean; allEntries?: boolean } = {},
    token = "", fetchImpl: SorterFetch = fetch, timeoutMs: number = SORTER_TIMEOUT_MS,
): Promise<SorterSortResult> {
    const root = normalizeSorterUrl(base);
    if (!root) throw new Error("Save a Sorter URL first.");
    requireFile(backup, "a Mihon backup (.tachibk)");
    const mode = String(options.mode || "auto").toLowerCase();
    if (mode !== "offline" && mode !== "metadata" && mode !== "auto" && mode !== "thumbnail") {
        throw new Error("Sorter mode must be offline, metadata, auto, or thumbnail.");
    }
    const body = new FormData();
    body.append("file", backup, fileName(backup, "backup.tachibk"));
    body.append("mode", mode);
    if (options.dryRun) body.append("dry_run", "1");
    if (options.allEntries) body.append("all_entries", "1");
    const response = await fetchWithTimeout(fetchImpl, root + "/api/sort/mihon", { method: "POST", headers: headers(token), body }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    const type = (response.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (options.dryRun) {
        if (type !== "application/json") throw new Error("Sorter slot returned an unexpected dry-run response; expected JSON.");
        let data: any;
        try { data = await response.json(); } catch (_) { throw new Error("Sorter slot returned an invalid dry-run response."); }
        if (!data || typeof data !== "object") throw new Error("Sorter slot returned an invalid dry-run response.");
        const buckets: Record<string, number> = {};
        if (data.buckets && typeof data.buckets === "object" && !Array.isArray(data.buckets)) {
            for (const [name, count] of Object.entries(data.buckets)) {
                if (typeof count === "number" && Number.isFinite(count)) buckets[name] = count;
            }
        }
        return {
            kind: "plan",
            summary: {
                entries: typeof data.entries === "number" && Number.isFinite(data.entries) ? data.entries : 0,
                buckets,
                review: typeof data.review === "number" && Number.isFinite(data.review) ? data.review : 0,
                questions: Array.isArray(data.questions)
                    ? data.questions.map(normalizeQuestion).filter((q: SorterQuestion | null): q is SorterQuestion => q !== null)
                    : [],
                rules: Array.isArray(data.rules) ? data.rules.filter((r: any) => typeof r === "string") : [],
                dryRun: data.dry_run === true,
            },
        };
    }
    if (type === "application/json") {
        // A JSON body here means the slot treated the call as a plan; never
        // report backup bytes that do not exist (the 400-on-JSON lesson from
        // the upscale slot's integration notes).
        throw new Error("Sorter slot returned a JSON plan instead of backup bytes. Turn off dry-run to receive the sorted backup.");
    }
    return {
        kind: "backup",
        blob: await response.blob(),
        bucketsHeader: response.headers.get("X-Sorter-Buckets"),
        reviewHeader: response.headers.get("X-Sorter-Review"),
        jobHeader: response.headers.get("X-Sorter-Job"),
    };
}

export interface SorterReviewQueue {
    pending: number;
    items: SorterQuestion[];
    buckets: string[];
    reviewCategory: string;
    rejectBucket: string;
    source: string;
}

/** `POST /api/review/queue` — pending yes/no questions, without re-asking the model. */
export async function fetchReviewQueue(
    base: string, sortedBackup: File | Blob, options: { job?: string } = {},
    token = "", fetchImpl: SorterFetch = fetch, timeoutMs: number = SORTER_TIMEOUT_MS,
): Promise<SorterReviewQueue> {
    const root = normalizeSorterUrl(base);
    if (!root) throw new Error("Save a Sorter URL first.");
    requireFile(sortedBackup, "the sorted backup");
    const body = new FormData();
    body.append("file", sortedBackup, fileName(sortedBackup, "sorted.tachibk"));
    if (options.job && options.job.trim()) body.append("job", options.job.trim());
    const response = await fetchWithTimeout(fetchImpl, root + "/api/review/queue", { method: "POST", headers: headers(token), body }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    let data: any;
    try { data = await response.json(); } catch (_) { throw new Error("Sorter slot returned an invalid review-queue response."); }
    if (!data || !Array.isArray(data.items)) throw new Error("Sorter slot returned an invalid review-queue response.");
    return {
        pending: typeof data.pending === "number" && Number.isFinite(data.pending) ? data.pending : data.items.length,
        items: data.items.map(normalizeQuestion).filter((q: SorterQuestion | null): q is SorterQuestion => q !== null),
        buckets: Array.isArray(data.buckets) ? data.buckets.filter((b: any) => typeof b === "string") : [],
        reviewCategory: typeof data.review_category === "string" && data.review_category ? data.review_category : "Needs review",
        rejectBucket: typeof data.reject_bucket === "string" ? data.reject_bucket : "",
        source: typeof data.source === "string" ? data.source : "",
    };
}

/** One review answer row: keep (`answer:true`), next bucket (`answer:false`), or straight to `bucket`. */
export interface SorterReviewAnswer {
    key?: string;
    keys?: string[];
    answer?: boolean;
    bucket?: string;
}

export function validateReviewAnswers(answers: SorterReviewAnswer[]): SorterReviewAnswer[] {
    if (!Array.isArray(answers)) throw new Error("Review answers must be an array.");
    return answers.map((row) => {
        if (!row || typeof row !== "object") throw new Error("Each review answer must be an object.");
        const clean: SorterReviewAnswer = {};
        if (typeof row.key === "string" && row.key) clean.key = row.key;
        if (Array.isArray(row.keys) && row.keys.length) {
            if (!row.keys.every((key) => typeof key === "string" && key)) throw new Error("Review answer keys must be non-empty strings.");
            clean.keys = row.keys.slice();
        }
        if (typeof row.answer === "boolean") clean.answer = row.answer;
        if (typeof row.bucket === "string" && row.bucket) clean.bucket = row.bucket;
        if (!clean.key && !clean.keys) throw new Error("Each review answer needs a key (or keys).");
        if (clean.answer == null && !clean.bucket) throw new Error("Each review answer needs an answer (true/false) or a bucket.");
        return clean;
    });
}

/** `POST /api/sort/review` — commit yes/no/bucket answers; returns reviewed backup bytes (new file). */
export async function submitReviewAnswers(
    base: string, sortedBackup: File | Blob, answers: SorterReviewAnswer[],
    options: { rejectBucket?: string; reviewCategory?: string } = {},
    token = "", fetchImpl: SorterFetch = fetch, timeoutMs: number = SORTER_TIMEOUT_MS,
): Promise<{ blob: Blob; bucketsHeader: string | null; reviewHeader: string | null }> {
    const root = normalizeSorterUrl(base);
    if (!root) throw new Error("Save a Sorter URL first.");
    requireFile(sortedBackup, "the sorted backup");
    const clean = validateReviewAnswers(answers);
    const body = new FormData();
    body.append("file", sortedBackup, fileName(sortedBackup, "sorted.tachibk"));
    body.append("answers", JSON.stringify(clean));
    if (options.rejectBucket && options.rejectBucket.trim()) body.append("reject_bucket", options.rejectBucket.trim());
    if (options.reviewCategory && options.reviewCategory.trim()) body.append("review_category", options.reviewCategory.trim());
    const response = await fetchWithTimeout(fetchImpl, root + "/api/sort/review", { method: "POST", headers: headers(token), body }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    return {
        blob: await response.blob(),
        bucketsHeader: response.headers.get("X-Sorter-Buckets"),
        reviewHeader: response.headers.get("X-Sorter-Review"),
    };
}
