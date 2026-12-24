#!/usr/bin/env node
// Real-browser end-to-end test for NHentai Downloader (MV3).
//
// Launches a real Chromium-based browser with the built extension loaded and
// drives it over the Chrome DevTools Protocol with zero npm dependencies
// (Node 18+ fetch + WebSocket). This is the automated stand-in for the manual
// Chrome/Brave end-to-end download test from the backlog: everything except
// nhentai.net's own network (Cloudflare-gated / unreachable from CI sandboxes)
// runs for real — service worker startup, extension pages, the offscreen
// document, JSZip, URL.createObjectURL, chrome.downloads, and the ZIP on disk.
//
// nhentai.net is simulated locally: the browser maps nhentai.net / i*.nhentai.net
// to 127.0.0.1 (--host-resolver-rules) and a local HTTPS fixture server on port
// 443 answers with certificate errors ignored. The extension's real fetch()
// calls therefore hit this server — no code is monkey-patched on the happy
// path (a patched-fetch fallback exists for environments where the certificate
// bypass does not apply to extension pages).
//
// Binding port 443 normally needs privileges: run this script with
// sudo / elevated rights to include the content-script and real-fetch tests;
// without it those sections are skipped with a hint.
//
// Usage:
//   node scripts/e2e-browser.js --extension ../NHDW_Extension_v3.0.0 [--browser /path/to/chromium] [--nss-libs /dir] [--headed|--headless]
//
// Environment:
//   BROWSER_BIN     browser binary (Chrome, Chromium, or Brave)
//   NSS_LIBS        directory containing libnss3.so etc. (needed only for
//                   serverless Chromium builds such as @sparticuz/chromium;
//                   its bin/al2023.tar.br is extracted automatically)
//   EXTENSION_DIR   unpacked extension folder
//   NHDW_BROWSER_HEADLESS=1 forces --headless=new; =0 forces headed mode.
//                   By default the script uses headed mode when a display is
//                   present, headed mode under xvfb-run when available, and
//                   only falls back to headless when no display/Xvfb exists.
//
// Exit code 0 = all tests passed (or skipped with a clear reason).

const fs = require("fs");
const os = require("os");
const path = require("path");
const https = require("https");
const net = require("net");
const { spawn, spawnSync } = require("child_process");

// ---------------------------------------------------------------------------
// arguments / environment
// ---------------------------------------------------------------------------
function argValue(name) {
    const i = process.argv.indexOf(name);
    if (i !== -1 && i + 1 < process.argv.length) return process.argv[i + 1];
    return undefined;
}
const EXTENSION_DIR = argValue("--extension") || process.env.EXTENSION_DIR || path.join(__dirname, "..", "..", "NHDW_Extension_v3.0.0");
const BROWSER_ARG = argValue("--browser") || process.env.BROWSER_BIN;
const NSS_LIBS_ARG = argValue("--nss-libs") || process.env.NSS_LIBS;
const FORCE_HEADLESS = process.argv.includes("--headless") || process.env.NHDW_BROWSER_HEADLESS === "1";
const FORCE_HEADED = process.argv.includes("--headed") || process.env.NHDW_BROWSER_HEADLESS === "0";
const CDP_COMMAND_TIMEOUT_MS = parseInt(process.env.NHDW_CDP_TIMEOUT_MS || "15000", 10);
const SCRIPT_TIMEOUT_MS = parseInt(process.env.NHDW_BROWSER_E2E_TIMEOUT_MS || "240000", 10);
let launchedChild = null;
let currentStage = "initializing";

// ---------------------------------------------------------------------------
// minimal CDP client
// ---------------------------------------------------------------------------
class CDP {
    constructor(wsUrl) {
        this.ws = new WebSocket(wsUrl);
        this.nextId = 1;
        this.pending = new Map();
        this.handlers = [];
        this.ready = new Promise((resolve, reject) => {
            this.ws.onopen = () => resolve();
            this.ws.onerror = (e) => reject(new Error("WebSocket error: " + (e.message || e)));
        });
        this.ws.onclose = () => {
            for (const [id, pending] of this.pending.entries()) {
                clearTimeout(pending.timeout);
                pending.reject(new Error("WebSocket closed while waiting for CDP response " + id));
            }
            this.pending.clear();
        };
        this.ws.onmessage = (event) => {
            const msg = JSON.parse(event.data);
            if (msg.id !== undefined && this.pending.has(msg.id)) {
                const { resolve, reject, timeout } = this.pending.get(msg.id);
                clearTimeout(timeout);
                this.pending.delete(msg.id);
                if (msg.error) reject(new Error(msg.error.message + " (" + (msg.error.code || "?") + ")"));
                else resolve(msg.result);
            } else if (msg.method) {
                for (const h of this.handlers) {
                    try { h(msg); } catch (_) { /* keep going */ }
                }
            }
        };
    }
    async send(method, params = {}, sessionId) {
        await this.ready;
        const id = this.nextId++;
        const msg = { id, method, params };
        if (sessionId) msg.sessionId = sessionId;
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                if (this.pending.has(id)) {
                    this.pending.delete(id);
                    reject(new Error(method + " timed out after " + CDP_COMMAND_TIMEOUT_MS + "ms"));
                }
            }, CDP_COMMAND_TIMEOUT_MS);
            this.pending.set(id, { resolve, reject, timeout });
            this.ws.send(JSON.stringify(msg));
        });
    }
    on(fn) { this.handlers.push(fn); }
    close() { try { this.ws.close(); } catch (_) { /* noop */ } }
}

