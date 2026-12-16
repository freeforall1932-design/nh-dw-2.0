import { FetchLike, normalizeTranslatorToken } from "./translatorEndpoint";
import { readWebUiBlob, readWebUiJson, webUiRequest } from "./webUiApi";

export type TranslationState = "queued" | "running" | "done" | "done-errors" | "error";
export type TranslationFileState = "queued" | "running" | "done" | "error";

export interface TranslationFile {
    name: string;
    state: TranslationFileState;
    pages: number;
    segments: number;
    error: string;
    outputs: string[];
}

export interface TranslationStatus {
    id: string;
    state: TranslationState;
    to: string;
    files: TranslationFile[];
    log: string[];
}

export interface LibraryTranslationOptions {
    keys: string[];
    to?: string;
    scope?: "cover" | "full";
    render?: boolean;
    token?: string;
    timeoutMs?: number;
}

export function normalizeLibraryKeys(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const value of raw) {
        if (typeof value !== "string") continue;
        const key = value.trim();
        if (!key || key.length > 1024 || /[\u0000-\u001f\u007f]/.test(key) || seen.has(key)) continue;
        seen.add(key);
        out.push(key);
    }
    return out;
}

export function normalizeTranslationLanguage(raw: unknown): string {
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value) return "en";
    if (value.length > 64 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error("Enter a target language of up to 64 characters.");
    return value;
}

export function safeOutputName(raw: unknown): string | null {
    if (typeof raw !== "string") return null;
    const name = raw.trim();
    if (!name || name === "." || name === ".." || name.length > 255 || /[\\/\u0000-\u001f\u007f]/.test(name)) return null;
    return name;
}

export function isTerminalTranslation(state: string): boolean {
    return state === "done" || state === "done-errors" || state === "error";
}

export interface UploadTranslationOptions { files: File[]; to?: string; render?: boolean; token?: string; timeoutMs?: number; dpi?: number; think?: boolean; forceScan?: boolean; }

/** The current Web UI does not decode output filenames; ASCII upload stems stay downloadable. */
export function safeUploadFileName(raw: string): string {
    const base = String(raw || "").split(/[\\/]/).pop() || "page";
    const dot = base.lastIndexOf(".");
    const stem = (dot > 0 ? base.slice(0, dot) : base).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 150) || "page";
    const ext = dot > 0 ? base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10) : "";
    return stem + (ext ? "." + ext : "");
}

export function supportedTranslationFile(file: File): boolean {
    if (!file || typeof file.name !== "string") return false;
    return /\.(?:png|jpe?g|webp|gif|bmp|tiff?|avif|pdf)$/i.test(file.name);
}

export async function startUploadTranslation(base: string, options: UploadTranslationOptions, fetchImpl?: FetchLike): Promise<string> {
    if (!Array.isArray(options.files) || options.files.length === 0) throw new Error("Choose at least one page or PDF first.");
    if (options.files.length > 200) throw new Error("Upload at most 200 files per job.");
    const token = normalizeTranslatorToken(options.token);
    const body = new FormData();
    const seen = new Set<string>();
    for (const file of options.files) {
        if (!file || typeof file.name !== "string" || !file.size) throw new Error("One selected file is empty or unreadable; nothing was uploaded.");
        if (!supportedTranslationFile(file)) throw new Error("Choose images or PDFs only; nothing was uploaded.");
        const safe = safeUploadFileName(file.name); let name = safe; let suffix = 2;
        while (seen.has(name.toLowerCase())) { const dot = safe.lastIndexOf("."); const stem = dot > 0 ? safe.slice(0, dot) : safe; const ext = dot > 0 ? safe.slice(dot) : ""; name = stem + "_" + suffix++ + ext; }
        seen.add(name.toLowerCase()); body.append("files", file, name);
    }
    body.append("to", normalizeTranslationLanguage(options.to));
    body.append("render", options.render === true ? "true" : "false");
    if (options.dpi && Number.isFinite(options.dpi) && options.dpi > 0) body.append("dpi", String(Math.min(600, Math.round(options.dpi))));
    if (options.think === true) body.append("think", "true");
    if (options.forceScan === true) body.append("force_scan", "true");
    const response = await webUiRequest(base, "start", { label: "Translator", token, timeoutMs: options.timeoutMs || 60000, method: "POST", body, fetchImpl, headers: { Accept: "application/json" } });
    const data = await readWebUiJson(response, "Translator", token);
    if (typeof data.id !== "string" || !data.id.trim()) throw new Error("Translator did not return a job id.");
    return data.id.trim();
}

