// DOM regression tests for library.html + js/library.js:
//   1. Navigation rail switching (#rail button[data-section] and #hash landing)
//      actually toggles #libraryContent > section[data-name] visibility.
//   2. Browse's #showMore button hides when results fit inside WINDOW_STEP
//      (200) and appears when results exceed WINDOW_STEP, revealing the rest
//      on click.

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { JSDOM, VirtualConsole } = require("jsdom");

const root = path.join(__dirname, "..");
const pageHtml = fs.readFileSync(path.join(root, "library.html"), "utf8");

function makeOpfsStub(filesByDir = {}) {
    function makeDir(name) {
        const map = new Map(Object.entries(filesByDir[name] || {}));
        return {
            _map: map,
            async *keys() {
                for (const key of map.keys()) yield key;
            },
            async getFileHandle(fileName, opts) {
                if (!map.has(fileName)) {
                    if (opts && opts.create) map.set(fileName, "");
                    else throw new Error("NotFoundError: " + fileName);
                }
                return {
                    async getFile() {
                        const content = map.get(fileName) || "";
                        return {
                            size: Buffer.byteLength(content, "utf8"),
                            async text() { return content; }
                        };
                    },
                    async createWritable() {
                        let next = "";
                        return {
                            async write(chunk) { next = String(chunk); },
                            async close() { map.set(fileName, next); }
                        };
                    }
                };
            },
            async removeEntry(fileName) {
                map.delete(fileName);
            }
        };
    }
    const dirs = new Map();
    return {
        _dirs: dirs,
        async getDirectory() {
            return {
                async getDirectoryHandle(name, opts) {
                    if (!dirs.has(name)) {
                        if (opts && opts.create === false && !filesByDir[name]) {
                            throw new Error("NotFoundError: " + name);
                        }
                        dirs.set(name, makeDir(name));
                    }
                    return dirs.get(name);
                }
            };
        },
        async estimate() {
            return { usage: 1024, quota: 1024 * 1024 };
        }
    };
}

async function flushAsync(turns = 8) {
    for (let i = 0; i < turns; i++) {
        await new Promise((resolve) => setImmediate(resolve));
    }
}

async function bootLibrary({ hash = "", libraryFiles = {}, localStore = {}, onMessage, fetchImpl, indexedDb } = {}) {
    const bundleCode = fs.readFileSync(path.join(root, "js", "library.js"), "utf8");
    const pageErrors = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on("jsdomError", (err) => pageErrors.push(err));
    const dom = new JSDOM(pageHtml, {
        url: "chrome-extension://fixture/library.html" + hash,
        runScripts: "outside-only",
        virtualConsole
    });
    const win = dom.window;
    const sentMessages = [];
    const localListeners = [];
    const openedTabs = [];

    if (typeof fetchImpl === "function") {
        win.fetch = fetchImpl;
    }
    if (indexedDb) Object.defineProperty(win, "indexedDB", { configurable: true, value: indexedDb });

    if (crypto.webcrypto) {
        Object.defineProperty(win, "crypto", {
            configurable: true,
            value: crypto.webcrypto
        });
    }
    win.TextEncoder = TextEncoder;

    const opfs = makeOpfsStub({ library: libraryFiles });
    Object.defineProperty(win.navigator, "storage", {
        configurable: true,
        value: opfs
    });

    const store = Object.assign({}, localStore);
    win.chrome = {
        storage: {
            local: {
                get(defaults, cb) {
                    const out = typeof defaults === "object" && defaults !== null ? Object.assign({}, defaults) : {};
                    for (const k of Object.keys(out)) {
                        if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = store[k];
                    }
                    cb(out);
                },
                set(items, cb) {
                    const changes = {};
                    for (const [k, v] of Object.entries(items || {})) {
                        changes[k] = { oldValue: store[k], newValue: v };
                        store[k] = v;
                    }
                    for (const fn of localListeners) fn(changes, "local");
                    if (cb) cb();
                }
            },
            sync: {
                get(defaults, cb) {
                    const out = typeof defaults === "object" && defaults !== null ? Object.assign({}, defaults) : {};
                    cb(out);
                },
                set(_items, cb) { if (cb) cb(); }
            },
            onChanged: {
                addListener(fn) { localListeners.push(fn); }
            }
        },
        runtime: {
            lastError: null,
            sendMessage(msg, cb) {
                sentMessages.push(msg);
                if (typeof onMessage === "function") {
                    const handled = onMessage(msg, cb, store, localListeners);
                    if (handled !== undefined) return;
                }
                if (!cb) return;
                if (msg && msg.action === "bookmarkGet") {
                    cb({ result: "success", state: { v: 1, items: [], collapsed: false } });
                    return;
                }
                cb({ result: "success" });
            },
            onMessage: {
                addListener() {}
            }
        },
        permissions: {
            contains(_query, cb) { cb(true); }
        },
        tabs: {
            create(options, cb) { openedTabs.push(options); if (cb) cb({ id: openedTabs.length }); }
        }
    };

    vm.runInContext(bundleCode, dom.getInternalVMContext());
    await flushAsync();
    dom.sentMessages = sentMessages;
    dom.pageErrors = pageErrors;
    dom.opfs = opfs;
    dom.openedTabs = openedTabs;
    dom.store = store;
    return dom;
}

