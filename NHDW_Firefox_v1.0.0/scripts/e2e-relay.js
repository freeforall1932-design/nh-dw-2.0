// Service-worker relay test: load the built js/background.js in a window-less
// VM context with a chrome.offscreen stub and prove that the service worker
// forwards download commands to the offscreen document and answers the popup.
//
// Usage:  node scripts/e2e-relay.js [path/to/js/background.js]
// Exit code 0 = relay behaves correctly.

const fs = require("fs");
const vm = require("vm");
const path = require("path");

const bundlePath = process.argv[2] || path.join(__dirname, "..", "js", "background.js");
const code = fs.readFileSync(bundlePath, "utf8");

let onMessageHandler = null;
const relays = [];            // messages sent to the offscreen document
const broadcasts = [];        // messages sent to the popup
const downloadChangedListeners = [];
const downloadItems = {};     // downloadId -> {id, state} for downloads.search
const cancelledDownloads = [];
function fireDownloadChanged(delta) { for (const fn of downloadChangedListeners) fn(delta); }
const downloadCalls = [];     // chrome.downloads.download calls by the worker
const executeScriptCalls = [];
let createDocumentCalls = 0;
let closeDocumentCalls = 0;
let hasDocumentResult = false;
// What the simulated offscreen document answers for isDownloadFinished.
let offscreenFinished = false;
// chrome.storage.session backing store (the active-job marker lives here).
const sessionStore = {};
// chrome.action.setPopup calls made by the UI-mode (popup vs side panel) switch.
const actionPopupCalls = [];

const chromeStub = {
    tabs: {
        onUpdated: { addListener() {} },
        onActivated: { addListener() {} },
        query(_query, cb) { cb([{ url: "https://nhentai.net/g/1/" }]); }
    },
    action: {
        setIcon() {},
        // The UI-mode switch clears / restores the action popup so a toolbar
        // click can open the side panel instead.
        setPopup(details) { actionPopupCalls.push(details); }
    },
    storage: {
        sync: { get(defaults, cb) { cb(Object.assign({}, defaults)); } },
        local: { get(defaults, cb) { cb(Object.assign({}, defaults)); } },
        session: {
            get(key, cb) { cb(typeof key === "string" ? { [key]: sessionStore[key] } : Object.assign({}, sessionStore)); },
            set(items, cb) { Object.assign(sessionStore, items); if (cb) cb(); },
            remove(key, cb) { delete sessionStore[key]; if (cb) cb(); }
        },
        onChanged: { addListener() {} }
    },
    scripting: {
        // The worker performs tab injections on behalf of the offscreen
        // document (fetchInTab / fetchUrlInTab relays).
        executeScript(details, cb) {
            executeScriptCalls.push(details);
            if (cb) {
                setTimeout(() => cb([{
                    result: {
                        ok: true, status: 200, statusText: "OK",
                        contentType: "image/jpeg", b64: "AAA=", error: null,
                        text: null
                    }
                }]), 0);
            }
        }
    },
    runtime: {
        onMessage: { addListener(fn) { onMessageHandler = fn; } },
        sendMessage(message, cb) {
            if (message && message.target === "offscreen") {
                relays.push(message);
                // Simulate the offscreen document answering.
                if (cb) {
                    const response = { result: "started" };
                    if (message.action === "isDownloadFinished") response.result = offscreenFinished;
                    else if (message.action === "getProgress") {
                        response.progress = 42;
                        response.doujinshiName = "Test";
                        response.isZipping = true;
                    } else if (message.action === "goBack") {
                        response.result = "success";
                    }
                    setTimeout(() => cb(response), 0);
                }
            } else if (message) {
                broadcasts.push(message);
            }
        },
        lastError: null
    },
    downloads: {
        download(opts, cb) {
            downloadCalls.push(opts);
            if (cb) cb(7);
        },
        // Completion tracking (downloadControl.ts): the worker follows a
        // download to its terminal state through onChanged + search.
        onChanged: { addListener(fn) { downloadChangedListeners.push(fn); } },
        search(query, cb) { cb(downloadItems[query.id] ? [downloadItems[query.id]] : []); },
        cancel(id, cb) { cancelledDownloads.push(id); if (cb) cb(); }
    },
    offscreen: {
        hasDocument(cb) { cb(hasDocumentResult); },
        createDocument(opts, cb) {
            createDocumentCalls++;
            hasDocumentResult = true;
            if (cb) cb();
        },
        closeDocument() { closeDocumentCalls++; }
    }
};

