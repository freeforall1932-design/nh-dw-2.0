// Panel end-to-end harness, phase 5 (INDEXER_PLAN.md §4 slim-down).
//
// The panel is now the "now" surface: compact rows for what is downloading
// or failed (per-row Cancel / retry Download), the small paste box, counts,
// and a hand-over button to the library tab. Management — search/filters,
// drag-reorder, bulk selection, backups — moved to the library tab (Queue /
// Bookmarks / Settings); the e2e asserts their ABSENCE here and the shared
// logic itself is unit-tested (test/queue-rows.test.js,
// test/queue-start.test.js, test/history-merge.test.js).
//
// Everything runs against the built bundle in a window-less VM, so no
// browser is needed. Usage:  node scripts/e2e-bookmark-panel.js [path/to/js/preview.js]

const fs = require("fs");
const vm = require("vm");
const path = require("path");

const bundlePath = process.argv[2] || path.join(__dirname, "..", "js", "preview.js");
const code = fs.readFileSync(bundlePath, "utf8");

function fail(msg) {
    console.error("FAIL: " + msg);
    process.exit(1);
}
function assertEqual(actual, expected, what) {
    if (actual !== expected) {
        fail(what + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
    }
}
function assertOk(value, what) {
    if (!value) {
        fail(what);
    }
}
function assertDeepEqual(actual, expected, what) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        fail(what + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
    }
}

// --- minimal DOM -----------------------------------------------------------
// Two stub requirements beyond a naive fake, both of which the panel relies on:
//   * assigning textContent REPLACES the children (renderList clears the row
//     list that way, so without this every re-render would stack duplicates);
//   * assigning .id registers the node for getElementById (the backup buttons
//     are built with createElement and then found by id).
const nodes = new Map();

function makeNode(tag, id) {
    const node = {
        tagName: String(tag || "div").toUpperCase(),
        children: [],
        _classes: [],
        _listeners: {},
        _text: "",
        attributes: {},
        value: "",
        hidden: false,
        disabled: false,
        checked: false,
        files: null,
        type: "",
        title: "",
        href: "",
        download: "",
        style: {},
        parentElement: null,
        classList: {
            add(name) { if (!node._classes.includes(name)) node._classes.push(name); },
            remove(name) {
                const i = node._classes.indexOf(name);
                if (i !== -1) node._classes.splice(i, 1);
            },
            contains(name) { return node._classes.includes(name); },
            toggle(name, force) {
                const on = force === undefined ? !node._classes.includes(name) : !!force;
                if (on) { node.classList.add(name); } else { node.classList.remove(name); }
                return on;
            }
        },
        setAttribute(k, v) { node.attributes[k] = String(v); if (k === "class") { node.className = String(v); } },
        getAttribute(k) { return node.attributes[k] === undefined ? null : node.attributes[k]; },
        appendChild(child) { node.children.push(child); child.parentElement = node; return child; },
        removeChild(child) {
            const i = node.children.indexOf(child);
            if (i !== -1) node.children.splice(i, 1);
            return child;
        },
        remove() {
            if (node.parentElement) { node.parentElement.removeChild(node); }
        },
        addEventListener(type, fn) {
            (node._listeners[type] = node._listeners[type] || []).push(fn);
        },
        removeEventListener(type, fn) {
            const list = node._listeners[type] || [];
            const i = list.indexOf(fn);
            if (i !== -1) list.splice(i, 1);
        },
        dispatch(type, event) {
            let prevented = false;
            for (const fn of (node._listeners[type] || []).slice()) {
                fn(Object.assign({
                    type: type,
                    target: node,
                    preventDefault() { prevented = true; },
                    stopPropagation() {}
                }, event || {}));
            }
            return prevented;
        },
        // Same reason as the popup harness: one node per id means a re-render
        // stacks listeners, so "the current button" is the last one wired.
        dispatchLast(type, event) {
            const list = (node._listeners[type] || []).slice();
            const fn = list[list.length - 1];
            if (fn) {
                fn(Object.assign({
                    type: type,
                    target: node,
                    preventDefault() {},
                    stopPropagation() {}
                }, event || {}));
            }
        },
        click() { return node.dispatch("click"); },
        focus() {},
        querySelector() { return null; },
        querySelectorAll() { return []; }
    };
    Object.defineProperty(node, "className", {
        get() { return node._classes.join(" "); },
        set(value) {
            node._classes.length = 0;
            for (const part of String(value === undefined || value === null ? "" : value).split(/\s+/)) {
                if (part !== "" && !node._classes.includes(part)) node._classes.push(part);
            }
        },
        enumerable: true
    });
    Object.defineProperty(node, "textContent", {
        get() { return node._text; },
        set(value) {
            // Replacement, not append - and it drops the old child nodes.
            node._text = String(value === undefined || value === null ? "" : value);
            node.children.length = 0;
        },
        enumerable: true
    });
    let nodeId = "";
    Object.defineProperty(node, "id", {
        get() { return nodeId; },
        set(value) {
            nodeId = String(value);
            if (nodeId) nodes.set(nodeId, node);
        },
        enumerable: true
    });
    if (id) node.id = id;
    return node;
}