function makeVolumeDb(volumes) {
    const stores = new Map([["volumes", new Map(volumes.map((volume) => [volume.volumeId, volume]))]]);
    function store(name) { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name); }
    return { open() {
        const req = {}; const db = { objectStoreNames: { contains: (name) => stores.has(name) }, createObjectStore: store, close() {}, transaction(name) {
            const tx = { objectStore() { const rows = store(name); return {
                get(key) { const r = {}; queueMicrotask(() => { r.result = rows.get(key); if (r.onsuccess) r.onsuccess(); }); return r; },
                getAll() { const r = {}; queueMicrotask(() => { r.result = Array.from(rows.values()); if (r.onsuccess) r.onsuccess(); }); return r; },
                put(value) { rows.set(value.volumeId || value.name || value.key, value); const r = {}; queueMicrotask(() => { r.result = value; if (r.onsuccess) r.onsuccess(); }); return r; },
                delete(key) { rows.delete(key); const r = {}; queueMicrotask(() => { if (r.onsuccess) r.onsuccess(); }); return r; }
            }; } }; setImmediate(() => { if (tx.oncomplete) tx.oncomplete(); }); return tx;
        } }; req.result = db; queueMicrotask(() => { if (req.onupgradeneeded) req.onupgradeneeded(); if (req.onsuccess) req.onsuccess(); }); return req;
    } };
}

function makeVolumeDir(name, files = {}) {
    function dir(label) { const map = new Map(); const children = new Map(); return { name: label, map, children,
        async *keys() { for (const key of map.keys()) yield key; for (const key of children.keys()) yield key; },
        async getDirectoryHandle(key, options) { if (!children.has(key)) { if (options && options.create) children.set(key, dir(key)); else throw new Error("NotFoundError: " + key); } return children.get(key); },
        async getFileHandle(key, options) { if (!map.has(key)) { if (options && options.create) map.set(key, ""); else throw new Error("NotFoundError: " + key); } return { async getFile() { const value = map.get(key); return { size: Buffer.byteLength(value), async text() { return value; }, async arrayBuffer() { return Buffer.from(value); }, slice(start, end) { return { async arrayBuffer() { return Buffer.from(value.slice(start, end)); }, async text() { return value.slice(start, end); } }; } }; }, async createWritable() { let next; return { async write(value) { next = String(value); }, async close() { map.set(key, next); } }; } }; },
        async removeEntry(key) { if (map.delete(key) || children.delete(key)) return; throw new Error("NotFoundError: " + key); },
        async queryPermission() { return "granted"; }, async requestPermission() { return "granted"; }
    }; }
    const root = dir(name);
    for (const [key, value] of Object.entries(files)) { const parts = key.split("/"); let parent = root; for (const part of parts.slice(0, -1)) { if (!parent.children.has(part)) parent.children.set(part, dir(part)); parent = parent.children.get(part); } parent.map.set(parts[parts.length - 1], value); }
    return root;
}

function buildLargeIndexJsonl(rowCount) {
    const lines = [
        JSON.stringify({
            _meta: {
                schema: 1,
                site: "nhentai",
                exported: "2026-12-03",
                count: rowCount,
                tagCount: 2
            }
        }),
        JSON.stringify({ _t: 1, id: 1, ns: "language", n: "english", c: rowCount }),
        JSON.stringify({ _t: 1, id: 2, ns: "tag", n: "wholesome", c: rowCount })
    ];
    for (let i = 1; i <= rowCount; i++) {
        lines.push(JSON.stringify([
            String(100000 + i),
            "200" + i,
            "Sample Title " + i,
            24,
            1700000000 + i,
            [1, 2],
            "jpg"
        ]));
    }
    return lines.join("\n") + "\n";
}