// Helper for per-target sessions.
class Target {
    constructor(browser, targetId, info) {
        this.browser = browser;
        this.targetId = targetId;
        this.info = info;
        this.sessionId = null;
        this.exceptions = [];
        this.console = [];
    }
    async attach() {
        const { sessionId } = await this.browser.send("Target.attachToTarget", { targetId: this.targetId, flatten: true });
        this.sessionId = sessionId;
        let lastError = null;
        for (let i = 0; i < 4; i++) {
            try {
                await this.send("Runtime.enable");
                lastError = null;
                break;
            } catch (e) {
                lastError = e;
                await sleep(400);
            }
        }
        if (lastError) throw lastError;
        await this.send("Log.enable").catch(() => {});
        return this;
    }
    async send(method, params = {}) {
        return this.browser.send(method, params, this.sessionId);
    }
    async eval(expression, awaitPromise = true) {
        const res = await this.send("Runtime.evaluate", {
            expression,
            awaitPromise,
            returnByValue: true,
            userGesture: true
        });
        if (res.exceptionDetails) {
            throw new Error("eval threw: " + (res.exceptionDetails.exception && res.exceptionDetails.exception.description || res.exceptionDetails.text));
        }
        return res.result ? res.result.value : undefined;
    }
    async waitFor(expression, timeoutMs, label) {
        const deadline = Date.now() + timeoutMs;
        let lastError = null;
        while (Date.now() < deadline) {
            try {
                const value = await this.eval(expression);
                if (value) return value;
            } catch (e) { lastError = e; }
            await sleep(200);
        }
        throw new Error("timed out waiting for " + label + (lastError ? " (last error: " + lastError.message + ")" : ""));
    }
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitForExtensionServiceWorker(listTargets, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    let lastTargets = [];
    while (Date.now() < deadline) {
        lastTargets = await listTargets();
        const swInfo = lastTargets.find((t) => t.type === "service_worker" && t.url.includes("chrome-extension://"));
        if (swInfo) return { swInfo, lastTargets };
        await sleep(100);
    }
    return { swInfo: null, lastTargets };
}

function whichCommand(name) {
    const r = spawnSync("which", [name], { encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : null;
}

function getFreePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            const port = address && typeof address === "object" ? address.port : null;
            server.close(() => {
                if (port) resolve(port);
                else reject(new Error("Unable to allocate a debugging port"));
            });
        });
    });
}

function makeBrowserWritableTempDir(prefix) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    // When the script itself is elevated to bind port 443, launch the browser
    // as the original user; profile/download directories must therefore be
    // writable by that user too.
    try { fs.chmodSync(dir, 0o777); } catch (_) { /* best effort */ }
    return dir;
}

// ---------------------------------------------------------------------------
// fixture content
// ---------------------------------------------------------------------------
const FIXTURE_GALLERY = {
    id: 123456,
    media_id: 987654,
    title: { english: "Fixture Gallery", japanese: "", pretty: "Fixture Gallery" },
    images: { pages: [{ t: "j" }, { t: "p" }, { t: "j" }] },
    tags: []
};
const FIXTURE_PAGE_BYTES = [
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02, 0x03, 0x04]),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x05, 0x06]),
    Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x07, 0x08, 0x09, 0x0a, 0x0b])
];
const PATCHED_FETCH_SRC = `
window.__nhdwFixture = true;
window.fetch = function(input, init) {
    const url = String(input);
    if (url.includes("nhentai.net/api/v2/cdn")) {
        return Promise.resolve(new Response(JSON.stringify({ image_servers: ["https://i.nhentai.net"], thumb_servers: ["https://t.nhentai.net"] }), { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    if (url.includes("nhentai.net/api/v2/galleries/123456") || url.includes("nhentai.net/api/gallery/123456")) {
        return Promise.resolve(new Response(${JSON.stringify(JSON.stringify(FIXTURE_GALLERY))}, { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    const m = /galleries\\/987654\\/([0-9]+)\\.(jpg|png)$/.exec(url);
    if (m) {
        const bytes = ${JSON.stringify(FIXTURE_PAGE_BYTES.map((b) => Array.from(b)))};
        const idx = parseInt(m[1], 10) - 1;
        const u8 = new Uint8Array(bytes[idx] || bytes[0]);
        return Promise.resolve(new Response(u8, { status: 200, headers: { "Content-Type": "image/jpeg" } }));
    }
    return Promise.reject(new Error("fixture fetch: unhandled URL " + url));
};
`;

// Local nhentai.net fixtures served over HTTPS with a test certificate.
// The listing markup mirrors the real nhentai card structure: the caption div
// sits INSIDE the gallery cover link.
const LISTING_HTML = `<!DOCTYPE html>
<html><head><title>nhentai listing fixture</title></head>
<body>
<div class="container index-container">
  <div class="gallery">
    <a href="/g/111111/" class="cover" style="padding:0 0 140% 0">
      <img class="lazyload" data-src="https://t.nhentai.net/galleries/1/1t.jpg" width="300" height="424">
      <div class="caption">Gallery One</div>
    </a>
  </div>
  <div class="gallery">
    <a href="/g/222222/" class="cover" style="padding:0 0 140% 0">
      <img class="lazyload" data-src="https://t.nhentai.net/galleries/2/1t.jpg" width="300" height="424">
      <div class="caption">Gallery Two</div>
    </a>
  </div>
  <div class="gallery">
    <a href="/g/333333/" class="cover" style="padding:0 0 140% 0">
      <img class="lazyload" data-src="https://t.nhentai.net/galleries/3/1t.jpg" width="300" height="424">
      <div class="caption">Gallery Three</div>
    </a>
  </div>
</div>
</body></html>`;

const GALLERY_HTML = `<!DOCTYPE html>
<html><head><title>Gallery 123456</title>
<script>window._gallery = ${JSON.stringify(FIXTURE_GALLERY)};</script>
</head>
<body><div id="info"><h1>Fixture Gallery</h1></div>
<div id="thumbnail-container"><a href="https://i.nhentai.net/galleries/987654/1.jpg"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></a></div>
</body></html>`;