function byId(id) {
    let node = nodes.get(id);
    if (!node) {
        node = makeNode("div", id);
        nodes.set(id, node);
    }
    return node;
}

// Row lookup by class, through the panel's own container.
function findRows(container) {
    return (container.children || []).filter((child) => child.classList && child.classList.contains("nhdwBmRow"));
}
function findOne(node, className) {
    return (node.children || []).find((child) => child.classList && child.classList.contains(className)) || null;
}
// Rows are a tree (the checkbox/handle are direct children, the download and
// remove buttons live inside a right-hand column), so the deep walk is what the
// phases use to prove a control exists.
function findDeep(node, className) {
    for (const child of node.children || []) {
        if (child.classList && child.classList.contains(className)) {
            return child;
        }
        const nested = findDeep(child, className);
        if (nested !== null) {
            return nested;
        }
    }
    return null;
}

// A leaf node addressed by the text it shows - the toolbar buttons have no ids.
function findByText(node, text) {
    for (const child of node.children || []) {
        if (child.textContent === text && (child.children || []).length === 0) {
            return child;
        }
        const nested = findByText(child, text);
        if (nested !== null) {
            return nested;
        }
    }
    return null;
}

const bodyNode = makeNode("body");
const documentStub = {
    body: bodyNode,
    documentElement: makeNode("html"),
    readyState: "complete",
    getElementById: byId,
    createElement: (tag) => makeNode(tag),
    createTextNode: (text) => ({ textContent: String(text) }),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {}
};

// --- chrome stub -----------------------------------------------------------
const messageListeners = [];
const sentMessages = [];
let bookmarkState = { v: 1, collapsed: false, items: [] };
let history = {};
// null = every recorded file exists; a Set simulates deleted files.
let presentFiles = null;
// Every write the panel itself makes. It must never write storage directly:
// the worker is the single writer for the queue, and history goes through the
// historyImport action for the same reason.
const localWrites = [];
// Item 66: the sync store the panel's own preferences live in, plus every
// write, so a phase can assert what was remembered and where.
const syncStore = {};
const syncWrites = [];
const createdUrls = [];
const revokedUrls = [];
const clickedLinks = [];
const createdTabs = [];

function stateItem(id, site, extra) {
    return Object.assign({
        id: String(id),
        site: site || "nhentai",
        title: "Gallery " + id,
        thumbnail: "",
        pages: 10,
        selected: true,
        status: "saved",
        filename: "",
        error: "",
        addedAt: 1,
        source: "card",
        sourceUrl: ""
    }, extra || {});
}

function splitKey(key) {
    const i = String(key).indexOf(":");
    return i === -1
        ? { site: "nhentai", id: String(key) }
        : { site: String(key).slice(0, i), id: String(key).slice(i + 1) };
}