const sandbox = {
    chrome: chromeStub,
    console,
    setTimeout,
    clearTimeout,
    URL,
    fetch() { throw new Error("fetch called during background.js load"); }
};
sandbox.self = sandbox;
sandbox.globalThis = sandbox;

function fail(msg) {
    console.error("FAIL: " + msg);
    process.exit(1);
}

function sendToBackground(message, sender) {
    return new Promise((resolve) => {
        onMessageHandler(message, sender || {}, (response) => resolve(response));
    });
}

(async () => {
    try {
        vm.createContext(sandbox);
        vm.runInContext(code, sandbox, { filename: bundlePath });
    } catch (err) {
        fail("bundle threw while loading: " + err.name + ": " + err.message);
    }
    if (!onMessageHandler) fail("onMessage listener was never registered");

    // 1. isDownloadFinished with no document open: answer true without creating one.
    const idleAnswer = await sendToBackground({ action: "isDownloadFinished" });
    if (!idleAnswer || idleAnswer.result !== true) {
        fail("isDownloadFinished (no document) answered " + JSON.stringify(idleAnswer));
    }
    if (createDocumentCalls !== 0) {
        fail("isDownloadFinished created an offscreen document unnecessarily");
    }
    console.log("PASS: isDownloadFinished answers true without an offscreen document");

    // 2. downloadDoujinshi: create the document and relay the command,
    //    including the options the worker read from chrome.storage.sync
    //    (the offscreen document cannot read storage itself).
    const startAnswer = await sendToBackground({
        action: "downloadDoujinshi",
        json: { id: 123456 },
        path: "Downloads/Test",
        name: "Test",
        tabId: 42,
        site: "nhentai",
        galleryUrl: "https://nhentai.net/g/123456/",
        formatOverride: "cbz"
    });
    if (!startAnswer || startAnswer.result !== "started") {
        fail("downloadDoujinshi answered " + JSON.stringify(startAnswer));
    }
    if (createDocumentCalls !== 1) {
        fail("expected one createDocument call, got " + createDocumentCalls);
    }
    const relay = relays.find((r) => r.action === "downloadDoujinshi");
    if (!relay || relay.target !== "offscreen" || relay.json.id !== 123456 || relay.path !== "Downloads/Test" || relay.tabId !== 42) {
        fail("downloadDoujinshi was not relayed correctly: " + JSON.stringify(relay));
    }
    if (!relay.options || relay.options.useZip !== "cbz" || relay.options.maxConcurrentDownloads === undefined) {
        fail("downloadDoujinshi relay must carry the worker-read options and one-job CBZ override: " + JSON.stringify(relay.options));
    }
    // The worker resolves the CDN image server list and relays it with the job
    // (the offscreen document has no storage/permissions to resolve it itself).
    if (!Array.isArray(relay.options.imageServers) || relay.options.imageServers[0] !== "https://i.nhentai.net"
        || !relay.options.imageServers.includes("https://i4.nhentai.net")) {
        fail("downloadDoujinshi relay must carry the resolved image server list, got: "
            + JSON.stringify(relay.options.imageServers));
    }
    if (!relay.options.archiveIdentity || relay.options.archiveIdentity.site !== "nhentai"
        || relay.options.archiveIdentity.id !== "123456") {
        fail("canonical preview provenance must reach the offscreen job: " + JSON.stringify(relay.options.archiveIdentity));
    }
    const conflictingStart = await sendToBackground({
        action: "downloadDoujinshi", json: { id: 123456, site: "nhentai" }, path: "Test", name: "Test",
        site: "hitomi", galleryUrl: "https://nhentai.net/g/123456/"
    });
    const conflictingRelay = relays[relays.length - 1];
    if (!conflictingStart || conflictingStart.result !== "started" || conflictingRelay.options.archiveIdentity !== null) {
        fail("conflicting single-title site must not be authorized for a server archive");
    }
    console.log("PASS: downloadDoujinshi relays format and independently checked source provenance");

    // 2b. UI mode: with no stored preference the default is the side panel, so
    //     the action popup is cleared (an action popup always wins over
    //     openPanelOnActionClick). The stub has no chrome.sidePanel, which is
    //     the "old Chromium / Firefox" case: the popup must be kept.
    if (actionPopupCalls.length === 0) {
        fail("the UI-mode switch must call chrome.action.setPopup at worker start");
    }
    if (actionPopupCalls[0].popup !== "index.html") {
        fail("without chrome.sidePanel support the popup fallback must stay declared, got "
            + JSON.stringify(actionPopupCalls[0]));
    }
    console.log("PASS: UI-mode switch keeps the popup when chrome.sidePanel is unavailable");

    // 2c. List-mode job options: format, output mode (INCLUDING an explicit
    //     "batch", which must beat the stored default), the list-mode filename
    //     template and the optional master folder all have to reach the
    //     offscreen document. Before 3.4.0 list downloads were always ZIP,
    //     always one merged archive, and named after the page URL.
    relays.length = 0;
    const listAnswer = await sendToBackground({
        action: "downloadAllDoujinshis",
        allDoujinshis: { "111": "One", "222": "Two" },
        galleryMetadata: {},
        finalName: "search",
        tabId: 42,
        formatOverride: "pdf",
        separate: false,
        nameTemplate: "{artist} - {pretty}",
        masterFolder: "NHDW"
    });
    if (!listAnswer || listAnswer.result !== "started") {
        fail("list-mode batch answered " + JSON.stringify(listAnswer));
    }
    const listRelay = relays.find((r) => r.action === "downloadAllDoujinshis");
    if (!listRelay || !listRelay.options) {
        fail("list-mode batch was not relayed: " + JSON.stringify(relays));
    }
    if (listRelay.options.useZip !== "pdf") {
        fail("list-mode format override must reach the pipeline, got " + listRelay.options.useZip);
    }
    if (listRelay.options.downloadSeparately !== false) {
        fail("an explicit separate:false must beat the stored default, got "
            + JSON.stringify(listRelay.options.downloadSeparately));
    }
    if (listRelay.options.downloadName !== "{artist} - {pretty}") {
        fail("the list-mode filename template must reach the pipeline, got "
            + JSON.stringify(listRelay.options.downloadName));
    }
    if (listRelay.options.rawMasterFolder !== "NHDW" || listRelay.options.archiveMasterFolder !== "NHDW") {
        fail("the optional master folder must apply to both raw folders and archives, got "
            + JSON.stringify(listRelay.options));
    }

    relays.length = 0;
    await sendToBackground({
        action: "downloadAllDoujinshis",
        allDoujinshis: { "111": "One" },
        galleryMetadata: {},
        finalName: "search",
        tabId: 42,
        formatOverride: "raw",
        separate: true,
        nameTemplate: "{pretty}",
        masterFolder: ""
    });
    const separateRelay = relays.find((r) => r.action === "downloadAllDoujinshis");
    if (!separateRelay || separateRelay.options.downloadSeparately !== true
        || separateRelay.options.useZip !== "raw"
        || separateRelay.options.rawMasterFolder !== ""
        || separateRelay.options.archiveMasterFolder !== "") {
        fail("separate + raw + no-master-folder must be relayed verbatim: "
            + JSON.stringify(separateRelay && separateRelay.options));
    }
    console.log("PASS: list-mode format, output mode, name template and optional master folder are relayed");

    // 2d. Content-script downloads (the in-page card buttons) carry no tabId:
    //     the sender's own tab is the source tab, so metadata and images keep
    //     going through the user's session.
    relays.length = 0;
    await sendToBackground({
        action: "downloadAllDoujinshis",
        allDoujinshis: { "333": "Three" },
        galleryMetadata: {},
        finalName: "cards",
        formatOverride: "zip",
        separate: true
    }, { tab: { id: 77, url: "https://nhentai.net/g/333/" } });
    const cardRelay = relays.find((r) => r.action === "downloadAllDoujinshis");
    if (!cardRelay || cardRelay.tabId !== 77) {
        fail("an in-page download must fall back to the sender tab id, got "
            + JSON.stringify(cardRelay && cardRelay.tabId));
    }
    console.log("PASS: in-page card downloads resolve the source tab from the message sender");

    // A full-panel extension tab is also a sender.tab, but is NOT a source
    // page. In particular, a closed/navigated pinned page makes the validated
    // UI omit tabId; the worker must not substitute the extension tab itself.
    for (const url of ["moz-extension://testid/index.html?sourceTabId=7", "https://example.com/"]) {
        relays.length = 0;
        await sendToBackground({
            action: "downloadAllDoujinshis", allDoujinshis: { "333": "Three" },
            galleryMetadata: {}, finalName: "bookmarks", separate: true
        }, { url, tab: { id: 99, url } });
        const job = relays.find((r) => r.action === "downloadAllDoujinshis");
        if (!job || job.tabId !== undefined) {
            fail("non-site sender must never become a fallback source tab: " + JSON.stringify(job));
        }
    }
    console.log("PASS: a full-panel/foreign sender is never substituted for a missing source tab");


    // 1b. getCdnStatus: the popup asks which image hosts are active and which
    //     need the optional host grant. With no CDN config fetched (the fetch
    //     stub here throws) the answer is the fallback list with no gaps.
    const cdnStatusAnswer = await sendToBackground({ action: "getCdnStatus" });
    if (!cdnStatusAnswer || cdnStatusAnswer.result !== "success"
        || !Array.isArray(cdnStatusAnswer.imageServers) || cdnStatusAnswer.imageServers.length === 0
        || !Array.isArray(cdnStatusAnswer.missingOrigins)) {
        fail("getCdnStatus answered " + JSON.stringify(cdnStatusAnswer));
    }
    console.log("PASS: getCdnStatus reports the image server list and host-grant gaps for the popup");

    // 3. updateProgress: relay getProgress and broadcast the answer to the popup.
    const progressAnswer = await sendToBackground({ action: "updateProgress" });
    if (!progressAnswer || progressAnswer.result !== "success") {
        fail("updateProgress answered " + JSON.stringify(progressAnswer));
    }
    await new Promise((r) => setTimeout(r, 20));
    const progressBroadcast = broadcasts.find((b) => b.action === "updateProgress" && b.progress === 42);
    if (!progressBroadcast || progressBroadcast.isZipping !== true) {
        fail("updateProgress was not forwarded to the popup: " + JSON.stringify(broadcasts));
    }
    console.log("PASS: updateProgress is relayed to the offscreen document and forwarded to the popup");

    // 4. goBack relay.
    const goBackAnswer = await sendToBackground({ action: "goBack" });
    if (!goBackAnswer || goBackAnswer.result !== "success") {
        fail("goBack answered " + JSON.stringify(goBackAnswer));
    }
    if (!relays.some((r) => r.action === "goBack")) {
        fail("goBack was not relayed to the offscreen document");
    }
    console.log("PASS: goBack is relayed");

    // 5. offscreenIdle message closes the document.
    onMessageHandler({ from: "offscreen", action: "offscreenIdle" }, {}, () => {});
    await new Promise((r) => setTimeout(r, 10));
    if (closeDocumentCalls !== 1) {
        fail("offscreenIdle did not close the offscreen document (closeDocument calls: " + closeDocumentCalls + ")");
    }
    console.log("PASS: offscreenIdle closes the offscreen document");

    // 5b. A finished job must not be reported as interrupted. Even with a
    //     stale active-job marker still set (the 60s idle window before the
    //     offscreen document closes), a LIVE document that reports the job
    //     finished means the download completed normally: the worker must
    //     clear the marker and answer interrupted:false (the stale-marker
    //     false positive previously made the popup claim "Download
    //     interrupted" right after a success).
    hasDocumentResult = true;
    offscreenFinished = true;
    sessionStore.downloadJob = { active: true, startedAt: Date.now() };
    const finishedAnswer = await sendToBackground({ action: "isDownloadFinished" });
    if (!finishedAnswer || finishedAnswer.result !== true || finishedAnswer.interrupted !== false) {
        fail("a finished job with a live document must answer interrupted:false, got " + JSON.stringify(finishedAnswer));
    }
    if (sessionStore.downloadJob !== undefined) {
        fail("isDownloadFinished must clear a stale marker when the document reports the job finished");
    }
    console.log("PASS: finished job with a live document clears the marker and answers interrupted:false");

    // 5c. jobFinished from the offscreen document clears the marker promptly.
    sessionStore.downloadJob = { active: true, startedAt: Date.now() };
    onMessageHandler({ from: "offscreen", action: "jobFinished" }, {}, () => {});
    if (sessionStore.downloadJob !== undefined) {
        fail("jobFinished must clear the active-job marker, got " + JSON.stringify(sessionStore.downloadJob));
    }
    console.log("PASS: jobFinished clears the active-job marker");

    // 5d. A genuinely interrupted job (no document, marker still set) must
    //     still be reported as interrupted.
    hasDocumentResult = false;
    sessionStore.downloadJob = { active: true, startedAt: Date.now() };
    const interruptedAnswer = await sendToBackground({ action: "isDownloadFinished" });
    if (!interruptedAnswer || interruptedAnswer.result !== true || interruptedAnswer.interrupted !== true) {
        fail("a missing document with a stale marker must answer interrupted:true, got " + JSON.stringify(interruptedAnswer));
    }
    console.log("PASS: missing document with a stale marker still answers interrupted:true");

    // 6. Progress broadcasts from the offscreen document must not loop back
    //    into the relay (they are consumed, not re-sent) and must not keep
    //    the message channel open (returning true made Chrome log
    //    "A listener indicated an asynchronous response by returning true,
    //    but the message channel closed before a response was received").
    const relaysBefore = relays.length;
    const broadcastKeptOpen = onMessageHandler({ from: "offscreen", action: "updateProgress", progress: 7 }, {}, () => {});
    await new Promise((r) => setTimeout(r, 20));
    if (relays.length !== relaysBefore) {
        fail("an offscreen progress broadcast was wrongly relayed back, creating a loop");
    }
    if (broadcastKeptOpen === true) {
        fail("a fire-and-forget offscreen broadcast must not keep the message channel open");
    }
    console.log("PASS: offscreen progress broadcasts do not loop back and do not keep the channel open");

    // 7. Unknown popup actions (e.g. getGalleries, handled by the popup
    //    itself) must not keep the channel open either.
    const getGalleriesKeptOpen = onMessageHandler({ action: "getGalleries", galleries: [] }, {}, () => {});
    if (getGalleriesKeptOpen === true) {
        fail("getGalleries must not be treated as an async-replied worker action");
    }
    console.log("PASS: unhandled actions return false (no 'message channel closed' noise)");

    // 8. saveDownload: the offscreen document cannot call chrome.downloads,
    //    so the worker performs the download on its behalf and answers.
    const saveAnswer = await new Promise((resolve) => {
        onMessageHandler({ from: "offscreen", action: "saveDownload", url: "blob:chrome-extension://x/abc", filename: "Downloads/Test/001.jpg" }, {}, resolve);
    });
    if (!saveAnswer || saveAnswer.result !== 7) {
        fail("saveDownload answered " + JSON.stringify(saveAnswer));
    }
    if (downloadCalls.length !== 1 || downloadCalls[0].url !== "blob:chrome-extension://x/abc" || downloadCalls[0].filename !== "Downloads/Test/001.jpg") {
        fail("saveDownload was not handed to chrome.downloads.download: " + JSON.stringify(downloadCalls));
    }
    console.log("PASS: saveDownload relays the object URL to chrome.downloads.download");

    const savedOnChanged = chromeStub.downloads.onChanged;
    delete chromeStub.downloads.onChanged;
    const strictWithoutTracker = await new Promise((resolve) => {
        onMessageHandler({ from: "offscreen", action: "saveDownload", url: "blob:chrome-extension://x/strict", filename: "Strict.zip", requireCompletion: true }, {}, resolve);
    });
    chromeStub.downloads.onChanged = savedOnChanged;
    if (!strictWithoutTracker || strictWithoutTracker.result !== false || downloadCalls.length !== 1) {
        fail("strict archive save must not start if completion tracking is unavailable");
    }
    console.log("PASS: strict archive relay refuses an untrackable browser handoff");

    // 8b. Relay validation: the worker performs the download, so it - not
    //     the caller - decides which URL schemes and filenames are safe.
    const downloadsBeforeRelayValidation = downloadCalls.length;
    for (const badSave of [
        { from: "offscreen", action: "saveDownload", url: "javascript:alert(1)", filename: "x.zip" },
        { from: "offscreen", action: "saveDownload", url: "https://cdn.example/ok.zip", filename: "../evil.zip" },
        { from: "offscreen", action: "saveDownload", url: "https://cdn.example/ok.zip", filename: "a\\evil.zip" },
        { from: "offscreen", action: "saveDownload", url: "blob:chrome-extension://x/abc", filename: "/absolute/evil.zip" }
    ]) {
        const badSaveAnswer = await new Promise((resolve) => {
            onMessageHandler(badSave, {}, resolve);
        });
        if (!badSaveAnswer || badSaveAnswer.result !== false) {
            fail("saveDownload relay must refuse " + badSave.url + " / " + badSave.filename + ", got " + JSON.stringify(badSaveAnswer));
        }
    }
    if (downloadCalls.length !== downloadsBeforeRelayValidation) {
        fail("refused saveDownload relays must not reach chrome.downloads.download: " + JSON.stringify(downloadCalls));
    }
    console.log("PASS: saveDownload relay refuses unsafe URLs and filenames");

    // 9. fetchInTab: the worker injects the image fetch into the tab
    //    (chrome.scripting is not available in the offscreen document).
    //    executeScriptCalls[0] is the CDN config fetch the worker made when
    //    the job started (MAIN world, /api/v2/cdn through the source tab), so
    //    assert on the LAST injection, which is the one under test.
    const tabImageAnswer = await new Promise((resolve) => {
        onMessageHandler({ from: "offscreen", action: "fetchInTab", tabId: 42, url: "https://i.nhentai.net/galleries/987654/1.jpg", world: "ISOLATED" }, {}, resolve);
    });
    if (!tabImageAnswer || tabImageAnswer.ok !== true || !tabImageAnswer.b64) {
        fail("fetchInTab answered " + JSON.stringify(tabImageAnswer));
    }
    const imageInjection = executeScriptCalls[executeScriptCalls.length - 1];
    if (!imageInjection || imageInjection.world !== "ISOLATED" || !imageInjection.target || imageInjection.target.tabId !== 42
        || !String(imageInjection.args[0]).includes("/galleries/987654/1.jpg")) {
        fail("fetchInTab was not injected through chrome.scripting.executeScript: " + JSON.stringify(executeScriptCalls));
    }
    console.log("PASS: fetchInTab injects the image fetch into the tab via the worker");

    // 10. fetchUrlInTab: page text (gallery API / listings) through the tab.
    const tabUrlAnswer = await new Promise((resolve) => {
        onMessageHandler({ from: "offscreen", action: "fetchUrlInTab", tabId: 42, url: "https://nhentai.net/api/v2/galleries/123456" }, {}, resolve);
    });
    if (!tabUrlAnswer || tabUrlAnswer.ok !== true) {
        fail("fetchUrlInTab answered " + JSON.stringify(tabUrlAnswer));
    }
    if (executeScriptCalls.length < 2 || executeScriptCalls[executeScriptCalls.length - 1].world !== "MAIN") {
        fail("fetchUrlInTab must inject in the MAIN world: " + JSON.stringify(executeScriptCalls));
    }
    console.log("PASS: fetchUrlInTab relays page-text fetches to the tab");

    // 10b. fetchUrlInTab validation: only nhentai.net page text may ride the
    //      credentialed MAIN-world relay - foreign hosts (including lookalike
    //      subdomains) are refused without any injection.
    const injectionsBeforeTabValidation = executeScriptCalls.length;
    for (const badUrl of ["https://evil.example/secret", "https://nhentai.net.evil.example/secret", "http://nhentai.net/api"]) {
        const badTabAnswer = await new Promise((resolve) => {
            onMessageHandler({ from: "offscreen", action: "fetchUrlInTab", tabId: 42, url: badUrl }, {}, resolve);
        });
        if (badTabAnswer !== null) {
            fail("fetchUrlInTab relay must refuse " + badUrl + ", got " + JSON.stringify(badTabAnswer));
        }
    }
    if (executeScriptCalls.length !== injectionsBeforeTabValidation) {
        fail("refused fetchUrlInTab relays must not inject into the tab: " + JSON.stringify(executeScriptCalls));
    }
    console.log("PASS: fetchUrlInTab relay refuses non-nhentai URLs without injecting");

    // 11. awaitDownload: the offscreen document follows a raw page to its
    //     terminal state through the worker. complete -> ok, interrupted ->
    //     the reason, still running after the slice -> "pending" (the
    //     document asks again), cancelDownload -> chrome.downloads.cancel.
    downloadItems[7] = { id: 7, state: "in_progress" };
    const awaitComplete = new Promise((resolve) => {
        onMessageHandler({ from: "offscreen", action: "awaitDownload", downloadId: 7 }, {}, resolve);
    });
    await new Promise((r) => setTimeout(r, 5));
    fireDownloadChanged({ id: 7, state: { current: "complete" } });
    const completeAnswer = await awaitComplete;
    if (!completeAnswer || completeAnswer.result !== true || completeAnswer.ok !== true || completeAnswer.state !== "complete") {
        fail("awaitDownload must answer ok on state complete, got " + JSON.stringify(completeAnswer));
    }
    downloadItems[8] = { id: 8, state: "in_progress" };
    const awaitInterrupted = new Promise((resolve) => {
        onMessageHandler({ from: "offscreen", action: "awaitDownload", downloadId: 8 }, {}, resolve);
    });
    await new Promise((r) => setTimeout(r, 5));
    fireDownloadChanged({ id: 8, state: { current: "interrupted" }, error: { current: "NETWORK_FAILED" } });
    const interruptedDl = await awaitInterrupted;
    if (!interruptedDl || interruptedDl.ok !== false || interruptedDl.state !== "interrupted" || !/NETWORK_FAILED/.test(interruptedDl.error)) {
        fail("awaitDownload must report an interruption with its reason, got " + JSON.stringify(interruptedDl));
    }
    // A terminal event that fires BEFORE the document asks must not be lost.
    downloadItems[9] = { id: 9, state: "complete" };
    fireDownloadChanged({ id: 9, state: { current: "complete" } });
    const earlyAnswer = await new Promise((resolve) => {
        onMessageHandler({ from: "offscreen", action: "awaitDownload", downloadId: 9 }, {}, resolve);
    });
    if (!earlyAnswer || earlyAnswer.ok !== true) {
        fail("awaitDownload must see a completion that happened before the ask, got " + JSON.stringify(earlyAnswer));
    }
    const cancelAnswer = await new Promise((resolve) => {
        onMessageHandler({ from: "offscreen", action: "cancelDownload", downloadId: 8 }, {}, resolve);
    });
    if (!cancelAnswer || cancelAnswer.result !== true || cancelledDownloads.indexOf(8) === -1) {
        fail("cancelDownload must cancel the browser download, got " + JSON.stringify(cancelAnswer) + " cancelled=" + JSON.stringify(cancelledDownloads));
    }
    console.log("PASS: awaitDownload follows a browser download to complete/interrupted and cancelDownload cancels it");

    // 12. Failed galleries are remembered for the session (named + retryable)
    //     from the offscreen broadcasts, dropped when the gallery later
    //     succeeds, listed for the popup and forgettable on request.
    const summaryKeptOpen = onMessageHandler({
        from: "offscreen", action: "batchSummary", succeeded: 1, failed: 2, skipped: 0, total: 3,
        failedKinds: { image: 1, metadata: 1 },
        failedGalleries: [
            { id: "111", name: "Broken One", error: "Failed to download original image (Download interrupted (NETWORK_FAILED))." },
            { id: "222", name: "Broken Two", error: "Can't download 222 (Code 404: Not Found)." }
        ],
        retryJob: { formatOverride: "raw", masterFolder: "NHDW", nameTemplate: "{pretty}" }
    }, {}, () => {});
    if (summaryKeptOpen === true) {
        fail("batchSummary broadcasts must not keep the message channel open");
    }
    onMessageHandler({
        from: "offscreen", action: "downloadError", error: "Failed to download original image (x).",
        galleryId: "333", galleryName: "Broken Three", site: "hitomi", retryJob: { formatOverride: "zip", site: "hitomi" }
    }, {}, () => {});
    await new Promise((r) => setTimeout(r, 20));
    const failedList = await sendToBackground({ action: "getFailedGalleries" });
    const listedIds = failedList && Array.isArray(failedList.failed) ? failedList.failed.map((f) => f.id).sort() : null;
    if (!listedIds || JSON.stringify(listedIds) !== JSON.stringify(["111", "222", "333"])) {
        fail("getFailedGalleries must list every remembered failure by id, got " + JSON.stringify(failedList));
    }
    const failedOne = failedList.failed.find((f) => f.id === "111");
    if (failedOne.name !== "Broken One" || !/NETWORK_FAILED/.test(failedOne.error) || !failedOne.retryJob || failedOne.retryJob.formatOverride !== "raw") {
        fail("remembered failures must keep name, reason and retry settings, got " + JSON.stringify(failedOne));
    }
    const failedOtherSite = failedList.failed.find((f) => f.id === "333");
    if (!failedOtherSite || failedOtherSite.site !== "hitomi" || failedOtherSite.retryJob.site !== "hitomi") {
        fail("single-title failure must retain its site for retry: " + JSON.stringify(failedOtherSite));
    }
    if (!sessionStore.nhdwFailedGalleries || sessionStore.nhdwFailedGalleries.length !== 3) {
        fail("failures must live in chrome.storage.session (survive worker restarts), got " + JSON.stringify(sessionStore.nhdwFailedGalleries));
    }
    // A later success drops the gallery from the failed list.
    onMessageHandler({ from: "offscreen", action: "jobFinished", records: [{ id: "111", filename: "NHDW/Broken One/001.jpg" }] }, {}, () => {});
    await new Promise((r) => setTimeout(r, 20));
    const failedAfterSuccess = await sendToBackground({ action: "getFailedGalleries" });
    if (failedAfterSuccess.failed.map((f) => f.id).sort().join(",") !== "222,333") {
        fail("a gallery that later succeeded must leave the failed list, got " + JSON.stringify(failedAfterSuccess.failed));
    }
    const forgetAnswer = await sendToBackground({ action: "forgetFailedGalleries", ids: ["222"] });
    if (!forgetAnswer || forgetAnswer.result !== "success") {
        fail("forgetFailedGalleries answered " + JSON.stringify(forgetAnswer));
    }
    const failedAfterForget = await sendToBackground({ action: "getFailedGalleries" });
    if (failedAfterForget.failed.length !== 1 || failedAfterForget.failed[0].id !== "333") {
        fail("forgetFailedGalleries(ids) must drop only those ids, got " + JSON.stringify(failedAfterForget.failed));
    }
    await sendToBackground({ action: "forgetFailedGalleries" });
    const failedAfterClear = await sendToBackground({ action: "getFailedGalleries" });
    if (failedAfterClear.failed.length !== 0) {
        fail("forgetFailedGalleries without ids must clear the list, got " + JSON.stringify(failedAfterClear.failed));
    }
    console.log("PASS: failed galleries are remembered by name for the session, dropped on success, listed and forgettable");

    console.log("PASS: service worker relay behaves correctly.");
    process.exit(0);
})();
