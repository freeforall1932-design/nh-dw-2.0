// Translator Web UI / API configuration for Chromium's Library settings.
// The Translator owns translation jobs (5002); the Librarian is a separate
// search-only slot (5005), and the KoboldCpp model is separate again (5001).

export const TRANSLATOR_URL_STORAGE = "libraryTranslatorUrl";
export const TRANSLATOR_TOKEN_STORAGE = "libraryTranslatorToken";
export const TRANSLATOR_TOKEN_URL_STORAGE = "libraryTranslatorTokenUrl";

const API_SUFFIX = /\/api(?:\/(?:info|start|status|file|download|config|health|version|translate|extra\/version|library(?:\/(?:translate|thumb|search))?))?$/i;

function isLoopback(hostname: string): boolean {
    if (hostname === "localhost" || hostname === "[::1]" || hostname === "::1") return true;
    const parts = hostname.split(".");
    return parts.length === 4 && parts[0] === "127" && parts.slice(1).every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

/** Accept a Web UI base or one of its API routes; return a credential-free base. */
export function normalizeTranslatorUrl(raw: unknown): string {
    if (raw === undefined || raw === null) return "";
    if (typeof raw !== "string") throw new Error("Enter a valid Translator URL.");
    const value = raw.trim();
    if (!value) return "";
    if (value.includes("\\") || /[\u0000-\u0020\u007f]/.test(value)) {
        throw new Error("Enter a valid Translator URL without spaces or backslashes.");
    }
    let url: URL;
    try { url = new URL(value); }
    catch (_) { throw new Error("Enter a valid Translator URL beginning with https:// (or http://localhost)."); }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new Error("Translator URL must use HTTPS (or HTTP on localhost only).");
    }
    if (url.protocol === "http:" && !isLoopback(url.hostname)) {
        throw new Error("Use HTTPS for remote Translator URLs; HTTP is allowed only on localhost.");
    }
    if (!url.hostname) throw new Error("Enter a valid Translator URL with a hostname.");
    if (url.username || url.password) throw new Error("Translator URL must not contain embedded credentials; use the token field.");
    if (url.search || url.hash) throw new Error("Remove query parameters and fragments from the Translator URL; use the token field for authentication.");
    let path = url.pathname.replace(/\/+$/, "");
    path = path.replace(API_SUFFIX, "");
    return url.origin + path;
}

/** Tokens are optional, local-only secrets; reject values that cannot be sent safely as a header. */
export function normalizeTranslatorToken(raw: unknown): string {
    if (raw === undefined || raw === null) return "";
    if (typeof raw !== "string") throw new Error("Enter a valid Translator token.");
    const value = raw.trim();
    if (!value) return "";
    if (value.length > 2048 || /[^\x20-\x7e]/.test(value)) {
        throw new Error("Translator token must be printable ASCII without line breaks (up to 2048 characters).");
    }
    return value;
}

/** Build a route without discarding a reverse-proxy prefix. */
export function translatorApiUrl(base: string, route: string = "extra/version"): string {
    const clean = normalizeTranslatorUrl(base);
    if (!clean) throw new Error("Enter a Translator URL first.");
    if (!/^[a-z0-9/_-]+$/i.test(route)) throw new Error("Invalid Translator API route.");
    return clean + "/api/" + route.replace(/^\/+/, "");
}

export interface TranslatorProbeResult {
    slot: "translator" | "librarian";
    mode: "translator" | "librarian"; // compatibility alias for older /api/info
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

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function wrongSlot(): Error {
    return new Error("This is the Librarian slot (search-only). Use the Translator Web UI URL (usually 5002) for translation.");
}

function httpError(status: number, token: string): Error {
    if (status === 401) {
        return new Error(token
            ? "Translator API returned HTTP 401. Check the token configured on the server."
            : "Translator API returned HTTP 401. Enter the token from --token in Settings and try again.");
    }
    if (status === 403) return new Error("Translator API returned HTTP 403; access was denied. Check authentication and tunnel access.");
    return new Error("Translator API returned HTTP " + status + ". Use the Translator Web UI URL, not the KoboldCpp model URL.");
}

/** Opt-in fast health check. Older servers without /api/extra/version get one /api/info fallback. */
export async function probeTranslator(
    base: string,
    fetchImpl?: FetchLike,
    options: number | TranslatorProbeOptions = {},
    tokenOverride?: string
): Promise<TranslatorProbeResult> {
    const timeoutMs = typeof options === "number" ? options : (typeof options.timeoutMs === "number" ? options.timeoutMs : 8000);
    const token = normalizeTranslatorToken(typeof options === "number" ? tokenOverride : options.token);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (token) headers["X-Translator-Token"] = token;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timedOut = false;
    const timer = controller ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs) : null;
    const fetcher = fetchImpl || ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));

    async function request(route: string): Promise<Response> {
        try {
            return await fetcher(translatorApiUrl(base, route), {
                method: "GET",
                headers,
                credentials: "omit",
                cache: "no-store",
                redirect: "error",
                signal: controller ? controller.signal : undefined,
            });
        } catch (_) {
            if (timedOut) throw new Error("Translator connection timed out. Check the tunnel or open the Web UI.");
            throw new Error("Cannot reach the Translator API (network or CORS). You can still open the Web UI in a tab.");
        }
    }
    async function json(response: Response): Promise<any> {
        try {
            const type = response.headers && typeof response.headers.get === "function" ? response.headers.get("content-type") || "" : "";
            if (type && /text\/html/i.test(type)) throw new Error("HTML response");
            return await response.json();
        } catch (_) {
            if (timedOut) throw new Error("Translator connection timed out. Check the tunnel or open the Web UI.");
            throw new Error("This URL did not return JSON. Check the Translator tunnel or open the Web UI.");
        }
    }

    try {
        let response = await request("extra/version");
        let legacy = false;
        if (response.status === 404) {
            legacy = true;
            response = await request("info");
        }
        if (response.status < 200 || response.status >= 300) throw httpError(response.status, token);
        const payload = await json(response);
        if (!payload || typeof payload !== "object") {
            throw new Error("This URL did not return a Translator API response. Use the Translator Web UI URL, not the KoboldCpp model URL.");
        }
        if (legacy) {
            const mode = typeof payload.mode === "string" ? payload.mode.toLowerCase() : "";
            if (mode === "librarian") throw wrongSlot();
            if (mode !== "translator") throw new Error("This URL did not return a Translator API response. Use the Translator Web UI URL, not the KoboldCpp model URL.");
            return {
                slot: "translator", mode: "translator", version: null, legacy: true,
                modelConfigured: typeof payload.endpoint === "string" ? !!payload.endpoint.trim() : null,
                render: typeof payload.render === "boolean" ? payload.render : null,
                pillow: typeof payload.pillow === "boolean" ? payload.pillow : null,
            };
        }
        const slot = typeof payload.slot === "string" ? payload.slot.toLowerCase() : "";
        if (typeof payload.result !== "string" || payload.result.toLowerCase() !== "mangatranslator" || (slot !== "translator" && slot !== "librarian")) {
            throw new Error("This URL did not return a Translator API response. Use the Translator Web UI URL, not the KoboldCpp model URL.");
        }
        if (slot === "librarian") throw wrongSlot();
        return {
            slot: "translator", mode: "translator", version: typeof payload.version === "string" ? payload.version : null,
            legacy: false, modelConfigured: null, render: null, pillow: null,
        };
    } finally {
        if (timer !== null) clearTimeout(timer);
    }
}