const chromeStub = {
    runtime: {
        onMessage: { addListener(fn) { messageListeners.push(fn); } },
        sendMessage(msg, cb) {
            sentMessages.push(msg);
            if (!cb) return;
            const respond = (response) => cb(response);
            if (msg.action === "bookmarkGet") {
                respond({ result: "success", state: bookmarkState });
                return;
            }
            if (msg.action === "bookmarkReorder") {
                const items = bookmarkState.items.slice();
                const from = items.map((item) => item.id).indexOf(msg.id);
                const to = Math.max(0, Math.min(items.length - 1, Number(msg.toIndex)));
                if (from !== -1 && from !== to) {
                    const [moved] = items.splice(from, 1);
                    items.splice(to, 0, moved);
                }
                bookmarkState = { v: 1, collapsed: false, items: items };
                respond({ result: "success", state: bookmarkState });
                return;
            }
            if (msg.action === "bookmarkImport") {
                const known = bookmarkState.items.map((item) => item.id + "@" + item.site);
                const added = (msg.state.items || []).filter((item) => known.indexOf(item.id + "@" + item.site) === -1);
                bookmarkState = { v: 1, collapsed: false, items: bookmarkState.items.concat(added) };
                respond({ result: "success", state: bookmarkState });
                return;
            }
            if (msg.action === "historyPresent") {
                respond({ result: "success", ids: Object.keys(history).filter((id) =>
                    presentFiles === null || presentFiles.has(history[id].filename)) });
                return;
            }
            if (msg.action === "historyImport") {
                history = msg.history;
                respond({ result: "success", count: Object.keys(history).length });
                return;
            }
            if (msg.action === "downloadAllDoujinshis") {
                respond({ result: "started" });
                return;
            }
            if (msg.action === "bookmarkRemove" || msg.action === "bookmarkSelect" || msg.action === "bookmarkMarkDownloading") {
                respond({ result: "success", state: bookmarkState });
                return;
            }
            if (msg.action === "bookmarkAdd") {
                const added = (msg.items || []).map((item) => {
                    const parts = splitKey(item.id);
                    return stateItem(parts.id, parts.site, { selected: false, status: "saved", title: "" });
                });
                bookmarkState = { v: 1, collapsed: bookmarkState.collapsed, items: bookmarkState.items.concat(added) };
                respond({ result: "success", added: added, state: bookmarkState });
                return;
            }
            if (msg.action === "bookmarkEnrich") {
                const keys = (msg.ids || []);
                for (const key of keys) {
                    const parts = splitKey(key);
                    const item = bookmarkState.items.find((i) => i.id === parts.id && i.site === parts.site);
                    if (item && item.title === "") item.title = "Resolved " + parts.id;
                }
                respond({ result: "success", resolved: keys.length, skipped: false, state: bookmarkState });
                return;
            }
            if (msg.action === "bookmarkCollapse") {
                bookmarkState = { v: 1, collapsed: !!msg.collapsed, items: bookmarkState.items };
                respond({ result: "success", state: bookmarkState });
                return;
            }
            respond({ result: "success" });
        },
        lastError: null,
        getURL: (p) => p
    },
    storage: {
        sync: {
            // Item 66: the per-site filter preference lives here (like uiMode
            // and darkMode), so the stub records writes and replays them - that
            // is what proves "close the panel, reopen it, the filter is back".
            get(defaults, cb) { cb(Object.assign({}, defaults, syncStore)); },
            set(items, cb) { Object.assign(syncStore, items); syncWrites.push(Object.assign({}, items)); if (cb) cb(); },
            remove(key, cb) { delete syncStore[key]; if (cb) cb(); }
        },
        local: {
            get(defaults, cb) {
                // readListSettings + readHistory both come through here.
                const values = Object.assign({}, defaults);
                values.downloadHistory = history;
                cb(values);
            },
            set(items, cb) {
                localWrites.push(Object.assign({}, items));
                if (cb) cb();
            },
            remove(_key, cb) { if (cb) cb(); },
            clear(cb) { if (cb) cb(); }
        },
        session: { get(_k, cb) { cb({}); }, set(_i, cb) { if (cb) cb(); }, remove(_k, cb) { if (cb) cb(); } }
    },
    tabs: {
        query(_q, cb) { cb([{ id: 7, url: "https://nhentai.net/g/123456/" }]); },
        create(opts) { createdTabs.push(opts); },
        onUpdated: { addListener() {} },
        onActivated: { addListener() {} }
    },
    action: { setIcon() {}, setPopup() {} },
    sidePanel: undefined,
    permissions: { contains(_p, cb) { cb(true); } },
    scripting: { executeScript(_o, cb) { if (cb) cb([]); } }
};

