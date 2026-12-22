// Redraw slot client. Calls are deliberately explicit: callers must provide both
// the chosen image and a user-approved mask; this module never discovers/uploads pages.
export const REDRAW_URL_STORAGE = "libraryRedrawUrl";
export const REDRAW_TOKEN_STORAGE = "libraryRedrawToken";
export const REDRAW_TOKEN_URL_STORAGE = "libraryRedrawTokenUrl";

export type RedrawFetch = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

export function normalizeRedrawUrl(raw: unknown): string {
    if (raw == null || raw === "") return "";
    if (typeof raw !== "string") throw new Error("Enter a valid Redraw URL.");
    const value = raw.trim();
    if (!value || /[\\\u0000-\u0020\u007f]/.test(value)) throw new Error("Enter a valid Redraw URL without spaces or backslashes.");
    let url: URL;
    try { url = new URL(value); } catch (_) { throw new Error("Enter a valid Redraw URL beginning with https:// (or http://localhost)."); }
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const loopback = host === "localhost" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw new Error("Use HTTPS for remote Redraw URLs; HTTP is allowed only on localhost.");
    if (url.username || url.password || url.search || url.hash) throw new Error("Redraw URL must not contain credentials, query parameters, or fragments.");
    return url.origin + url.pathname.replace(/\/+$/, "");
}

function headers(token: string): HeadersInit { return token ? { "X-Redraw-Token": token } : {}; }

export const REDRAW_PROBE_TIMEOUT_MS = 15000;
export const REDRAW_TIMEOUT_MS = 120000;

async function fetchWithTimeout(fetchImpl: RedrawFetch, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetchImpl(url, Object.assign({}, init, { signal: controller.signal }));
    } catch (error) {
        if (controller.signal.aborted) {
            throw new Error("Redraw request timed out after " + Math.round(timeoutMs / 1000) + " seconds.");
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
        400: "Redraw rejected the image or mask (missing, invalid, or empty mask).",
        401: "Redraw rejected the token. Check the saved Redraw token.",
        413: "The upload exceeds Redraw's 64 MB limit.",
        422: "Redraw refused the result because the preservation check failed.",
        502: "Redraw could not reach its inpaint backend or the backend failed.",
        500: "Redraw encountered an unexpected server error.",
    };
    return new Error(statusMessages[response.status] || ("Redraw request failed (HTTP " + response.status + ")."));
}

export async function probeRedraw(base: string, token = "", fetchImpl: RedrawFetch = fetch, timeoutMs: number = REDRAW_PROBE_TIMEOUT_MS): Promise<{ version: string; slot: "redraw" }> {
    const root = normalizeRedrawUrl(base);
    if (!root) throw new Error("Save a Redraw URL first.");
    const response = await fetchWithTimeout(fetchImpl, root + "/api/extra/version", { method: "GET", headers: headers(token) }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    let data: any;
    try { data = await response.json(); } catch (_) { throw new Error("Redraw returned an invalid health response."); }
    if (!data || data.result !== "RedrawHarness" || data.slot !== "redraw" || typeof data.version !== "string") throw new Error("This endpoint is not a compatible Redraw slot.");
    return { version: data.version, slot: "redraw" };
}

/** Submit user-selected files. Output is a PNG Blob and is never saved over the source. */
export async function redrawImage(base: string, image: File, mask: File, token = "", fetchImpl: RedrawFetch = fetch, timeoutMs: number = REDRAW_TIMEOUT_MS): Promise<Blob> {
    const root = normalizeRedrawUrl(base);
    if (!root) throw new Error("Save a Redraw URL first.");
    if (!(image instanceof Blob) || !(mask instanceof Blob)) throw new Error("Choose both an image and an approved mask.");
    if (!image.size || !mask.size) throw new Error("The image and mask must not be empty.");
    const body = new FormData();
    body.append("image", image, image instanceof File ? image.name : "image.png");
    body.append("mask", mask, mask instanceof File ? mask.name : "mask.png");
    const response = await fetchWithTimeout(fetchImpl, root + "/api/redraw", { method: "POST", headers: headers(token), body }, timeoutMs);
    if (!response.ok) throw await responseError(response);
    const type = (response.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (type !== "image/png") throw new Error("Redraw returned an unexpected file type; expected image/png.");
    return response.blob();
}
