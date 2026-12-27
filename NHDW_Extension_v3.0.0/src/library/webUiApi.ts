import { FetchLike, normalizeWebUiToken, webUiApiUrl } from "./translatorEndpoint";

export interface WebUiRequestOptions {
    label?: string;
    token?: string;
    timeoutMs?: number;
    method?: string;
    headers?: Record<string, string>;
    query?: Record<string, string | number | boolean | null | undefined>;
    json?: unknown;
    body?: BodyInit | null;
    fetchImpl?: FetchLike;
}

/** Percent-encode spaces as %20 (the backend's search handler uses unquote, not unquote_plus). */
export function encodeWebUiQuery(query: Record<string, string | number | boolean | null | undefined> = {}): string {
    const parts: string[] = [];
    for (const key of Object.keys(query)) {
        const value = query[key];
        if (value === undefined || value === null || value === "") continue;
        parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(value)));
    }
    return parts.join("&");
}

// Per-response abort handle, kept so a body reader can arm its own timeout.
// The header-phase timer is cleared as soon as fetch settles, so a caller that
// uses the raw Response never gets a stale timer that later misreports a read.
const requests = new WeakMap<Response, { controller: AbortController | null; timeoutMs: number }>();

interface BodyTimeout { stop(): void; timedOut(): boolean; }

function armBodyTimeout(response: Response): BodyTimeout {
    const info = requests.get(response);
    requests.delete(response);
    if (!info || !info.controller) return { stop() {}, timedOut: () => false };
    let timedOut = false;
    const controller = info.controller;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, info.timeoutMs);
    return { stop: () => clearTimeout(timer), timedOut: () => timedOut };
}

export async function webUiRequest(base: string, route: string, options: WebUiRequestOptions = {}): Promise<Response> {
    const label = options.label || "Translator";
    const token = normalizeWebUiToken(options.token, label);
    const timeoutMs = typeof options.timeoutMs === "number" && options.timeoutMs > 0 ? options.timeoutMs : 15000;
    const query = encodeWebUiQuery(options.query);
    const url = webUiApiUrl(base, route, label) + (query ? "?" + query : "");
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timedOut = false;
    const timer = controller ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs) : null;
    const headers: Record<string, string> = Object.assign({ Accept: "application/json" }, options.headers || {});
    if (token) headers["X-Translator-Token"] = token;
    let body = options.body === undefined ? null : options.body;
    if (options.json !== undefined) {
        body = JSON.stringify(options.json);
        headers["Content-Type"] = "application/json";
    }
    const fetcher = options.fetchImpl || ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
    try {
        const response = await fetcher(url, {
            method: options.method || "GET", headers, body, credentials: "omit", cache: "no-store", redirect: "error",
            signal: controller ? controller.signal : undefined,
        });
        // Headers arrived: stop the header-phase timer. Body reads re-arm it.
        if (timer !== null) clearTimeout(timer);
        if (response && typeof response === "object") requests.set(response, { controller, timeoutMs });
        return response;
    } catch (_) {
        if (timer !== null) clearTimeout(timer);
        if (timedOut) throw new Error(label + " request timed out. Check the tunnel or open the Web UI.");
        throw new Error("Cannot reach the " + label + " API (network or CORS). You can still open the Web UI in a tab.");
    }
}

function responseError(status: number, label: string, token: string, detail: string = ""): Error {
    if (status === 401) return new Error(token
        ? label + " API returned HTTP 401. Check the token configured on the server."
        : label + " API returned HTTP 401. Enter the token from --token in Settings and try again.");
    if (status === 403) return new Error(label + " API returned HTTP 403; access was denied. Check authentication and tunnel access.");
    if (status === 404) return new Error(detail || label + " API returned HTTP 404; the requested item or job was not found.");
    return new Error(detail || label + " API returned HTTP " + status + ".");
}

async function errorDetail(response: Response): Promise<string> {
    try {
        const type = response.headers && typeof response.headers.get === "function" ? response.headers.get("content-type") || "" : "";
        if (type && /text\/html/i.test(type)) return "";
        const data = await response.json();
        return data && typeof data.error === "string" ? data.error.slice(0, 500) : "";
    } catch (_) { return ""; }
}

export async function readWebUiJson(response: Response, label: string = "Translator", token: string = ""): Promise<any> {
    if (!response || typeof response.status !== "number") throw new Error(label + " API returned an unreadable response.");
    const bodyTimeout = armBodyTimeout(response);
    try {
        if (response.status < 200 || response.status >= 300) {
            const detail = await errorDetail(response);
            throw responseError(response.status, label, token, detail);
        }
        const type = response.headers && typeof response.headers.get === "function" ? response.headers.get("content-type") || "" : "";
        if (type && /text\/html/i.test(type)) throw new Error("This URL did not return JSON. Check the " + label + " tunnel or open the Web UI.");
        let data: any;
        try { data = await response.json(); } catch (_) { throw new Error("This URL did not return JSON. Check the " + label + " tunnel or open the Web UI."); }
        if (!data || typeof data !== "object") throw new Error("This URL did not return JSON. Check the " + label + " tunnel or open the Web UI.");
        if (typeof data.error === "string" && data.error) throw new Error(data.error.slice(0, 500));
        return data;
    } catch (error) {
        if (bodyTimeout.timedOut()) throw new Error(label + " request timed out. Check the tunnel or open the Web UI.");
        throw error;
    } finally { bodyTimeout.stop(); }
}

export async function readWebUiBlob(response: Response, label: string = "Translator", token: string = ""): Promise<Blob> {
    if (!response || typeof response.status !== "number") throw new Error(label + " API returned an unreadable response.");
    const bodyTimeout = armBodyTimeout(response);
    try {
        if (response.status < 200 || response.status >= 300) {
            const detail = await errorDetail(response);
            if (response.status === 404 && label === "Translator" && detail === "not found") throw new Error("Translator could not find this output (HTTP 404).");
            throw responseError(response.status, label, token, detail);
        }
        const type = response.headers && typeof response.headers.get === "function" ? response.headers.get("content-type") || "" : "";
        if (type && /text\/html/i.test(type)) throw new Error("This URL returned HTML instead of a file. Check the " + label + " tunnel.");
        try { const blob = await response.blob(); if (!blob || blob.size === 0) throw new Error("empty file"); return blob; }
        catch (_) { throw new Error(label + " returned an empty or unreadable file."); }
    } catch (error) {
        if (bodyTimeout.timedOut()) throw new Error(label + " request timed out. Check the tunnel or open the Web UI.");
        throw error;
    } finally { bodyTimeout.stop(); }
}