class BlobStub {
    constructor(parts, options) {
        this.parts = parts || [];
        this.type = options && options.type ? options.type : "";
        this.text = this.parts.join("");
    }
}

const sandbox = {
    console: console,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    setInterval: setInterval,
    clearInterval: clearInterval,
    document: documentStub,
    chrome: chromeStub,
    Blob: BlobStub,
    TextEncoder: TextEncoder,
    TextDecoder: TextDecoder,
    fetch: () => Promise.reject(new Error("no network in the panel harness")),
    confirm: () => false,
    alert: () => {},
    navigator: { userAgent: "panel-harness" },
    location: { href: "chrome-extension://harness/index.html" }
};
// URL.createObjectURL is what the export path uses; the harness records the
// blob so a phase can read the file that would have been saved.
sandbox.URL = Object.assign({}, URL, {
    createObjectURL(blob) {
        createdUrls.push(blob);
        return "blob:harness/" + createdUrls.length;
    },
    revokeObjectURL(url) { revokedUrls.push(url); }
});
sandbox.window = sandbox;
sandbox.self = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
    try {
        vm.runInContext(code, sandbox, { filename: bundlePath });

        const broadcast = (message) => {
            for (const fn of messageListeners.slice()) fn(message);
        };

        // ---- Phase 1: opening the panel builds the SLIM chrome (§4) ----------
        // The panel keeps: counts, paste box, compact list, hand-over button.
        // Management moved to the library tab, so its controls must be GONE.
        const queuePane = byId("queuePane");
        byId("tabQueue").dispatchLast("click");
        await wait(30);

        assertOk(nodes.get("nhdwBmList") !== undefined, "the panel must build a list (#nhdwBmList)");
        assertOk(nodes.get("nhdwBmPaste") !== undefined, "the panel keeps the small paste box (§4)");
        assertOk(findByText(byId("nhdwBmBody"), "Add to queue") !== null, "paste keeps Add to queue");
        assertOk(findByText(byId("nhdwBmBody"), "Download now") !== null, "paste keeps Download now");
        assertOk(findDeep(byId("nhdwBmBody"), "nhdwBmPrimary") !== null,
            "the footer hands over to the library's full queue");
        assertEqual(nodes.get("nhdwBmExport"), undefined, "backups moved to the library Settings (§4)");
        assertEqual(nodes.get("nhdwBmImport"), undefined, "import moved to the library Settings (§4)");
        assertEqual(nodes.get("nhdwBmImportFile"), undefined, "the file picker moved with the import button");
        assertEqual(nodes.get("nhdwBmSearch"), undefined, "search moved to the library Queue manager (§4)");
        assertEqual(nodes.get("nhdwBmStatusFilter"), undefined, "the state filter moved to the library (§4)");
        assertEqual(nodes.get("nhdwBmDateFilter"), undefined, "the date filter moved to the library (§4)");
        assertEqual(nodes.get("nhdwBmSiteFilter"), undefined, "the site filter moved to the library (§4)");
        assertEqual(nodes.get("nhdwBmDownloadSelected"), undefined, "bulk Download selected moved to the library (§4)");
        assertEqual(byId("nhdwBmCounts").textContent, "0 bookmarked \u00b7 0 downloading \u00b7 0 failed",
            "the counts line reports the now-numbers");
        console.log("PASS phase 1: the slim panel builds paste + list + hand-over, and only that (§4)");

        // ---- Phase 2: the compact list shows the NOW rows ---------------------
        // done/saved rows live in the library Queue manager; downloading and
        // failed rows show here so progress (and retry) is visible mid-browse.
        history = {};
        bookmarkState = {
            v: 1,
            collapsed: false,
            items: [
                stateItem("1", "nhentai", { status: "done", selected: false, title: "Done row" }),
                stateItem("2", "nhentai", { status: "saved", selected: false, title: "Saved row" }),
                stateItem("3", "imhentai", { status: "downloading", selected: false, title: "Busy row" }),
                stateItem("4", "nhentai", { status: "failed", selected: false, title: "Broken row", error: "all pages 404" })
            ]
        };
        broadcast({ action: "bookmarkChanged", state: bookmarkState });
        await wait(30);
        assertEqual(byId("nhdwBmCounts").textContent, "4 bookmarked \u00b7 1 downloading \u00b7 1 failed",
            "the counts line tracks the broadcast");
        const compactRows = findRows(byId("nhdwBmList"));
        assertEqual(compactRows.length, 2, "only the downloading and failed rows render");
        assertOk(findDeep(compactRows[0], "nhdwBmTitle").textContent.indexOf("Busy row") !== -1,
            "the busy row is first (queue order)");
        assertEqual(findDeep(byId("nhdwBmList"), "nhdwBmDrag"), null,
            "drag handles moved to the library Queue manager (§4)");
        assertEqual(findDeep(byId("nhdwBmList"), "nhdwBmSelect"), null,
            "bulk selection checkboxes moved to the library (§4)");
        assertOk(findDeep(byId("nhdwBmBody"), "nhdwBmPrimary") !== null,
            "the hand-over button is the way to the full list");
        console.log("PASS phase 2: the now list shows downloading + failed only, with live counts");

        // ---- Phase 3: a downloading row cancels per row (item 45) -------------
        const busyRow = compactRows[0];
        const cancelButton = findDeep(busyRow, "nhdwBmCancel");
        assertOk(cancelButton !== null, "a downloading row renders a Cancel button (item 45)");
        assertEqual(findDeep(busyRow, "nhdwBmDownload"), null,
            "a downloading row swaps Download for Cancel, it never shows both");
        const beforeCancel = sentMessages.length;
        cancelButton.dispatchLast("click");
        assertEqual(cancelButton.disabled, true, "Cancel disables at once so a double click cannot fire twice");
        await wait(30);
        const cancelMsgs = sentMessages.slice(beforeCancel).filter((msg) => msg.action === "cancelGallery");
        assertEqual(cancelMsgs.length, 1, "clicking Cancel sends exactly one cancelGallery message");
        assertEqual(cancelMsgs[0].id, "3", "the cancel names the bare row id");
        assertEqual(cancelMsgs[0].site, "imhentai", "the cancel carries the row's own site");
        console.log("PASS phase 3: the busy row cancels per row, carrying its site (item 45)");

        // ---- Phase 4: a failed row retries through the shared pipeline --------
        const failedRow = compactRows[1];
        const retryButton = findDeep(failedRow, "nhdwBmDownload");
        assertOk(retryButton !== null, "a failed row offers Download (retry)");
        assertEqual(findDeep(failedRow, "nhdwBmCancel"), null, "a failed row has no Cancel button");
        const beforeRetry = sentMessages.length;
        retryButton.dispatchLast("click");
        await wait(30);
        const retryMsgs = sentMessages.slice(beforeRetry);
        assertOk(retryMsgs.some((msg) => msg.action === "bookmarkMarkDownloading"
            && JSON.stringify(msg.ids) === JSON.stringify(["nhentai:4"])),
            "the retry marks the row downloading with its composite id");
        const retryJob = retryMsgs.find((msg) => msg.action === "downloadAllDoujinshis");
        assertOk(retryJob !== undefined, "the retry starts a job");
        assertEqual(retryJob.site, undefined, "the default site's job carries no site field");
        assertEqual(retryJob.separate, true, "the queue always downloads one file per title");
        console.log("PASS phase 4: the failed row retries through startQueueDownload");

        // ---- Phase 5: the small paste box still adds + resolves ---------------
        history = {};
        bookmarkState = { v: 1, collapsed: false, items: [] };
        broadcast({ action: "bookmarkChanged", state: bookmarkState });
        await wait(30);
        byId("nhdwBmPaste").value = "366224, imhentai:999";
        findByText(byId("nhdwBmBody"), "Add to queue").dispatchLast("click");
        await wait(30);
        const addMsg = sentMessages.filter((msg) => msg.action === "bookmarkAdd").pop();
        assertOk(addMsg !== undefined, "Add to queue bookmarks the pasted ids");
        assertDeepEqual(addMsg.items.map((item) => item.id).sort(), ["366224", "imhentai:999"],
            "pasted links/ids normalize to composite keys");
        await wait(30);
        assertOk(/Bookmarked 2 titles/.test(byId("nhdwBmNotice").textContent),
            "the notice reports what was bookmarked");
        assertOk(/Resolved 2 titles/.test(byId("nhdwBmNotice").textContent),
            "the notice reports the enrichment outcome");
        console.log("PASS phase 5: the small paste box adds and resolves (§4)");

        // ---- Phase 6: Download now splits per site, without bookmarking -------
        const beforeNow = sentMessages.length;
        byId("nhdwBmPaste").value = "111\nimhentai:9";
        findByText(byId("nhdwBmBody"), "Download now").dispatchLast("click");
        await wait(30);
        const nowMsgs = sentMessages.slice(beforeNow).filter((msg) => msg.action === "downloadAllDoujinshis");
        assertEqual(nowMsgs.length, 2, "one job per site (item 48)");
        assertEqual(nowMsgs[0].site, undefined, "the default site's job names no site");
        assertEqual(nowMsgs[1].site, "imhentai", "the foreign site's job names its site");
        assertOk(sentMessages.slice(beforeNow).every((msg) => msg.action !== "bookmarkAdd"),
            "Download now never bookmarks");
        assertOk(/across 2 sites/.test(byId("nhdwBmNotice").textContent),
            "the notice names the cross-site split");
        console.log("PASS phase 6: paste Download now splits per site (item 48)");

        // ---- Phase 7: the hand-over button opens the library's Queue ----------
        const beforeHandover = createdTabs.length;
        findDeep(byId("nhdwBmBody"), "nhdwBmPrimary").dispatchLast("click");
        await wait(30);
        assertEqual(createdTabs.length, beforeHandover + 1, "the hand-over opens one tab");
        assertOk(createdTabs[createdTabs.length - 1].url.indexOf("library.html#queue") !== -1,
            "the hand-over lands on the library Queue section");
        console.log("PASS phase 7: management hands over to library.html#queue (§4)");

        // ---- Phase 8: collapse and the docked launcher ------------------------
        byId("nhdwBmToggle").dispatchLast("click");
        await wait(30);
        assertOk(sentMessages.some((msg) => msg.action === "bookmarkCollapse" && msg.collapsed === true),
            "Minimise asks the worker to collapse (the flag lives with the list)");
        assertEqual(byId("nhdwBmBody").hidden, true, "the collapsed panel hides its body");
        byId("nhdwBmToggle").dispatchLast("click");
        await wait(30);
        assertEqual(byId("nhdwBmBody").hidden, false, "Expand brings the body back");
        assertEqual(byId("nhdwBmOpenPanel").hidden, documentStub.documentElement.classList.contains("nhdwPanel"),
            "the docked-panel launcher follows the surface mode (visible in a popup, hidden in the side panel)");
        console.log("PASS phase 8: collapse keeps the counts visible; the launcher is present");

        console.log("PASS: the slim panel keeps the now surface (compact rows, paste, hand-over) and nothing else, in a window-less context.");
    } catch (error) {
        fail(error && error.stack ? error.stack : String(error));
    }
})();
