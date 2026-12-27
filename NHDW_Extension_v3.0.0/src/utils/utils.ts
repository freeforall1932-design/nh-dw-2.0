import Tag from "./tag"

// Classify a thrown error / error string into a stable failure kind so the UI
// can label failures consistently (metadata vs Cloudflare vs image vs ZIP vs
// user cancellation) instead of showing a raw string.
export function classifyError(error: any): { kind: string; label: string } {
    const message = String(error && error.message !== undefined ? error.message : error);
    const msg = message.toLowerCase();
    if (msg.includes("abort") || msg.includes("cancel")) {
        return { kind: "cancelled", label: "Cancelled" };
    }
    if (msg.includes("cloudflare") || msg.includes("cf-challenge") || msg.includes("cf_challenge")) {
        return { kind: "cloudflare", label: "Cloudflare blocked" };
    }
    if (msg.includes("failed to fetch original image")
        || msg.includes("response too small")
        || msg.includes("unexpected content-type")
        || msg.includes("failed to download original image")
        || msg.includes("failed to save image")
        || msg.includes("gallery metadata was read")) {
        return { kind: "image", label: "Image fetch failed" };
    }
    if (msg.includes("unable to start download") || msg.includes("failed to start")) {
        return { kind: "zip", label: "Archive download failed" };
    }
    if (msg.includes("can't download") || msg.includes("unexpected response type") || msg.includes("unknown page format")) {
        return { kind: "metadata", label: "Metadata failed" };
    }
    return { kind: "unknown", label: "Error" };
}

// Readable text for a thrown value: Error objects contribute their message
// (String(new Error("x")) gives "Error: x" and a structured clone of one is an
// empty object), strings pass through, anything else is stringified.
export function errorMessage(error: any): string {
    if (error === undefined || error === null) return "";
    if (typeof error === "string") return error;
    if (error.message !== undefined) return String(error.message);
    return String(error);
}

// Escape text before embedding it in innerHTML so a gallery title containing
// quotes or HTML cannot break the markup (or inject content).
export function escapeHtml(text: string): string {
    return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export module utils
{
    // Clean a word, if replaceSpaces is true, all spaces are replaced by an underscore.
    // When the result would be empty, fallbackId (typically a gallery ID) is used
    // to produce "gallery-<id>" so the user can still identify the origin of the file.
    export function cleanName(name: string, replaceSpaces: boolean, fallbackId?: string): string {
        let newName = name.split('').filter(e => !invalidCharacter.includes(e)).join('');
        // Dots are only a problem at the end of a name (Windows silently strips
        // trailing dots/spaces, which makes "Vol. 1." and "Vol. 1" collide and
        // breaks "..."-only names). Interior dots ("Vol. 1", "1.5") are kept.
        newName = newName.trim().replace(/\.+$/, '').trim();
        if (replaceSpaces) {
            newName = newName.replace(/ +/g, '_');
        }
        // Windows reserves a handful of device names regardless of extension
        // (CON.zip, PRN.jpg, COM1.png, ...). Prefix them so Chrome can still
        // save the file instead of failing silently.
        if (reservedWindowsNames.has(newName.toUpperCase())) {
            newName = "_" + newName;
        }
        // A title made entirely of invalid characters (or spaces) would
        // produce an empty filename, which Chrome rejects. Fall back to a
        // safe placeholder so the download still starts; prefer the gallery
        // ID when one is available so the user can trace back the file.
        if (newName === "") {
            newName = fallbackId ? `gallery-${fallbackId}` : "untitled";
        }
        return newName;
    }

    export function cleanEmptyDelimiters(text: string): string {
        let s = text;
        // 1. Remove empty brackets/parentheses where the token inside was empty: [], (), {}
        s = s.replace(/\[\s*\]/g, "");
        s = s.replace(/\(\s*\)/g, "");
        s = s.replace(/\{\s*\}/g, "");
        // 2. Collapse repeated separators (hyphens, underscores, pipes, commas)
        s = s.replace(/(?:\s*-\s*){2,}/g, " - ");
        s = s.replace(/(?:\s*_\s*){2,}/g, " _ ");
        s = s.replace(/(?:\s*,\s*){2,}/g, ", ");
        s = s.replace(/(?:\s*\|\s*){2,}/g, " | ");
        // 3. Collapse multiple whitespace
        s = s.replace(/ +/g, " ");
        // 4. Trim leading and trailing separators and whitespace
        s = s.replace(/^[\s\-_,|]+/, "");
        s = s.replace(/[\s\-_,|]+$/, "");
        return s.trim();
    }

    export function getDownloadName(exampleString: string, prettyName: string, englishName: string, japaneseName: string, id: string, tags: Array<Tag>): string {
        let language = "";
        let artists : Array<string> = [];
        let groups : Array<string> = [];
        let characters : Array<string> = [];
        tags.forEach(function(e) {
            if (e.type === "group") groups.push(e.name);
            else if (e.type === "character") characters.push(e.name);
            else if (e.type === "artist") artists.push(e.name);
            else if (e.type === "language" && e.name !== "translated") language = e.name;
        });
        const values: Record<string, string> = {
            pretty: String(prettyName),
            english: String(englishName),
            japanese: String(japaneseName),
            id: String(id),
            group: groups.join(", "),
            artist: artists.join(", "),
            character: characters.join(", "),
            language: language
        };
        // Single pass with a replacer function: substituted text is never
        // rescanned (a title containing "{id}" stays literal) and "$"
        // sequences in titles/tags are not replacement patterns ($&, $$...).
        return cleanEmptyDelimiters(exampleString.replace(/\{(pretty|english|japanese|id|group|artist|character|language)\}/g,
            (_match: string, token: string) => values[token] !== undefined ? values[token] : _match));
    }

    let invalidCharacter: Array<string> = [
        '/', '\\', '?', '%', '*', ':', '|', '"', '<', '>'
    ]

    // Windows device names that cannot be used as file/folder names even with
    // an extension. Kept uppercase for case-insensitive matching.
    let reservedWindowsNames: Set<string> = new Set([
        "CON", "PRN", "AUX", "NUL",
        "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"
    ])
}