function fixtureServerHandler(req, res) {
    const url = String(req.url).replace(/\?.*$/, "");
    if (url === "/") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(LISTING_HTML);
    } else if (url === "/api/v2/cdn") {
        // CDN configuration fixture: reports the canonical mirror, which the
        // extension merges with its fallback list (see src/sources/cdnConfig.ts).
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
            image_servers: ["https://i.nhentai.net"],
            thumb_servers: ["https://t.nhentai.net"]
        }));
    } else if (/^\/g\/\d+\/?$/.test(url)) {
        const id = url.match(/g\/(\d+)/)[1];
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(GALLERY_HTML.replace("123456", id));
    } else if (/^\/api\/(?:v2\/galleries|gallery)\/\d+/.test(url)) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(FIXTURE_GALLERY));
    } else if (req.method === "OPTIONS") {
        res.writeHead(204, {
            "Access-Control-Allow-Origin": "https://nhentai.net",
            "Access-Control-Allow-Credentials": "true",
            "Access-Control-Allow-Methods": "GET, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
            "Access-Control-Max-Age": "600"
        });
        res.end();
    } else if (/^\/galleries\/987654\/[1-3]\.(jpg|png)$/.test(url)) {
        const m = url.match(/([1-3])\.(jpg|png)$/);
        res.writeHead(200, {
            "Content-Type": "image/jpeg",
            "Access-Control-Allow-Origin": "https://nhentai.net",
            "Access-Control-Allow-Credentials": "true",
            "Vary": "Origin"
        });
        res.end(FIXTURE_PAGE_BYTES[parseInt(m[1], 10) - 1]);
    } else {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("fixture 404: " + url);
    }
}

// ---------------------------------------------------------------------------
// report helpers
// ---------------------------------------------------------------------------
const results = [];
function ghaEscape(value) {
    return String(value || "")
        .replace(/%/g, "%25")
        .replace(/\r/g, "%0D")
        .replace(/\n/g, "%0A")
        .replace(/:/g, "%3A")
        .replace(/,/g, "%2C");
}
function githubError(title, message) {
    if (process.env.GITHUB_ACTIONS === "true") {
        console.log(`::error title=${ghaEscape(title)}::${ghaEscape(message)}`);
    }
}
function githubNotice(title, message) {
    if (process.env.GITHUB_ACTIONS === "true") {
        console.log(`::notice title=${ghaEscape(title)}::${ghaEscape(message)}`);
    }
}
function stage(name) {
    currentStage = name;
    console.log("  stage: " + name);
    githubNotice("browser e2e stage", name);
}
function report(name, status, detail) {
    results.push({ name, status, detail: detail || "" });
    console.log(`  [${status}] ${name}${detail ? " — " + detail : ""}`);
    if (status === "FAIL") {
        githubError(name, detail || "failed");
    }
}
function ok(name, detail) { report(name, "PASS", detail); }
function skip(name, detail) { report(name, "SKIP", detail); }
function fail(name, detail) { report(name, "FAIL", detail); }

// Recursive .zip search (chrome.downloads creates subdirectories).
function findZips(dir) {
    const out = [];
    const walk = (d) => {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, entry.name);
            if (entry.isDirectory()) walk(p);
            else if (entry.isFile() && p.endsWith(".zip") && !p.endsWith(".crdownload")) out.push(p);
        }
    };
    try { walk(dir); } catch (_) { /* dir may not exist yet */ }
    return out;
}

// ---------------------------------------------------------------------------
// browser resolution (incl. @sparticuz/chromium with its bundled NSS libs)
// ---------------------------------------------------------------------------
function normalizeBrowserBin(bin) {
    // Brave release ZIPs contain the raw ELF (`brave`) and a launcher wrapper
    // (`brave-browser`). The wrapper supplies crashpad/profile defaults that
    // the raw ELF can miss under CI, producing an immediate SIGTRAP.
    if (path.basename(bin) === "brave") {
        for (const candidate of [path.join(path.dirname(bin), "brave-browser"), path.join(path.dirname(path.dirname(bin)), "brave-browser")]) {
            if (fs.existsSync(candidate)) return candidate;
        }
    }
    return bin;
}

async function resolveBrowser() {
    if (BROWSER_ARG) return { bin: normalizeBrowserBin(BROWSER_ARG), nss: NSS_LIBS_ARG || null };
    let bin = null;
    let nss = NSS_LIBS_ARG || null;
    bin = whichCommand("chromium") || whichCommand("google-chrome") || whichCommand("brave-browser") || whichCommand("chromium-browser");
    if (!bin) {
        // Try @sparticuz/chromium (a Chromium binary shipped on npm).
        for (const base of [__dirname, path.join(__dirname, "..", "..")]) {
            try {
                const pkg = path.join(base, "node_modules", "@sparticuz", "chromium");
                if (fs.existsSync(pkg)) {
                    const mod = await import(path.join("file://", pkg, "build", "index.js"));
                    const chromium = mod.default;
                    bin = await chromium.executablePath();
                    nss = nss || path.join(os.tmpdir(), "nhdw-nss-libs");
                    if (!fs.existsSync(path.join(nss, "lib", "libnss3.so"))) {
                        // Serverless Chromium needs NSS; the package ships the
                        // libs inside bin/al2023.tar.br.
                        const br = fs.readFileSync(path.join(pkg, "bin", "al2023.tar.br"));
                        const zlib = require("zlib");
                        const tar = zlib.brotliDecompressSync(br);
                        const tmpTar = path.join(os.tmpdir(), "nhdw-al2023.tar");
                        fs.writeFileSync(tmpTar, tar);
                        fs.mkdirSync(nss, { recursive: true });
                        spawnSync("tar", ["-xf", tmpTar, "-C", nss], { stdio: "ignore" });
                    }
                    break;
                }
            } catch (_) { /* try next */ }
        }
    }
    if (!bin) {
        throw new Error("No browser found. Install one and pass --browser (or BROWSER_BIN). " +
            "Serverless option: npm install @sparticuz/chromium in the extension package and rerun.");
    }
    return { bin: normalizeBrowserBin(bin), nss };
}

function ldEnv(nss) {
    const env = Object.assign({}, process.env);
    if (nss) {
        env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH
            ? path.join(nss, "lib") + ":" + env.LD_LIBRARY_PATH
            : path.join(nss, "lib");
    }
    return env;
}