describe("library.html UI wiring (rail navigation + Browse #showMore)", () => {
    it("switches visible sections when clicking rail buttons and when opening #queue directly", async () => {
        const dom = await bootLibrary();
        const doc = dom.window.document;

        const visibleNames = () => Array.from(doc.querySelectorAll("#libraryContent > section[data-name]"))
            .filter((sec) => !sec.hidden)
            .map((sec) => sec.getAttribute("data-name"));

        assert.deepStrictEqual(visibleNames(), ["browse"]);

        for (const section of ["sources", "translate", "bookmarks", "history", "queue", "settings", "browse"]) {
            const btn = doc.querySelector(`#rail button[data-section="${section}"]`);
            assert.ok(btn, "missing rail button for " + section);
            btn.click();
            assert.deepStrictEqual(
                visibleNames(),
                [section],
                `clicking rail "${section}" should leave only section[data-name="${section}"] visible`
            );
            assert.strictEqual(btn.getAttribute("aria-current"), "page");
        }

        const hashDom = await bootLibrary({ hash: "#queue" });
        const hashVisible = Array.from(hashDom.window.document.querySelectorAll("#libraryContent > section[data-name]"))
            .filter((sec) => !sec.hidden)
            .map((sec) => sec.getAttribute("data-name"));
        assert.deepStrictEqual(hashVisible, ["queue"], "opening library.html#queue must reveal the Queue section");
    });

    it("resolves the Slice Builder pack range in Sources (sliders clamped to the title)", async () => {
        const dom = await bootLibrary();
        const doc = dom.window.document;
        doc.querySelector('#rail button[data-section="sources"]').click();
        assert.strictEqual(doc.querySelector('section[data-name="sources"]').hidden, false);
        const set = (id, value) => { const el = doc.getElementById(id); el.value = value; el.dispatchEvent(new dom.window.Event("input")); };
        set("sliceSite", "nhentai"); set("sliceId", "366224"); set("slicePageCount", "20");
        const enabled = doc.getElementById("slicePackEnabled");
        enabled.checked = true;
        enabled.dispatchEvent(new dom.window.Event("change"));
        set("sliceStartNum", "1"); set("sliceCountNum", "1000");
        const plan = doc.getElementById("slicePlan").textContent;
        assert.ok(plan.includes("Pages 1–20 of 20"), plan);
        assert.ok(plan.includes("complete pack (full download)"), plan);
        assert.ok(plan.includes("samples/nhentai/36/366224__1-3.pack"), plan);
        dom.window.close();
    });

    it("hides #showMore when results fit in one window and paginates when results exceed 200", async () => {
        // 1) Bundled sample index (18 rows <= 200): #showMore must be hidden.
        const smallDom = await bootLibrary();
        const smallDoc = smallDom.window.document;
        const smallMore = smallDoc.getElementById("showMore");
        assert.strictEqual(smallDoc.querySelectorAll("#results .card").length, 18);
        assert.strictEqual(smallMore.hidden, true, "#showMore must be hidden when all 18 rows are already shown");

        // 2) Imported 205-row index (> 200): #showMore must be visible ("Show 5 more"),
        //    reveal the remaining 5 cards when clicked, and then hide itself.
        const largeDom = await bootLibrary({
            libraryFiles: { "nhentai.jsonl": buildLargeIndexJsonl(205) }
        });
        const largeDoc = largeDom.window.document;
        const largeMore = largeDoc.getElementById("showMore");
        assert.strictEqual(largeDoc.querySelectorAll("#results .card").length, 200);
        assert.strictEqual(largeMore.hidden, false, "#showMore must be visible when 205 > 200 rows match");
        assert.strictEqual(largeMore.textContent, "Show 5 more");

        largeMore.click();
        assert.strictEqual(largeDoc.querySelectorAll("#results .card").length, 205);
        assert.strictEqual(largeMore.hidden, true, "#showMore must hide once all 205 rows are displayed");

        // 3) Toggling a tag chip resets shownCount back to 200 (consistent with search/sort).
        const firstChip = largeDoc.querySelector("#chipSidebar button.chip");
        assert.ok(firstChip, "expected tag chip in #chipSidebar");
        firstChip.click();
        assert.strictEqual(largeDoc.querySelectorAll("#results .card").length, 200);
        assert.strictEqual(largeMore.hidden, false, "chip toggle resets window back to 200 with Show 5 more visible");
    });

    it("tolerates arbitrary characters in location.hash without throwing a selector SyntaxError", async () => {
        const dom = await bootLibrary({ hash: "#foo'bar[baz]" });
        assert.deepStrictEqual(dom.pageErrors, []);
        const visible = Array.from(dom.window.document.querySelectorAll("#libraryContent > section[data-name]"))
            .filter((sec) => !sec.hidden)
            .map((sec) => sec.getAttribute("data-name"));
        assert.deepStrictEqual(visible, ["browse"]);
    });

    it("sends canonical site:id composite keys from History Bookmark, Queue forced re-download, and multi-site Queue row controls", async () => {
        const bookmarkItems = [
            {
                id: "1234", site: "nhentai", title: "NH 1234", thumbnail: "", pages: 12,
                source: "paste", sourceUrl: "", addedAt: 1000, selected: false, status: "saved", error: "", filename: ""
            },
            {
                id: "1234", site: "tailspace", title: "TS 1234", thumbnail: "", pages: 8,
                source: "paste", sourceUrl: "", addedAt: 2000, selected: true, status: "done", error: "", filename: "TS.cbz"
            }
        ];
        const dom = await bootLibrary({
            localStore: {
                downloadHistory: {
                    "tailspace:1234": { filename: "TS.cbz", when: 1700000500000 }
                }
            },
            onMessage(msg, cb) {
                if (!cb) return undefined;
                if (msg.action === "bookmarkGet") {
                    cb({ result: "success", state: { v: 1, items: bookmarkItems, collapsed: false } });
                    return true;
                }
                if (msg.action === "historyPresent") {
                    cb({ result: "success", ids: ["tailspace:1234"] });
                    return true;
                }
                return undefined;
            }
        });
        const doc = dom.window.document;

        // A) History Bookmark button must send "tailspace:1234" (site:id), NOT "1234:tailspace".
        const historyBookmarkBtn = doc.querySelector("#visitedList .row button");
        assert.ok(historyBookmarkBtn, "expected ghost-download row in #visitedList");
        historyBookmarkBtn.click();
        await flushAsync();
        const historyAdd = dom.sentMessages.find((m) => m.action === "bookmarkAdd");
        const historyEnrich = dom.sentMessages.find((m) => m.action === "bookmarkEnrich");
        assert.ok(historyAdd, "expected bookmarkAdd from History");
        assert.strictEqual(historyAdd.items[0].id, "tailspace:1234");
        assert.ok(historyEnrich, "expected bookmarkEnrich from History");
        assert.deepStrictEqual(Array.from(historyEnrich.ids), ["tailspace:1234"]);

        // B) Multi-site Queue row controls (select + remove) must send "tailspace:1234", NOT bare "1234".
        const queueRows = doc.querySelectorAll("#queueList .nhdwBmRow");
        assert.strictEqual(queueRows.length, 2);
        const tsRow = queueRows[1];
        const tsCheckbox = tsRow.querySelector("input.nhdwBmSelect");
        tsCheckbox.checked = false;
        tsCheckbox.dispatchEvent(new dom.window.Event("change"));
        const selectMsg = dom.sentMessages.find((m) => m.action === "bookmarkSelect");
        assert.ok(selectMsg, "expected bookmarkSelect");
        assert.deepStrictEqual(Array.from(selectMsg.ids), ["tailspace:1234"]);

        const tsRemove = tsRow.querySelector("button.nhdwBmRemove");
        tsRemove.click();
        const removeMsg = dom.sentMessages.find((m) => m.action === "bookmarkRemove");
        assert.ok(removeMsg, "expected bookmarkRemove");
        assert.deepStrictEqual(Array.from(removeMsg.ids), ["tailspace:1234"]);

        // C) Queue "include already downloaded" + Download selected must re-download "tailspace:1234"
        //    rather than skipping it because forced keys were inverted ("1234:tailspace").
        const includeBox = doc.querySelector(".queueToolbar label.check input[type='checkbox']");
        includeBox.checked = true;
        includeBox.dispatchEvent(new dom.window.Event("change"));
        const downloadSelected = doc.getElementById("queueDownloadSelected");
        downloadSelected.click();
        await flushAsync();
        const dlJob = dom.sentMessages.find((m) => m.action === "downloadAllDoujinshis");
        assert.ok(dlJob, "include-already-downloaded must actually dispatch downloadAllDoujinshis instead of skipping");
        assert.strictEqual(dlJob.site, "tailspace");
        assert.ok(Object.prototype.hasOwnProperty.call(dlJob.allDoujinshis, "1234"));
    });

    it("wires browser fetch into Watch Refresh so clicking Refresh fetches listings instead of failing", async () => {
        const fetchedUrls = [];
        const dom = await bootLibrary({
            libraryFiles: { "nhentai.jsonl": buildLargeIndexJsonl(2) },
            localStore: {
                libraryWatches: [
                    { id: "w1", site: "nhentai", tagIds: [2], label: "wholesome", createdAt: 1000, lastRefresh: null, lastError: "", newKeys: [] }
                ]
            },
            async fetchImpl(url) {
                fetchedUrls.push(String(url));
                return {
                    status: 200,
                    headers: { get: () => "application/json" },
                    async text() { return JSON.stringify({ result: [] }); }
                };
            }
        });
        const doc = dom.window.document;
        const refreshBtn = doc.querySelector("#watchBar .watchRow button");
        assert.ok(refreshBtn && !refreshBtn.disabled, "expected enabled Watch Refresh button");
        refreshBtn.click();
        await flushAsync(16);
        assert.strictEqual(fetchedUrls.length, 1, "clicking Refresh must invoke window.fetch for the watched tag");
        assert.ok(fetchedUrls[0].includes("tag_id=2") && fetchedUrls[0].includes("sort=date"));
        assert.ok(!doc.getElementById("watchStatus").textContent.includes("no fetch implementation"));
    });

    it("imports completed Hitomi-Downloader JSONL history via Settings -> Import Hitomi history", async () => {
        const dom = await bootLibrary({
            localStore: {
                downloadHistory: {
                    "nhentai:100": { filename: "ExistingLocal.cbz", when: 1700000000000 }
                }
            }
        });
        const doc = dom.window.document;
        const input = doc.getElementById("hitomiHistoryImportFile");
        assert.ok(input, "expected #hitomiHistoryImportFile in Settings -> Backups");

        const payload = [
            JSON.stringify({
                type: "nhentai",
                url: "https://nhentai.net/g/100/",
                dir: "E:\\Hitomi\\OverwrittenShouldNotHappen.cbz",
                complete: true,
                timestamp: 1700005000
            }),
            JSON.stringify({
                type: "hitomi",
                url: "https://hitomi.la/galleries/2543210.html",
                dir: "E:\\Hitomi\\ImportedFromHitomi.cbz",
                complete: true,
                timestamp: 1700006000
            }),
            JSON.stringify({
                type: "hitomi",
                url: "https://hitomi.la/galleries/9999999.html",
                complete: false,
                status: "incomplete"
            })
        ].join("\n");

        Object.defineProperty(input, "files", {
            configurable: true,
            value: [{ async text() { return payload; } }]
        });
        input.dispatchEvent(new dom.window.Event("change"));
        await flushAsync(16);

        const msg = dom.sentMessages.find((m) => m.action === "historyImport");
        assert.ok(msg, "expected historyImport message to extension worker");
        assert.strictEqual(msg.history["nhentai:100"].filename, "ExistingLocal.cbz", "local record must win");
        assert.strictEqual(msg.history["hitomi:2543210"].filename, "ImportedFromHitomi.cbz");
        assert.strictEqual(msg.history["hitomi:9999999"], undefined, "incomplete task must not be imported");
        assert.ok(doc.getElementById("backupStatus").textContent.includes("added 1 completed gallery record"));
    });

    it("saves, opens, tests and clears Translator settings without automatic requests", async () => {
        const requests = [];
        const dom = await bootLibrary({
            localStore: { libraryTranslatorUrl: "https://saved.example.com", libraryTranslatorToken: "saved-token", libraryTranslatorTokenUrl: "https://saved.example.com" },
            async fetchImpl(url, init) {
                requests.push({ url, init });
                return { status: 200, ok: true, headers: { get: () => "application/json" }, async json() { return { result: "MangaTranslator", version: "1.0.0", slot: "translator" }; } };
            }
        });
        const doc = dom.window.document;
        const input = doc.getElementById("translatorUrl");
        const token = doc.getElementById("translatorToken");
        const save = doc.getElementById("translatorSave");
        const open = doc.getElementById("translatorOpen");
        const test = doc.getElementById("translatorTest");
        const clear = doc.getElementById("translatorClear");
        const status = doc.getElementById("translatorStatus");
        assert.strictEqual(input.value, "https://saved.example.com");
        assert.strictEqual(token.value, "saved-token");
        assert.strictEqual(token.type, "password");
        assert.strictEqual(requests.length, 0, "loading Settings must not contact the Translator");
        assert.ok(!open.disabled && !test.disabled && !clear.disabled);

        input.value = "https://new.example.com/prefix/api/info";
        input.dispatchEvent(new dom.window.Event("input"));
        assert.strictEqual(token.value, "", "changing the URL must clear the old token from the field");
        open.click();
        assert.strictEqual(dom.openedTabs[0].url, "https://new.example.com/prefix");
        assert.ok(!dom.openedTabs[0].url.includes("token"), "Open must not put the token in the URL");
        assert.strictEqual(dom.store.libraryTranslatorUrl, "https://saved.example.com", "Open must not silently save edits");
        token.value = "fixture-token";
        token.dispatchEvent(new dom.window.Event("input"));
        save.click();
        assert.strictEqual(dom.store.libraryTranslatorUrl, "https://new.example.com/prefix");
        assert.strictEqual(dom.store.libraryTranslatorToken, "fixture-token");
        assert.strictEqual(dom.store.libraryTranslatorTokenUrl, "https://new.example.com/prefix");
        assert.strictEqual(input.value, "https://new.example.com/prefix");
        assert.ok(status.textContent.includes("saved locally"));
        assert.strictEqual(requests.length, 0, "saving must not contact the Translator");

        test.click();
        await flushAsync(12);
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].url, "https://new.example.com/prefix/api/extra/version");
        assert.strictEqual(requests[0].init.credentials, "omit");
        assert.strictEqual(requests[0].init.headers["X-Translator-Token"], "fixture-token");
        assert.ok(status.textContent.includes("Connected"));
        assert.ok(status.textContent.includes("v1.0.0"));

        clear.click();
        assert.strictEqual(dom.store.libraryTranslatorUrl, "");
        assert.strictEqual(dom.store.libraryTranslatorToken, "");
        assert.strictEqual(dom.store.libraryTranslatorTokenUrl, "");
        assert.strictEqual(input.value, "");
        assert.strictEqual(token.value, "");
        assert.ok(open.disabled && test.disabled && clear.disabled);
        assert.strictEqual(requests.length, 1, "clearing must not contact the Translator");
    });

    it("rejects unsafe Translator URLs and leaves saved settings unchanged", async () => {
        const requests = [];
        const dom = await bootLibrary({
            localStore: { libraryTranslatorUrl: "https://saved.example.com", libraryTranslatorToken: "saved-token", libraryTranslatorTokenUrl: "https://saved.example.com" },
            async fetchImpl(url) { requests.push(url); throw new TypeError("Failed to fetch"); }
        });
        const doc = dom.window.document;
        const input = doc.getElementById("translatorUrl");
        const status = doc.getElementById("translatorStatus");
        input.value = "http://remote.example.com:5002";
        input.dispatchEvent(new dom.window.Event("input"));
        doc.getElementById("translatorSave").click();
        assert.strictEqual(dom.store.libraryTranslatorUrl, "https://saved.example.com");
        assert.strictEqual(dom.store.libraryTranslatorToken, "saved-token");
        assert.ok(status.classList.contains("bad"));
        assert.ok(status.textContent.includes("HTTPS"));
        assert.strictEqual(requests.length, 0);

        input.value = "https://saved.example.com";
        input.dispatchEvent(new dom.window.Event("input"));
        doc.getElementById("translatorTest").click();
        await flushAsync(12);
        assert.strictEqual(requests.length, 1);
        assert.ok(status.textContent.includes("network or CORS"));
        assert.ok(status.textContent.includes("open the Web UI"));
        assert.ok(!doc.getElementById("translatorOpen").disabled);
    });

    it("clears invalid saved settings and ignores stale test results after editing", async () => {
        const invalid = await bootLibrary({ localStore: { libraryTranslatorUrl: "javascript:alert(1)", libraryTranslatorToken: "fixture-token" } });
        const invalidDoc = invalid.window.document;
        assert.ok(invalidDoc.getElementById("translatorStatus").textContent.includes("invalid"));
        assert.strictEqual(invalidDoc.getElementById("translatorClear").disabled, false);
        invalidDoc.getElementById("translatorClear").click();
        assert.strictEqual(invalid.store.libraryTranslatorUrl, "");
        assert.strictEqual(invalid.store.libraryTranslatorToken, "");

        let resolveRequest;
        const dom = await bootLibrary({
            localStore: { libraryTranslatorUrl: "https://saved.example.com" },
            fetchImpl() { return new Promise((resolve) => { resolveRequest = resolve; }); }
        });
        const doc = dom.window.document;
        const input = doc.getElementById("translatorUrl");
        const test = doc.getElementById("translatorTest");
        const status = doc.getElementById("translatorStatus");
        test.click();
        assert.strictEqual(test.disabled, true);
        input.value = "https://edited.example.com";
        input.dispatchEvent(new dom.window.Event("input"));
        resolveRequest({ status: 200, ok: true, headers: { get: () => "application/json" }, async json() { return { result: "MangaTranslator", version: "1.0.0", slot: "translator" }; } });
        await flushAsync(12);
        assert.strictEqual(status.textContent, "Unsaved Translator settings.");
        assert.strictEqual(test.disabled, false);
    });

    it("does not load a stored token bound to a different Translator URL", async () => {
        const dom = await bootLibrary({ localStore: {
            libraryTranslatorUrl: "https://new.example.com",
            libraryTranslatorToken: "old-token",
            libraryTranslatorTokenUrl: "https://old.example.com"
        } });
        const doc = dom.window.document;
        assert.strictEqual(doc.getElementById("translatorToken").value, "");
        assert.ok(doc.getElementById("translatorStatus").textContent.includes("not bound"));
        assert.strictEqual(doc.getElementById("translatorClear").disabled, false);
    });

    it("warns when the configured URL is the search-only Librarian slot", async () => {
        const dom = await bootLibrary({
            localStore: { libraryTranslatorUrl: "https://librarian.example.com" },
            async fetchImpl() { return { status: 200, ok: true, headers: { get: () => "application/json" }, async json() { return { result: "MangaTranslator", version: "1.0.0", slot: "librarian" }; } }; }
        });
        const doc = dom.window.document;
        doc.getElementById("translatorTest").click();
        await flushAsync(12);
        const status = doc.getElementById("translatorStatus");
        assert.ok(status.classList.contains("bad"));
        assert.ok(status.textContent.includes("search-only"));
        assert.ok(status.textContent.includes("Translator Web UI URL"));
        assert.strictEqual(doc.getElementById("translatorOpen").disabled, false);
    });

    it("keeps Librarian search/thumbnails separate from Translator jobs and downloads explicit results", async () => {
        const requests = [];
        const dom = await bootLibrary({ localStore: {
            libraryTranslatorUrl: "https://translator.example", libraryTranslatorToken: "translator-token", libraryTranslatorTokenUrl: "https://translator.example",
            libraryLibrarianUrl: "https://librarian.example", libraryLibrarianToken: "librarian-token", libraryLibrarianTokenUrl: "https://librarian.example"
        }, async fetchImpl(url, init) {
            requests.push({ url, init });
            const u = String(url);
            if (u.includes("/extra/version")) return { status: 200, headers: { get: () => "application/json" }, async json() { return { result: "MangaTranslator", slot: u.includes("librarian") ? "librarian" : "translator" }; } };
            if (u.includes("/library/search")) return { status: 200, headers: { get: () => "application/json" }, async json() { return { count: 1, items: [{ key: "Series", title: "Series Title", tags: ["vanilla"], thumb: "cover.jpg" }] }; } };
            if (u.includes("/library/thumb")) return { status: 200, headers: { get: () => "image/jpeg" }, async blob() { return new Blob(["image"], { type: "image/jpeg" }); } };
            if (u.includes("/library/translate")) return { status: 200, headers: { get: () => "application/json" }, async json() { return { id: "job-1" }; } };
            if (u.includes("/status")) return { status: 200, headers: { get: () => "application/json" }, async json() { return { id: "job-1", state: "done", to: "en", files: [{ name: "Series/cover", state: "done", pages: 1, segments: 2, outputs: ["safe.txt"] }], log: ["finished"] }; } };
            if (u.includes("/file")) return { status: 200, headers: { get: () => "text/plain" }, async blob() { return new Blob(["translated"], { type: "text/plain" }); } };
            throw new Error("Unexpected URL: " + u);
        } });
        const doc = dom.window.document;
        dom.window.URL.createObjectURL = () => "blob:fixture"; dom.window.URL.revokeObjectURL = () => {};
        dom.window.HTMLAnchorElement.prototype.click = function () {};
        assert.strictEqual(requests.length, 0, "boot must not contact either slot");
        doc.querySelector('#rail button[data-section="translate"]').click();
        doc.getElementById("librarianSearch").value = "Series";
        doc.getElementById("librarianSearchGo").click();
        await flushAsync(20);
        assert.ok(requests.some((r) => r.url.includes("librarian.example/api/extra/version")));
        assert.ok(requests.some((r) => r.url.includes("librarian.example/api/library/search?q=Series")));
        assert.ok(requests.some((r) => r.url.includes("librarian.example/api/library/thumb?key=cover.jpg")));
        assert.ok(requests.filter((r) => r.url.includes("librarian.example")).every((r) => r.init.headers["X-Translator-Token"] === "librarian-token"));
        const checkbox = doc.querySelector("#librarianResults input.rowSelect"); assert.ok(checkbox); checkbox.checked = true; checkbox.dispatchEvent(new dom.window.Event("change"));
        assert.strictEqual(doc.getElementById("translationStart").disabled, false);
        doc.getElementById("translationStart").click(); await flushAsync(25);
        const post = requests.find((r) => r.url.includes("translator.example/api/library/translate")); assert.ok(post); assert.strictEqual(post.init.headers["X-Translator-Token"], "translator-token"); assert.deepStrictEqual(Array.from(JSON.parse(post.init.body).keys), ["Series"]);
        assert.ok(doc.getElementById("translationStatus").textContent.includes("Finished"));
        const download = doc.querySelector("#translationResults button"); assert.ok(download); download.click(); await flushAsync(15);
        assert.ok(requests.some((r) => r.url.includes("translator.example/api/file?id=job-1&name=safe.txt") && r.init.headers["X-Translator-Token"] === "translator-token"));
        assert.ok(requests.filter((r) => r.url.includes("translator.example")).every((r) => r.init.headers["X-Translator-Token"] === "translator-token"));
        doc.getElementById("librarianUrl").value = "https://other-librarian.example";
        doc.getElementById("librarianUrl").dispatchEvent(new dom.window.Event("input"));
        assert.strictEqual(doc.getElementById("librarianToken").value, "");
        doc.getElementById("librarianSave").click(); await flushAsync(15);
        assert.strictEqual(doc.getElementById("translationStart").disabled, true);
        assert.strictEqual(doc.querySelectorAll("#librarianResults .card").length, 0);
        dom.window.close();
    });

    it("pages broad Librarian results and reuses thumbnails instead of refetching them", async () => {
        const thumbs = [];
        const items = Array.from({ length: 61 }, (_, i) => ({ key: "Item" + i, title: "Item " + i, tags: [], thumb: "cover" + i + ".jpg" }));
        const dom = await bootLibrary({ localStore: { libraryLibrarianUrl: "https://librarian.example" }, async fetchImpl(url) {
            const u = String(url);
            if (u.includes("/extra/version")) return { status: 200, headers: { get: () => "application/json" }, async json() { return { result: "MangaTranslator", slot: "librarian" }; } };
            if (u.includes("/search")) return { status: 200, headers: { get: () => "application/json" }, async json() { return { count: items.length, items }; } };
            if (u.includes("/thumb")) { thumbs.push(u); return { status: 200, headers: { get: () => "image/jpeg" }, async blob() { return new Blob(["image"], { type: "image/jpeg" }); } }; }
            throw new Error(u);
        } });
        dom.window.URL.createObjectURL = () => "blob:fixture"; dom.window.URL.revokeObjectURL = () => {};
        const doc = dom.window.document; doc.getElementById("librarianSearchGo").click(); await flushAsync(35);
        assert.strictEqual(doc.querySelectorAll("#librarianResults .card").length, 60); assert.strictEqual(thumbs.length, 60); assert.strictEqual(doc.getElementById("librarianMore").hidden, false);
        doc.getElementById("librarianMore").click(); await flushAsync(25);
        assert.strictEqual(doc.querySelectorAll("#librarianResults .card").length, 61); assert.strictEqual(thumbs.length, 61); assert.strictEqual(doc.getElementById("librarianMore").hidden, true);
        dom.window.close();
    });

    it("does not upload on file selection and refuses a wrong-slot Translator before sending files", async () => {
        const requests = [];
        const dom = await bootLibrary({ localStore: { libraryTranslatorUrl: "https://wrong.example", libraryTranslatorToken: "token", libraryTranslatorTokenUrl: "https://wrong.example" }, async fetchImpl(url, init) { requests.push({ url, init }); return { status: 200, headers: { get: () => "application/json" }, async json() { return { result: "MangaTranslator", slot: "librarian" }; } }; } });
        const doc = dom.window.document; const input = doc.getElementById("translationFiles");
        Object.defineProperty(input, "files", { configurable: true, value: [new dom.window.File(["data"], "My Page.png", { type: "image/png" })] });
        input.dispatchEvent(new dom.window.Event("change")); assert.strictEqual(requests.length, 0); assert.strictEqual(doc.getElementById("translationUpload").disabled, false);
        doc.getElementById("translationUpload").click(); await flushAsync(15);
        assert.strictEqual(requests.length, 1); assert.ok(requests[0].url.endsWith("/api/extra/version")); assert.ok(doc.getElementById("translationStatus").textContent.includes("search-only"));
        dom.window.close();
    });

    it("shows persisted reconnects and scans duplicates without deleting anything", async () => {
        const marker = (id) => JSON.stringify({ version: 1, volumeId: id });
        const ledger = (id, path) => JSON.stringify({ version: 1, volumeId: id, archives: [{ key: "nhentai:1", relPath: path, bytes: 7 }], slices: [], samples: [], thumbs: [] });
        const d = makeVolumeDir("D", { ".nhdw-volume.json": marker("d"), "D.zip": "archive", "library/volume-ledger.json": ledger("d", "D.zip") });
        const e = makeVolumeDir("E", { ".nhdw-volume.json": marker("e"), "E.zip": "archive", "library/volume-ledger.json": ledger("e", "E.zip") });
        const volumes = [{ volumeId: "d", label: "D", handle: d, role: "primary", addedAt: 1, lastOnlineAt: 1, lastStatus: "online" }, { volumeId: "e", label: "E", handle: e, role: "secondary", addedAt: 2, lastOnlineAt: 1, lastStatus: "offline" }];
        const dom = await bootLibrary({ indexedDb: makeVolumeDb(volumes) }); const doc = dom.window.document;
        await flushAsync(30);
        assert.strictEqual(doc.getElementById("volumeReconnect").hidden, false);
        assert.ok(doc.getElementById("volumeReconnectText").textContent.includes("E reconnected"));
        assert.ok(doc.getElementById("volumeReviewStatus").textContent.includes("1 duplicate group"));
        assert.strictEqual(d.map.has("D.zip"), true); assert.strictEqual(e.map.has("E.zip"), true);
        doc.getElementById("volumeReconnectReview").click(); await flushAsync(20);
        assert.strictEqual(doc.querySelector('section[data-name="settings"]').hidden, false);
        e.map.delete(".nhdw-volume.json"); doc.getElementById("dataRootRescan").click(); await flushAsync(25);
        assert.ok(doc.getElementById("dataRootStatus").textContent.includes("Unplugged"));
        assert.strictEqual(doc.getElementById("volumeReview").disabled, true);
        dom.window.close();
    });

    it("opens Translate from Browse selection without assuming local IDs are backend keys", async () => {
        const dom = await bootLibrary({ libraryFiles: { "nhentai.jsonl": buildLargeIndexJsonl(1) } });
        const doc = dom.window.document; const select = doc.querySelector("#results input.rowSelect"); select.checked = true; select.dispatchEvent(new dom.window.Event("change"));
        assert.strictEqual(doc.getElementById("translateSelection").disabled, false); doc.getElementById("translateSelection").click();
        assert.strictEqual(doc.querySelector('section[data-name="translate"]').hidden, false); assert.ok(doc.getElementById("translationBrowseHint").textContent.includes("not assumed")); assert.strictEqual(doc.getElementById("translationKeys").value, "");
        dom.window.close();
    });

    it("exports <site>.full.jsonl via Settings -> Export librarian .full.jsonl and ignores .full.jsonl on reload", async () => {
        const compactJsonl = buildLargeIndexJsonl(3);
        const dom = await bootLibrary({
            libraryFiles: { "nhentai.jsonl": compactJsonl }
        });
        const doc = dom.window.document;
        const btn = doc.getElementById("exportFullCatalog");
        assert.ok(btn, "expected #exportFullCatalog button in Settings");
        btn.click();
        for (let i = 0; i < 100 && btn.disabled; i++) {
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
        await flushAsync(8);

        const libMap = dom.opfs._dirs.get("library")._map;
        assert.strictEqual(libMap.get("nhentai.jsonl"), compactJsonl, "compact <site>.jsonl must stay untouched");
        assert.strictEqual(libMap.has("nhentai.full.jsonl.tmp"), false, ".tmp staging file must be cleaned up");
        const fullText = libMap.get("nhentai.full.jsonl");
        assert.ok(fullText, "expected nhentai.full.jsonl to be written");
        const lines = fullText.trim().split("\n");
        assert.strictEqual(lines.length, 4);
        assert.deepStrictEqual(JSON.parse(lines[0]), {
            _meta: { schema: 1, kind: "full", site: "nhentai", count: 3 }
        });
        const firstEntry = JSON.parse(lines[1]);
        assert.strictEqual(firstEntry.key, "nhentai:100001");
        assert.ok(typeof firstEntry.thumb_path === "string" && firstEntry.thumb_path.startsWith("thumbs/"));
        assert.ok(doc.getElementById("importStatus").textContent.includes("nhentai.full.jsonl (3 titles)"));

        // Boot a fresh instance with nhentai.jsonl, nhentai.full.jsonl, nhentai.vecs.jsonl,
        // and *.tmp files present: loadAllIndexes() must parse ONLY nhentai.jsonl, skip all
        // companions + .tmp files with zero parse errors, and Remove must clean them up.
        const vecsText = [
            JSON.stringify({ _meta: { schema: 1, kind: "vecs", dim: 4, blob: "v1" } }),
            JSON.stringify({ key: "nhentai:100001", vec: [0.5, 0.5, 0.5, 0.5] }),
        ].join("\n") + "\n";
        const domReloaded = await bootLibrary({
            libraryFiles: {
                "nhentai.jsonl": compactJsonl,
                "nhentai.full.jsonl": fullText,
                "nhentai.vecs.jsonl": vecsText,
                "nhentai.full.jsonl.tmp": "stale-full-tmp",
                "nhentai.vecs.jsonl.tmp": "stale-vecs-tmp",
                "nhentai.jsonl.tmp": "stale-index-tmp",
            }
        });
        const reloadedDoc = domReloaded.window.document;
        assert.strictEqual(reloadedDoc.getElementById("importStatus").textContent, "");
        assert.strictEqual(reloadedDoc.querySelectorAll("#results .card").length, 3);

        const removeBtn = reloadedDoc.querySelector("#sourceList .sourceLine button");
        assert.ok(removeBtn, "expected Remove button in #sourceList");
        removeBtn.click();
        for (let i = 0; i < 50 && domReloaded.opfs._dirs.get("library")._map.has("nhentai.jsonl"); i++) {
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
        await flushAsync(8);
        const reloadedLibMap = domReloaded.opfs._dirs.get("library")._map;
        assert.strictEqual(reloadedLibMap.has("nhentai.jsonl"), false, "expected primary <site>.jsonl removed");
        assert.strictEqual(reloadedLibMap.has("nhentai.full.jsonl"), false, "expected companion <site>.full.jsonl removed");
        assert.strictEqual(reloadedLibMap.has("nhentai.vecs.jsonl"), false, "expected companion <site>.vecs.jsonl removed");
        assert.strictEqual(reloadedLibMap.has("nhentai.full.jsonl.tmp"), false, "expected .full.jsonl.tmp removed");
        assert.strictEqual(reloadedLibMap.has("nhentai.vecs.jsonl.tmp"), false, "expected .vecs.jsonl.tmp removed");
        assert.strictEqual(reloadedLibMap.has("nhentai.jsonl.tmp"), false, "expected .jsonl.tmp removed");
    });
});