export async function startLibraryTranslation(base: string, options: LibraryTranslationOptions, fetchImpl?: FetchLike): Promise<string> {
    const keys = normalizeLibraryKeys(options.keys);
    if (keys.length === 0) throw new Error("Select at least one Librarian item or enter a library key first.");
    if (keys.length > 200) throw new Error("Translate at most 200 library items per job.");
    const to = normalizeTranslationLanguage(options.to);
    const scope = options.scope === "full" ? "full" : "cover";
    const token = normalizeTranslatorToken(options.token);
    const response = await webUiRequest(base, "library/translate", {
        label: "Translator", token, timeoutMs: options.timeoutMs || 15000, method: "POST", fetchImpl,
        json: { keys, to, scope, render: options.render === true },
    });
    const data = await readWebUiJson(response, "Translator", token);
    if (typeof data.id !== "string" || !data.id.trim()) throw new Error("Translator did not return a job id.");
    return data.id.trim();
}

function fileState(raw: unknown): TranslationFileState {
    return raw === "done" || raw === "error" || raw === "running" ? raw : "queued";
}

export async function getTranslationStatus(base: string, id: string, token: string = "", fetchImpl?: FetchLike, timeoutMs: number = 15000): Promise<TranslationStatus> {
    if (typeof id !== "string" || !id.trim() || id.length > 200) throw new Error("Enter a valid translation job id.");
    const cleanToken = normalizeTranslatorToken(token);
    const response = await webUiRequest(base, "status", { label: "Translator", token: cleanToken, timeoutMs, fetchImpl, query: { id: id.trim() } });
    const data = await readWebUiJson(response, "Translator", cleanToken);
    const state = data.state === "queued" || data.state === "running" || data.state === "done" || data.state === "done-errors" || data.state === "error" ? data.state : "queued";
    const files: TranslationFile[] = Array.isArray(data.files) ? data.files.filter((file: any) => file && typeof file.name === "string").map((file: any) => ({
        name: file.name,
        state: fileState(file.state),
        pages: typeof file.pages === "number" && Number.isFinite(file.pages) ? Math.max(0, file.pages) : 0,
        segments: typeof file.segments === "number" && Number.isFinite(file.segments) ? Math.max(0, file.segments) : 0,
        error: typeof file.error === "string" ? file.error : "",
        outputs: Array.isArray(file.outputs) ? file.outputs.map(safeOutputName).filter((name: string | null): name is string => name !== null) : [],
    })) : [];
    return {
        id: typeof data.id === "string" ? data.id : id.trim(), state,
        to: typeof data.to === "string" ? data.to : "",
        files,
        log: Array.isArray(data.log) ? data.log.filter((line: any) => typeof line === "string").slice(-80) : [],
    };
}

export async function downloadTranslationFile(base: string, id: string, name: string, token: string = "", fetchImpl?: FetchLike): Promise<{ name: string; blob: Blob }> {
    const clean = safeOutputName(name);
    if (!clean) throw new Error("This output filename is unsafe; it was not downloaded.");
    const cleanToken = normalizeTranslatorToken(token);
    const response = await webUiRequest(base, "file", {
        label: "Translator", token: cleanToken, timeoutMs: 30000, fetchImpl,
        query: { id, name: clean }, headers: { Accept: "*/*" },
    });
    try { return { name: clean, blob: await readWebUiBlob(response, "Translator", cleanToken) }; }
    catch (error) {
        if (response.status === 404 && encodeURIComponent(clean) !== clean) throw new Error("Translator could not find this output. This Web UI does not decode spaces or Unicode in output filenames; update the Web UI or upload files with simple ASCII names.");
        throw error;
    }
}
