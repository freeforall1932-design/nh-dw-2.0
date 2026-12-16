// Shared Web UI endpoint rules for Chromium's separate Translator and Librarian slots.
// Translator owns jobs (5002); Librarian is search-only (5005); KoboldCpp is separate (5001).

export const TRANSLATOR_URL_STORAGE = "libraryTranslatorUrl";
export const TRANSLATOR_TOKEN_STORAGE = "libraryTranslatorToken";
export const TRANSLATOR_TOKEN_URL_STORAGE = "libraryTranslatorTokenUrl";
export const LIBRARIAN_URL_STORAGE = "libraryLibrarianUrl";
export const LIBRARIAN_TOKEN_STORAGE = "libraryLibrarianToken";
export const LIBRARIAN_TOKEN_URL_STORAGE = "libraryLibrarianTokenUrl";

const API_SUFFIX = /\/api(?:\/(?:info|start|status|file|download|config|health|version|translate|extra\/version|library(?:\/(?:translate|thumb|search))?))?$/i;

function isLoopback(hostname: string): boolean {
    if (hostname === "localhost" || hostname === "[::1]" || hostname === "::1") return true;
    const parts = hostname.split(".");
    return parts.length === 4 && parts[0] === "127" && parts.slice(1).every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

/** Accept a Web UI base or one of its API routes; return a credential-free base. */
export function normalizeWebUiUrl(raw: unknown, label: string = "Translator"): string {
    if (raw === undefined || raw === null) return "";
    if (typeof raw !== "string") throw new Error("Enter a valid " + label + " URL.");
    const value = raw.trim();
    if (!value) return "";
    if (value.includes("\\") || /[\u0000-\u0020\u007f]/.test(value)) {
        throw new Error("Enter a valid " + label + " URL without spaces or backslashes.");
    }
    let url: URL;
    try { url = new URL(value); }
    catch (_) { throw new Error("Enter a valid " + label + " URL beginning with https:// (or http://localhost)."); }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new Error(label + " URL must use HTTPS (or HTTP on localhost only).");
    }
    if (url.protocol === "http:" && !isLoopback(url.hostname)) {
        throw new Error("Use HTTPS for remote " + label + " URLs; HTTP is allowed only on localhost.");
    }
    if (!url.hostname) throw new Error("Enter a valid " + label + " URL with a hostname.");
    if (url.username || url.password) throw new Error(label + " URL must not contain embedded credentials; use the token field.");
    if (url.search || url.hash) throw new Error("Remove query parameters and fragments from the " + label + " URL; use the token field for authentication.");
    let path = url.pathname.replace(/\/+$/, "");
    path = path.replace(API_SUFFIX, "");
    return url.origin + path;
}

export function normalizeTranslatorUrl(raw: unknown): string { return normalizeWebUiUrl(raw, "Translator"); }
export function normalizeLibrarianUrl(raw: unknown): string { return normalizeWebUiUrl(raw, "Librarian"); }

/** Tokens are optional, local-only secrets; reject values that cannot be sent safely as a header. */
export function normalizeWebUiToken(raw: unknown, label: string = "Translator"): string {
    if (raw === undefined || raw === null) return "";
    if (typeof raw !== "string") throw new Error("Enter a valid " + label + " token.");
    const value = raw.trim();
    if (!value) return "";
    if (value.length > 2048 || /[^\x20-\x7e]/.test(value)) {
        throw new Error(label + " token must be printable ASCII without line breaks (up to 2048 characters).");
    }
    return value;
}

export function normalizeTranslatorToken(raw: unknown): string { return normalizeWebUiToken(raw, "Translator"); }
export function normalizeLibrarianToken(raw: unknown): string { return normalizeWebUiToken(raw, "Librarian"); }

/** Build a route without discarding a reverse-proxy prefix. */
export function webUiApiUrl(base: string, route: string = "extra/version", label: string = "Translator"): string {
    const clean = normalizeWebUiUrl(base, label);
    if (!clean) throw new Error("Enter a " + label + " URL first.");
    if (!/^[a-z0-9/_-]+$/i.test(route)) throw new Error("Invalid " + label + " API route.");
    return clean + "/api/" + route.replace(/^\/+/, "");
}

export function translatorApiUrl(base: string, route: string = "extra/version"): string { return webUiApiUrl(base, route, "Translator"); }
export function librarianApiUrl(base: string, route: string = "extra/version"): string { return webUiApiUrl(base, route, "Librarian"); }

export type WebUiSlot = "translator" | "librarian";

export interface TranslatorProbeResult {
    slot: WebUiSlot;
    mode: WebUiSlot;
    version: string | null;
    legacy: boolean;
    modelConfigured: boolean | null;
    render: boolean | null;
    pillow: boolean | null;
}