async function installChromeForTesting() {
    const base = path.join(os.tmpdir(), "nhdw-chrome-for-testing");
    const exe = path.join(base, "chrome-linux64", "chrome");
    if (fs.existsSync(exe)) return exe;
    fs.mkdirSync(base, { recursive: true });
    const metaUrl = "https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json";
    stage("installing Chrome for Testing");
    try {
        const meta = await (await fetch(metaUrl)).json();
        const stable = meta.channels && meta.channels.Stable;
        const downloads = stable && stable.downloads && stable.downloads.chrome;
        const item = downloads && downloads.find((d) => d.platform === "linux64");
        if (!item || !item.url) throw new Error("linux64 Chrome for Testing URL missing from metadata");
        const zipPath = path.join(base, "chrome-linux64.zip");
        const resp = await fetch(item.url);
        if (!resp.ok) throw new Error("download failed: " + resp.status + " " + resp.statusText);
        fs.writeFileSync(zipPath, Buffer.from(await resp.arrayBuffer()));
        const unzip = spawnSync("unzip", ["-q", "-o", zipPath, "-d", base], { encoding: "utf8" });
        if (unzip.status !== 0) throw new Error("unzip failed: " + (unzip.stderr || unzip.stdout || unzip.status));
        fs.chmodSync(exe, 0o755);
        return exe;
    } catch (error) {
        githubNotice("Chrome for Testing install skipped", String(error && error.message ? error.message : error));
        return null;
    }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
(async () => {
    console.log("NHDW real-browser end-to-end test");
    const globalTimeout = setTimeout(() => {
        const summary = results.map((r) => `[${r.status}] ${r.name}${r.detail ? " — " + r.detail : ""}`).join("\n");
        const message = "timed out after " + SCRIPT_TIMEOUT_MS + "ms at stage: " + currentStage + (summary ? "\n\nResults so far:\n" + summary : "");
        console.error("FATAL: " + message);
        githubError("browser e2e timed out", message);
        if (launchedChild) {
            try { launchedChild.kill("SIGKILL"); } catch (_) { /* noop */ }
        }
        process.exit(2);
    }, SCRIPT_TIMEOUT_MS);
    console.log("  extension dir: " + path.resolve(EXTENSION_DIR));
    if (!fs.existsSync(path.join(EXTENSION_DIR, "manifest.json"))) {
        const message = "no manifest.json in " + EXTENSION_DIR;
        console.error("FATAL: " + message);
        githubError("browser e2e fatal", message);
        process.exit(2);
    }
    let { bin, nss } = await resolveBrowser();
    let versionOut = spawnSync(bin, ["--version"], { encoding: "utf8", env: ldEnv(nss) }).stdout.trim();
    if ((process.env.GITHUB_ACTIONS === "true" || process.env.NHDW_USE_CHROME_FOR_TESTING === "1") && /Google Chrome/i.test(versionOut)) {
        const cft = await installChromeForTesting();
        if (cft) {
            bin = cft;
            nss = null;
            versionOut = spawnSync(bin, ["--version"], { encoding: "utf8" }).stdout.trim();
        }
    }
    console.log("  browser: " + bin);
    console.log("  version: " + versionOut);

    const cert = path.join(__dirname, "fixtures", "nhentai.test.crt");
    const key = path.join(__dirname, "fixtures", "nhentai.test.key");
    let fixtureServer = null;
    let fixtureServerError = null;
    // Prefer the canonical port 443; when that needs elevated privileges
    // (or is taken), fall back to 8443 and remap via --host-resolver-rules
    // below, so unprivileged runs still exercise the real-fetch paths.
    const fixturePort = await new Promise((resolve) => {
        const tryListen = (port, allowFallback) => {
            const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, fixtureServerHandler);
            server.once("error", (e) => {
                if (allowFallback && (e.code === "EACCES" || e.code === "EPERM" || e.code === "EADDRINUSE")) {
                    tryListen(8443, false);
                } else {
                    fixtureServerError = e;
                    resolve(null);
                }
            });
            server.listen(port, "127.0.0.1", () => { fixtureServer = server; resolve(port); });
        };
        tryListen(443, true);
    });
    const fixtureMapPort = fixturePort === null ? "" : ":" + fixturePort;
    if (fixturePort !== null) {
        console.log("  local nhentai fixture: https://nhentai.net -> 127.0.0.1:" + fixturePort);
    } else {
        console.log("  local nhentai fixture: UNAVAILABLE (" + (fixtureServerError && fixtureServerError.code) + ") - real-fetch and content-script tests will be skipped (run with elevated privileges to include them)");
    }

    // --- launch ------------------------------------------------------------
    const profile = makeBrowserWritableTempDir("nhdw-profile-");
    const crashDumpsDir = path.join(profile, "Crash Reports");
    fs.mkdirSync(crashDumpsDir, { recursive: true });
    try { fs.chmodSync(crashDumpsDir, 0o777); } catch (_) { /* best effort */ }
    const debugPort = await getFreePort();
    const xvfbRun = (!FORCE_HEADLESS && !process.env.DISPLAY) ? whichCommand("xvfb-run") : null;
    // GitHub-hosted runners: headed xvfb + Brave SIGTRAPs, and Chrome CDP
    // Runtime.enable can hang on a headed target. Prefer headless=new in CI
    // unless the caller forced --headed.
    const preferCiHeadless = process.env.GITHUB_ACTIONS === "true" && !FORCE_HEADED;
    const useHeadless = FORCE_HEADLESS || preferCiHeadless || (!FORCE_HEADED && !process.env.DISPLAY && !xvfbRun);
    const useXvfb = !!xvfbRun && !useHeadless;
    // Escape hatch for constrained environments (no display AND no xvfb, e.g.
    // containers where headless=new strips extension support): extra Chrome
    // switches such as "--ozone-platform=headless" run the full browser —
    // extensions included — without an X server.
    const extraChromeArgs = (process.env.NHDW_CHROME_EXTRA_ARGS || "")
        .split(" ")
        .map((a) => a.trim())
        .filter(Boolean);
    const args = [
        ...(useHeadless ? ["--headless=new"] : []),
        ...extraChromeArgs,
        "--no-sandbox",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--disable-breakpad",
        "--disable-crash-reporter",
        "--disable-crashpad",
        // Chrome 137+ branded builds ignore --load-extension unless this
        // feature gate is disabled (unbranded Chromium/Brave ignore it).
        "--disable-features=DisableLoadExtensionCommandLineSwitch",
        "--no-first-run",
        "--no-default-browser-check",
        "--remote-debugging-port=" + debugPort,
        "--remote-allow-origins=*",
        "--user-data-dir=" + profile,
        "--crash-dumps-dir=" + crashDumpsDir,
        "--disable-extensions-except=" + path.resolve(EXTENSION_DIR),
        "--load-extension=" + path.resolve(EXTENSION_DIR),
        "--host-resolver-rules=MAP nhentai.net 127.0.0.1" + fixtureMapPort + ", MAP i.nhentai.net 127.0.0.1" + fixtureMapPort + ", MAP i1.nhentai.net 127.0.0.1" + fixtureMapPort + ", MAP i2.nhentai.net 127.0.0.1" + fixtureMapPort + ", MAP i3.nhentai.net 127.0.0.1" + fixtureMapPort + ", MAP i4.nhentai.net 127.0.0.1" + fixtureMapPort,
        "--ignore-certificate-errors",
        "--test-type",
        "about:blank"
    ];
    let launchCmd = useXvfb ? xvfbRun : bin;
    let launchArgs = useXvfb ? ["-a", bin, ...args] : args;
    const originalUser = (typeof process.getuid === "function" && process.getuid() === 0 && process.env.SUDO_USER && process.env.SUDO_USER !== "root")
        ? process.env.SUDO_USER
        : null;
    if (originalUser) {
        // -H resets HOME to the target user's home. Brave's crashpad startup
        // reads HOME even with --user-data-dir, and preserving /root here makes
        // the release ZIP crash with SIGTRAP on GitHub runners.
        launchArgs = ["-H", "-E", "-u", originalUser, launchCmd, ...launchArgs];
        launchCmd = "sudo";
    }
    const launchMode = (useXvfb ? "headed under xvfb-run" : (useHeadless ? "headless=new" : "headed")) + (originalUser ? ` as ${originalUser}` : "");
    console.log("  launch mode: " + launchMode);
    githubNotice("browser launch mode", launchMode);
    console.log("  DevTools port: " + debugPort);
    stage("launching browser");
    const child = spawn(launchCmd, launchArgs, { env: ldEnv(nss), stdio: ["ignore", "pipe", "pipe"] });
    launchedChild = child;
    let chromeLog = "";
    let childExit = null;
    child.stdout.on("data", (d) => { chromeLog += d.toString(); });
    child.stderr.on("data", (d) => { chromeLog += d.toString(); });
    const exited = new Promise((resolve) => child.on("exit", (code, signal) => {
        childExit = { code, signal };
        resolve(childExit);
    }));

    // Wait for the DevTools endpoint. A fixed high port is more reliable than
    // DevToolsActivePort under headed/Xvfb launches on CI runners.
    let port = debugPort;
    let devtoolsVersion = null;
    for (let i = 0; i < 600 && !devtoolsVersion && !childExit; i++) {
        try {
            const resp = await fetch(`http://127.0.0.1:${port}/json/version`);
            if (resp.ok) devtoolsVersion = await resp.json();
        } catch (_) { /* not listening yet */ }
        if (!devtoolsVersion) await sleep(100);
    }
    if (!devtoolsVersion) {
        const exitDetail = childExit ? `browser process exited with code ${childExit.code}, signal ${childExit.signal}` : "browser process is still running";
        const message = "browser did not open a DevTools port (" + exitDetail + ").\n" + chromeLog.slice(-3000);
        console.error("FATAL: " + message);
        githubError("browser did not open DevTools", message);
        child.kill();
        process.exit(2);
    }
    stage("connected to DevTools");

    const targetsBySession = new Map();
    let browser;
    try {
        browser = new CDP(devtoolsVersion.webSocketDebuggerUrl);
        browser.on((msg) => {
            if ((msg.method === "Runtime.exceptionThrown" || msg.method === "Runtime.consoleAPICalled") && msg.sessionId) {
                const t = targetsBySession.get(msg.sessionId);
                if (t && msg.method === "Runtime.exceptionThrown") t.exceptions.push(msg.params.exceptionDetails);
                if (t && msg.method === "Runtime.consoleAPICalled") t.console.push(msg.params);
            }
        });
        await browser.send("Target.setDiscoverTargets", { discover: true }).catch(() => {});
    } catch (e) {
        const message = "could not connect to the DevTools endpoint: " + e.message;
        console.error("FATAL: " + message);
        githubError("browser e2e fatal", message);
        child.kill();
        process.exit(2);
    }
    const browserProduct = devtoolsVersion.Browser || "Chromium";

    const listTargets = async () => {
        const result = await browser.send("Target.getTargets");
        return (result.targetInfos || []).map((target) => Object.assign({ id: target.targetId }, target));
    };
    const waitForCreatedTarget = async (targetId, timeoutMs = 10000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const targets = await listTargets();
            const info = targets.find((t) => t.id === targetId);
            if (info) return info;
            await sleep(100);
        }
        return null;
    };
    const attachTarget = async (info) => {
        if (!info || !info.id) {
            throw new Error("attachTarget called without a target info object");
        }
        const t = new Target(browser, info.id, info);
        await t.attach();
        targetsBySession.set(t.sessionId, t);
        return t;
    };
    const extensionExceptions = (t) => t.exceptions.filter((e) => {
        const url = (e.url || (e.stackTrace && e.stackTrace.callFrames[0] && e.stackTrace.callFrames[0].url)) || "";
        return url.includes("chrome-extension://") || String(e.text || "").includes("content.js");
    });


// Sections 2-6: everything that needs the extension to be loaded.
async function runExtensionTests(ctx) {
    const { browser, listTargets, attachTarget, extensionExceptions, extensionId } = ctx;

        // =====================================================================
        // 2. popup renders (proves popup -> service worker message bridge)
        // =====================================================================
        stage("popup renders");
        {
            const created = await browser.send("Target.createTarget", { url: `chrome-extension://${extensionId}/index.html` });
            await sleep(300);
            const targets = await listTargets();
            const info = targets.find((t) => t.id === created.targetId);
            const tab = await attachTarget(info);
            try {
                const text = await tab.waitFor(
                    `document.getElementById('action') && document.getElementById('action').innerText`,
                    15000, "popup to render"
                );
                if (String(text).includes("This extension must be used on a page containing doujinshi")) {
                    ok("popup renders and answers via the service worker", "shows the not-on-nhentai message (expected for an about:blank active tab)");
                } else {
                    fail("popup renders", "unexpected content: " + String(text).slice(0, 120));
                }
            } catch (e) {
                fail("popup renders", e.message);
            }
            await browser.send("Target.closeTarget", { targetId: tab.targetId }).catch(() => {});
        }

        // =====================================================================
        // 3. content script on real (fixture) nhentai pages over HTTPS
        // =====================================================================
        stage("content scripts on fixture pages");
        if (!fixtureServer) {
            skip("content script tests", "no privileged fixture server (port 443): " + (fixtureServerError ? fixtureServerError.code : "unknown"));
        } else {
            // Listing page: content.js must inject checkboxes per caption.
            const listingCreated = await browser.send("Target.createTarget", { url: "https://nhentai.net/" });
            const listingInfo = await waitForCreatedTarget(listingCreated.targetId);
            const listing = await attachTarget(listingInfo);
            try {
                const n = await listing.waitFor(
                    `document.querySelectorAll('.caption input[type="checkbox"]').length`,
                    15000, "checkboxes on the listing page"
                );
                if (n === 3) {
                    ok("content script injects checkboxes on listing pages", n + " caption checkboxes found");
                } else {
                    fail("content script injects checkboxes", "expected 3, got " + n);
                }
                if (extensionExceptions(listing).length > 0) {
                    fail("content script has no errors on listing pages", extensionExceptions(listing).join("; "));
                } else {
                    ok("content script has no errors on listing pages");
                }
            } catch (e) {
                fail("content script on listing pages", e.message);
            }
            await browser.send("Target.closeTarget", { targetId: listing.targetId }).catch(() => {});

            // Single gallery page: no .caption elements; the old code crashed
            // with captions[0] undefined. The new code must leave it alone.
            const galleryCreated = await browser.send("Target.createTarget", { url: "https://nhentai.net/g/123456/" });
            const galleryInfo = await waitForCreatedTarget(galleryCreated.targetId);
            const galleryTab = await attachTarget(galleryInfo);
            try {
                await galleryTab.waitFor(`document.getElementById('info') !== null`, 15000, "gallery page to load");
                if (extensionExceptions(galleryTab).length > 0) {
                    fail("content script does not crash on single-gallery pages", extensionExceptions(galleryTab).map((e) => e.text).join("; "));
                } else {
                    ok("content script does not crash on single-gallery pages", "no extension errors on /g/123456/");
                }
            } catch (e) {
                fail("content script on single-gallery pages", e.message);
            }
            await browser.send("Target.closeTarget", { targetId: galleryTab.targetId }).catch(() => {});
        }

        // =====================================================================
        // 4. offscreen document pipeline with a real ZIP on disk
        // =====================================================================
        stage("offscreen ZIP pipeline");
        {
            const downloadDir = makeBrowserWritableTempDir("nhdw-downloads-");
            try {
                await browser.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir, eventsEnabled: true });
            } catch (e) {
                // Alternate implementations may not support it; the ZIP search
                // also checks the default download directories below.
            }

            // A relay tab (an extension page) sends the command exactly like
            // the popup does; the service worker then creates the managed
            // offscreen document and runs the pipeline there.
            const relayTabCreated = await browser.send("Target.createTarget", { url: `chrome-extension://${extensionId}/offscreen.html` });
            await sleep(500);
            const offscreenTargets = (await listTargets()).filter((t) => t.url.includes("offscreen.html"));
            const offscreenInfo = offscreenTargets.find((t) => t.id === relayTabCreated.targetId) || offscreenTargets[0];
            const offscreen = await attachTarget(offscreenInfo);

            const driveDownload = () => offscreen.eval(
                `(async () => {
                    const result = await new Promise((resolve, reject) => {
                        chrome.runtime.sendMessage({ action: "downloadDoujinshi", json: ${JSON.stringify(FIXTURE_GALLERY)}, path: "NHDW_E2E/123456", name: "123456" }, (r) => {
                            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
                            else resolve(r);
                        });
                    });
                    return JSON.stringify(result);
                })()`
            );

            const startAnswer = await driveDownload();
            const answer = startAnswer ? JSON.parse(startAnswer) : null;
            if (!answer || answer.result !== "started") {
                fail("offscreen download starts", "downloadDoujinshi answered " + startAnswer);
            }

            // The ZIP should arrive through the real network stack against the
            // fixture server (certificate bypass). If that bypass does not
            // apply to extension pages, patch fetch in the managed offscreen
            // document and re-drive once.
            const deadlineReal = Date.now() + 30000;
            let zipPath = findZips(downloadDir)[0] || null;
            while (!zipPath && Date.now() < deadlineReal) {
                zipPath = findZips(downloadDir)[0] || null;
                if (!zipPath) await sleep(500);
            }
            let usedFetchPatch = false;
            if (!zipPath) {
                usedFetchPatch = true;
                let managed = null;
                for (let i = 0; i < 30 && !managed; i++) {
                    const ts = await listTargets();
                    managed = ts.find((t) => t.url.includes("offscreen.html") && t.id !== offscreen.targetId);
                    if (!managed) await sleep(100);
                }
                if (managed) {
                    const managedTarget = await attachTarget(managed);
                    await managedTarget.eval(PATCHED_FETCH_SRC, false).catch(() => {});
                } else {
                    await offscreen.eval(PATCHED_FETCH_SRC, false).catch(() => {});
                }
                await driveDownload();
                const deadlinePatched = Date.now() + 30000;
                while (!zipPath && Date.now() < deadlinePatched) {
                    zipPath = findZips(downloadDir)[0] || null;
                    if (!zipPath) await sleep(500);
                }
            }

            if (!zipPath) {
                fail("ZIP download lands on disk", "no new .zip appeared within 60s");
            } else {
                const buf = fs.readFileSync(zipPath);
                let jszip = null;
                try { jszip = require("jszip"); } catch (_) { /* verify structurally */ }
                const isZip = buf.length > 4 && buf.toString("latin1", 0, 2) === "PK";
                if (!isZip) {
                    fail("ZIP download lands on disk", zipPath + " is not a ZIP (" + buf.length + " bytes)");
                } else if (jszip) {
                    const zip = await jszip.loadAsync(buf);
                    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort();
                    // Single-gallery archives are flat: pages at the root,
                    // archive named after the gallery (no NHDW_E2E/123456/001.jpg).
                    const expected = ["001.jpg", "002.png", "003.jpg"];
                    if (JSON.stringify(names) !== JSON.stringify(expected)) {
                        fail("ZIP entries match the gallery pages", "expected " + JSON.stringify(expected) + " got " + JSON.stringify(names));
                    } else {
                        let bytesOk = true;
                        for (let i = 0; i < expected.length; i++) {
                            const content = Buffer.from(await zip.file(expected[i]).async("nodebuffer"));
                            const want = FIXTURE_PAGE_BYTES[i];
                            if (content.length !== want.length || !want.every((b, j) => b === content[j])) bytesOk = false;
                        }
                        if (bytesOk) {
                            ok("ZIP download lands on disk", zipPath + " (" + buf.length + " bytes, real chrome.downloads output" + (usedFetchPatch ? ", fetch-patch fallback" : "") + ")");
                        } else {
                            fail("ZIP entries match the gallery pages", "entry bytes differ from the fetched fixtures");
                        }
                    }
                } else {
                    ok("ZIP download lands on disk", zipPath + " (" + buf.length + " bytes, PK header verified)");
                }
            }

            // Cleanup: let the downloader go idle.
            await offscreen.eval(`chrome.runtime.sendMessage({ action: "goBack" })`, false).catch(() => {});
            await browser.send("Target.closeTarget", { targetId: offscreen.targetId }).catch(() => {});
        }

        // =====================================================================
        // 5. popup UI driven download (gallery page -> popup -> ZIP on disk)
        // =====================================================================
        stage("popup UI download flow");
        {
            const downloadDir = makeBrowserWritableTempDir("nhdw-ui-downloads-");
            try {
                await browser.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir, eventsEnabled: true });
            } catch (_) { /* fall back to directory search */ }

            // Gallery tab (active), then the popup as a second tab.
            const galleryCreated = await browser.send("Target.createTarget", { url: "https://nhentai.net/g/123456/" });
            await sleep(300);
            await browser.send("Target.activateTarget", { targetId: galleryCreated.targetId });
            const popupCreated = await browser.send("Target.createTarget", { url: "about:blank" });
            await sleep(300);
            const popupInfo = (await listTargets()).find((t) => t.id === popupCreated.targetId);
            const popup = await attachTarget(popupInfo);
            await popup.send("Page.enable");
            await popup.send("Page.navigate", { url: `chrome-extension://${extensionId}/index.html` });
            await browser.send("Target.activateTarget", { targetId: galleryCreated.targetId });

            try {
                // The popup should fetch the gallery metadata through its real
                // network stack (fixture server + certificate bypass) and show
                // a Download button. Only fall back to a patched fetch when
                // the bypass does not apply to extension pages.
                let buttonAppeared = false;
                try {
                    await popup.waitFor(`document.getElementById('button') !== null`, 20000, "popup Download button");
                    buttonAppeared = true;
                } catch (_) {
                    await popup.send("Page.addScriptToEvaluateOnNewDocument", { source: PATCHED_FETCH_SRC });
                    await popup.send("Page.reload", {});
                    await popup.waitFor(`document.getElementById('button') !== null`, 20000, "popup Download button (patched fetch)");
                    buttonAppeared = true;
                }

                // Patch the managed offscreen document if one exists already
                // (it is created lazily on the first relay); with the fixture
                // server this is not needed, but keep it harmless.
                let offscreenManaged = null;
                for (let i = 0; i < 30 && !offscreenManaged; i++) {
                    const ts = await listTargets();
                    offscreenManaged = ts.find((t) => t.url.includes("offscreen.html") && t.id !== popupCreated.targetId);
                    if (!offscreenManaged) await sleep(100);
                }
                if (offscreenManaged && !buttonAppeared) {
                    const managedTarget = await attachTarget(offscreenManaged);
                    await managedTarget.eval(PATCHED_FETCH_SRC, false).catch(() => {});
                }

                const infoText = await popup.eval(`document.getElementById('action').innerText`);
                if (!String(infoText).includes("Fixture Gallery")) {
                    fail("popup shows gallery metadata", "content: " + String(infoText).slice(0, 120));
                } else {
                    ok("popup shows gallery metadata", "(3 pages) with Download button");
                }
                await popup.eval(`document.getElementById('button').click()`);
                const zipPath = await (async () => {
                    const deadline = Date.now() + 60000;
                    while (Date.now() < deadline) {
                        const zips = findZips(downloadDir);
                        if (zips.length > 0) return zips[0];
                        await sleep(500);
                    }
                    return null;
                })();
                if (!zipPath) {
                    fail("popup download completes", "no ZIP in " + downloadDir + " within 60s");
                } else {
                    const buf = fs.readFileSync(zipPath);
                    let jszip = null;
                    try { jszip = require("jszip"); } catch (_) { /* ignore */ }
                    if (jszip) {
                        const zip = await jszip.loadAsync(buf);
                        const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
                        // Flat single-gallery archive: numbered pages at the root.
                        if (names.length === 3 && names.every((n) => /^[0-9]{3}\.(jpg|png)$/.test(n))) {
                            ok("popup-driven download completes", path.basename(zipPath) + " with 3 pages (UI -> SW -> offscreen -> chrome.downloads)");
                        } else {
                            fail("popup-driven download completes", "unexpected entries: " + names.join(", "));
                        }
                    } else {
                        ok("popup-driven download completes", path.basename(zipPath) + " (" + buf.length + " bytes)");
                    }
                }
            } catch (e) {
                fail("popup UI flow", e.message);
            }
            await browser.send("Target.closeTarget", { targetId: popup.targetId }).catch(() => {});
            await browser.send("Target.closeTarget", { targetId: galleryCreated.targetId }).catch(() => {});
        }

        // =====================================================================
        // 6. options page sanity
        // =====================================================================
        stage("options page");
        {
            const created = await browser.send("Target.createTarget", { url: `chrome-extension://${extensionId}/options.html` });
            const info = await waitForCreatedTarget(created.targetId);
            const tab = await attachTarget(info);
            try {
                await tab.waitFor(
                    `document.getElementById('useZip') !== null && document.getElementById('maxConcurrentDownloads') !== null && document.getElementById('downloadName') !== null`,
                    15000, "options controls"
                );
                ok("options page loads", "useZip / maxConcurrentDownloads / downloadName controls present");
            } catch (e) {
                fail("options page loads", e.message);
            }
            await browser.send("Target.closeTarget", { targetId: tab.targetId }).catch(() => {});
        }
}

    try {
        // =====================================================================
        // 1. service worker loads
        // =====================================================================
        stage("waiting for extension service worker");
        let { swInfo, lastTargets } = await waitForExtensionServiceWorker(listTargets, 15000);
        if (!swInfo) {
            const targetSummary = lastTargets.map((t) => `${t.type}:${t.url || t.title || "(blank)"}`).join(" | ");
            fail("service worker registration", "no chrome-extension service_worker target appeared (does this browser build support extensions?)\nTargets: " + targetSummary + "\n" + chromeLog.slice(-1500));
        } else {
            let extensionId = new URL(swInfo.url).host;
            ok("service worker registered", "extension id " + extensionId);
            stage("service worker reload check");

            const sw = await attachTarget(swInfo);
            // Reload the worker and make sure the bundle evaluates without a
            // ReferenceError (this is the regression test for the old `window.*`
            // bug that killed listener registration). Re-acquire the worker
            // target afterward because the old CDP session can be torn down.
            await sw.eval("chrome.runtime.reload()", false).catch(() => { /* reload tears down the context */ });
            await sleep(1000);
            const reloaded = await waitForExtensionServiceWorker(listTargets, 15000);
            if (reloaded.swInfo) {
                swInfo = reloaded.swInfo;
                extensionId = new URL(swInfo.url).host;
            }
            const swExceptions = extensionExceptions(sw);
            if (swExceptions.length > 0) {
                fail("service worker evaluates cleanly", swExceptions.map((e) => e.text).join("; "));
            } else {
                ok("service worker evaluates cleanly", "no uncaught errors after reload");
            }

            // Relative Icon.png paths resolve against js/background.js and
            // chrome.action.setIcon rejects with "Failed to set icon ... Failed to fetch".
            stage("toolbar icon setIcon");
            {
                const liveSwInfo = (await listTargets()).find((t) => t.type === "service_worker" && t.url.includes("chrome-extension://")) || swInfo;
                const liveSw = await attachTarget(liveSwInfo);
                const iconTabUrl = fixtureServer ? "https://nhentai.net/" : "about:blank";
                const iconTab = await browser.send("Target.createTarget", { url: iconTabUrl });
                await sleep(800);
                const describe = (e) => String((e && e.exception && (e.exception.description || e.exception.value)) || e.text || JSON.stringify(e));
                const iconErrors = liveSw.exceptions.filter((e) => /Failed to set icon/i.test(describe(e)));
                if (iconErrors.length > 0) {
                    fail("setIcon fetches toolbar icons", iconErrors.map(describe).join("; "));
                } else {
                    ok("setIcon fetches toolbar icons", "no Failed to set icon after opening " + iconTabUrl);
                }
                await browser.send("Target.closeTarget", { targetId: iconTab.targetId }).catch(() => {});
            }

            await runExtensionTests({ browser, listTargets, attachTarget, extensionExceptions, extensionId });
        }

    } finally {
        if (fixtureServer) { try { fixtureServer.close(); } catch (_) { /* noop */ } }
        try { browser.close(); } catch (_) { /* noop */ }
        child.kill("SIGTERM");
        await Promise.race([exited, sleep(3000)]);
        child.kill("SIGKILL");
        try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) { /* noop */ }
    }

    clearTimeout(globalTimeout);

    // ------------------------------------------------------------------
    // summary
    // ------------------------------------------------------------------
    const product = browserProduct;
    console.log("\nResults (" + product + "):");
    let failed = 0;
    for (const r of results) {
        if (r.status === "FAIL") failed++;
    }
    if (failed > 0) {
        console.log(`  ${failed} test(s) FAILED`);
    } else {
        console.log("  all tests passed" + (results.some((r) => r.status === "SKIP") ? " (some skipped)" : ""));
    }
    // CI browser wrappers (xvfb-run/Chrome/Brave crashpad children) can leave
    // inherited pipe handles open even after the direct browser process exits.
    // Exit explicitly once the result summary has been printed.
    process.exit(failed > 0 ? 1 : 0);
})().catch((e) => {
    const message = String(e && e.stack ? e.stack : e);
    console.error("FATAL: " + message);
    githubError("browser e2e fatal", message);
    process.exit(2);
});