export interface TranslatorProbeOptions {
    token?: string;
    timeoutMs?: number;
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function wrongSlot(expected: WebUiSlot): Error {
    if (expected === "translator") {
        return new Error("This is the Librarian slot (search-only). Use the Translator Web UI URL (usually 5002) for translation.");
    }
    return new Error("This is the Translator slot. Use the Librarian Web UI URL (usually 5005) for search.");
}

function httpError(status: number, token: string, label: string): Error {
    if (status === 401) {
        return new Error(token
            ? label + " API returned HTTP 401. Check the token configured on the server."
            : label + " API returned HTTP 401. Enter the token from --token in Settings and try again.");
    }
    if (status === 403) return new Error(label + " API returned HTTP 403; access was denied. Check authentication and tunnel access.");
    return new Error(label + " API returned HTTP " + status + ". Use the " + label + " Web UI URL, not the KoboldCpp model URL.");
}

async function probeWebUiSlot(
    base: string,
    expected: WebUiSlot,
    fetchImpl?: FetchLike,
    options: number | TranslatorProbeOptions = {},
    tokenOverride?: string
): Promise<TranslatorProbeResult> {
    const label = expected === "translator" ? "Translator" : "Librarian";
    const timeoutMs = typeof options === "number" ? options : (typeof options.timeoutMs === "number" ? options.timeoutMs : 8000);
    const token = normalizeWebUiToken(typeof options === "number" ? tokenOverride : options.token, label);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (token) headers["X-Translator-Token"] = token;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timedOut = false;
    const timer = controller ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs) : null;
    const fetcher = fetchImpl || ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));

    async function request(route: string): Promise<Response> {
        try {
            return await fetcher(webUiApiUrl(base, route, label), {
                method: "GET", headers, credentials: "omit", cache: "no-store", redirect: "error",
                signal: controller ? controller.signal : undefined,
            });
        } catch (_) {
            if (timedOut) throw new Error(label + " connection timed out. Check the tunnel or open the Web UI.");
            throw new Error("Cannot reach the " + label + " API (network or CORS). You can still open the Web UI in a tab.");
        }
    }
    async function json(response: Response): Promise<any> {
        try {
            const type = response.headers && typeof response.headers.get === "function" ? response.headers.get("content-type") || "" : "";
            if (type && /text\/html/i.test(type)) throw new Error("HTML response");
            return await response.json();
        } catch (_) {
            if (timedOut) throw new Error(label + " connection timed out. Check the tunnel or open the Web UI.");
            throw new Error("This URL did not return JSON. Check the " + label + " tunnel or open the Web UI.");
        }
    }

    try {
        let response = await request("extra/version");
        let legacy = false;
        if (response.status === 404) { legacy = true; response = await request("info"); }
        if (response.status < 200 || response.status >= 300) throw httpError(response.status, token, label);
        const payload = await json(response);
        if (!payload || typeof payload !== "object") {
            throw new Error("This URL did not return a " + label + " API response. Use the " + label + " Web UI URL, not the KoboldCpp model URL.");
        }
        if (legacy) {
            const mode = typeof payload.mode === "string" ? payload.mode.toLowerCase() : "";
            if (mode === "translator" || mode === "librarian") {
                if (mode !== expected) throw wrongSlot(expected);
                return {
                    slot: expected, mode: expected, version: null, legacy: true,
                    modelConfigured: typeof payload.endpoint === "string" ? !!payload.endpoint.trim() : null,
                    render: typeof payload.render === "boolean" ? payload.render : null,
                    pillow: typeof payload.pillow === "boolean" ? payload.pillow : null,
                };
            }
            throw new Error("This URL did not return a " + label + " API response. Use the " + label + " Web UI URL, not the KoboldCpp model URL.");
        }
        const slot = typeof payload.slot === "string" ? payload.slot.toLowerCase() : "";
        if (typeof payload.result !== "string" || payload.result.toLowerCase() !== "mangatranslator" || (slot !== "translator" && slot !== "librarian")) {
            throw new Error("This URL did not return a " + label + " API response. Use the " + label + " Web UI URL, not the KoboldCpp model URL.");
        }
        if (slot !== expected) throw wrongSlot(expected);
        return {
            slot: expected, mode: expected, version: typeof payload.version === "string" ? payload.version : null,
            legacy: false, modelConfigured: null, render: null, pillow: null,
        };
    } finally {
        if (timer !== null) clearTimeout(timer);
    }
}

/** Opt-in fast health check; 404 alone permits one legacy /api/info fallback. */
export async function probeTranslator(base: string, fetchImpl?: FetchLike, options: number | TranslatorProbeOptions = {}, tokenOverride?: string): Promise<TranslatorProbeResult> {
    return probeWebUiSlot(base, "translator", fetchImpl, options, tokenOverride);
}

export async function probeLibrarian(base: string, fetchImpl?: FetchLike, options: number | TranslatorProbeOptions = {}): Promise<TranslatorProbeResult> {
    return probeWebUiSlot(base, "librarian", fetchImpl, options);
}
