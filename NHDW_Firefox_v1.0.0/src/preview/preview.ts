import Popup, { refreshFailedNotice } from "./popup"
import ApiParsing from "../parsing/ApiParsing";
import HtmlParsing from "../parsing/HtmlParsing";
import { message } from "./message";
import { renderSettings } from "./popupSettings";
import { renderBookmarks, watchBookmarkChanges } from "./bookmarkPanel";
import { readListSettings } from "../utils/listSettings";
import { getSourceForUrl } from "../sources/index";
import { MOBILE_LAYOUT_MEDIA } from "../utils/embeddedUi";
import { getPreviewTab } from "./activeTabGallery";

let popup = Popup.getInstance();

// Panel tabs: "Download" (the preview/batch/progress UI rendered into #action),
// "Queue" (the persistent bookmark list) and "Settings" (API key + file-name
// template, editable on the fly without opening the separate options page).
// Switching only toggles visibility, so an in-progress download keeps updating
// #action in the background and a half-typed paste survives a tab switch.
type PanelTab = "download" | "queue" | "settings";

function initPopupTabs() {
    const tabDownload = document.getElementById("tabDownload");
    const tabQueue = document.getElementById("tabQueue");
    const tabSettings = document.getElementById("tabSettings");
    const actionPane = document.getElementById("action");
    const queuePane = document.getElementById("queuePane");
    const settingsPane = document.getElementById("settingsPane");
    if (!tabDownload || !tabQueue || !tabSettings || !actionPane || !queuePane || !settingsPane) {
        return;
    }
    const show = (which: PanelTab) => {
        actionPane.hidden = which !== "download";
        queuePane.hidden = which !== "queue";
        settingsPane.hidden = which !== "settings";
        tabDownload.classList.toggle("active", which === "download");
        tabQueue.classList.toggle("active", which === "queue");
        tabSettings.classList.toggle("active", which === "settings");
        if (which === "settings") {
            // Re-render on every open so the saved key state and template are
            // always reflected accurately.
            renderSettings(settingsPane);
        }
        if (which === "queue") {
            // The bookmark list is storage-backed, so it is re-read on every
            // open: another tab, a card click or a settled download may have
            // changed it while this pane was hidden. The chrome is built once,
            // so what the user typed is kept.
            renderBookmarks(queuePane);
        }
    };
    tabDownload.addEventListener("click", () => show("download"));
    const chaptersButton = document.getElementById("buttonChapters");
    if (chaptersButton) chaptersButton.addEventListener("click", () => {
        // Firefox delta: the Full panel (index.html?sourceTabId=N in its own
        // tab) is itself the active tab, so bind through getPreviewTab, which
        // resolves the validated source tab there and the active tab in the
        // ordinary popup. An extension page is never a chapter source.
        void getPreviewTab().then((tab) => {
            if (!tab || typeof tab.id !== "number") return;
            if (typeof tab.url === "string" && /^(?:moz|chrome)-extension:/i.test(tab.url)) return;
            chrome.tabs.create({ url: chrome.runtime.getURL("chapters.html") + "?tab=" + tab.id });
        });
    });
    tabQueue.addEventListener("click", () => show("queue"));
    tabSettings.addEventListener("click", () => show("settings"));
    // Live row updates (a card bookmarked on the page, a download settling)
    // arrive whether or not this pane is the visible one.
    watchBookmarkChanges();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initPopupTabs);
} else {
    initPopupTabs();
}

// ---- mobile bottom action bar (coarse-pointer devices ONLY) ---------------
// Desktop/mobile separation rule (FIREFOX_PARITY_PLAN.md R1): the desktop
// popup DOM must stay byte-identical to the classic layout, so no markup
// restructuring happens for fine-pointer environments. On phone-width touch
// devices (Firefox for Android opens this document in a full tab) the primary
// buttons of the CURRENT popup state are relocated at runtime into a fixed
// bottom footer — the same idiom as the in-page .nhdw-action-bar — and a
// MutationObserver reapplies the relocation after every innerHTML swap of a
// popup state. Firefox-only delta over the Chrome tree.
const MOBILE_BAR_MEDIA = MOBILE_LAYOUT_MEDIA;
const MOBILE_BAR_BUTTON_IDS: string[] = [
    "button", "buttonAll", "buttonBack", "buttonPause", "buttonResume",
    "buttonClearQueue", "buttonDismiss", "apiKeySubmit", "apiKeySkip",
    "buttonGrantCdn", "buttonGrantHosts"
];

function mobileLayoutMatches(): boolean {
    try {
        return typeof window.matchMedia === "function"
            && window.matchMedia(MOBILE_BAR_MEDIA).matches;
    } catch (_) {
        return false;
    }
}

let barObserver: MutationObserver | null = null;

function relocateMobileActions() {
    if (!mobileLayoutMatches()) {
        return; // desktop / fine pointer: DOM stays exactly as rendered
    }
    let bar = document.getElementById("nhdwMobileBar") as HTMLElement | null;
    const outside: HTMLElement[] = [];
    for (const id of MOBILE_BAR_BUTTON_IDS) {
        const el = document.getElementById(id) as HTMLElement | null;
        if (el && (!bar || (el !== bar && !bar.contains(el)))) {
            outside.push(el);
        }
    }
    if (!bar) {
        if (outside.length === 0) {
            return; // nothing to dock; do not create an empty footer
        }
        bar = document.createElement("div");
        bar.id = "nhdwMobileBar";
        document.body.appendChild(bar);
    }
    // Suspend the observer around our own mutations so re-docking cannot
    // retrigger it in a loop.
    if (barObserver) {
        barObserver.disconnect();
    }
    bar.textContent = "";
    for (const el of outside) {
        bar.appendChild(el);
    }
    bar.style.display = bar.children.length > 0 ? "" : "none";
    if (barObserver) {
        barObserver.observe(document.body, { childList: true, subtree: true });
    }
}

let mobileBarScheduled = false;
function scheduleMobileBarRelocation() {
    if (mobileBarScheduled) {
        return;
    }
    mobileBarScheduled = true;
    setTimeout(() => {
        mobileBarScheduled = false;
        relocateMobileActions();
    }, 0);
}

function installMobileActionBar() {
    if (typeof MutationObserver === "undefined") {
        return;
    }
    barObserver = new MutationObserver(scheduleMobileBarRelocation);
    barObserver.observe(document.body, { childList: true, subtree: true });
    try {
        window.matchMedia(MOBILE_BAR_MEDIA).addEventListener("change", () => {
            // Rebuild the whole document for the new layout class instead of
            // trying to un-dock buttons into positions a re-render owns.
            window.location.reload();
        });
    } catch (_) { /* ancient matchMedia without addEventListener: ignore */ }
    scheduleMobileBarRelocation();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", installMobileActionBar);
} else {
    installMobileActionBar();
}

// index.html is rendered BOTH as the toolbar popup and as the chrome.sidePanel
// view (one document, no duplicated markup). A popup needs the fixed 500px
// width from style.css; a side panel is resized by the user, so the fixed
// width is dropped there. The active UI mode is the source of truth: when it
// is "sidepanel" the toolbar click opens the panel, so this document is one.
function applyUiModeClass() {
    try {
        // Firefox delta: chrome.sidePanel does not exist outside Chromium, so
        // the stored "sidepanel" mode must render as the classic fixed-width
        // popup here — otherwise the fluid nhdwPanel width would restyle the
        // desktop Firefox popup. Only apply the panel class where the panel
        // API can actually open one.
        const hasSidePanel: boolean = typeof (chrome as any).sidePanel !== "undefined"
            && typeof (chrome as any).sidePanel.setPanelBehavior === "function";
        chrome.storage.sync.get({ uiMode: "sidepanel" }, (elems: any) => {
            const root = document.documentElement;
            if (!root) {
                return;
            }
            if (hasSidePanel && elems && elems.uiMode === "sidepanel") {
                root.classList.add("nhdwPanel");
            } else {
                root.classList.remove("nhdwPanel");
            }
        });
    } catch (_) { /* cosmetic only */ }
}
applyUiModeClass();

// Ask the service worker (which owns the CDN config and chrome.permissions)
// whether nhentai reported image hosts the extension has no host permission
// for. If so, offer the optional https://*.nhentai.net grant from here —
// permissions.request requires a user gesture, which only this click gives.
// Downloads are never blocked by this: the worker only uses permitted hosts.
// Firefox MV3 does NOT grant host_permissions at install time — they behave
// like optional permissions until the user approves them (on Firefox for
// Android the grant prompt appears only when requested). Without the base
// nhentai.net grant nothing works, so show a one-tap grant notice on first
// runs. No-op on already-granted installs (contains() is true).
// Firefox-only delta over the Chrome tree; additive notice.
const BASE_HOST_ORIGINS: string[] = [
    "https://nhentai.net/*",
    "https://i.nhentai.net/*",
    "https://i1.nhentai.net/*",
    "https://i2.nhentai.net/*",
    "https://i3.nhentai.net/*",
    "https://i4.nhentai.net/*"
];

// Tailspace (built-in site, 2026-11-25): its page data and image hosts are
// requested together with the base hosts, but only while the open tab is on
// Tailspace, so nhentai-only users never see a wider prompt.
const TAILSPACE_HOST_ORIGINS: string[] = [
    "https://tailspace.com/*",
    "https://pics.tailspace.com/*"
];

function hostOriginsForTab(url: string): string[] {
    return /^https:\/\/(?:www\.)?tailspace\.com(?:[/?#]|$)/i.test(url)
        ? BASE_HOST_ORIGINS.concat(TAILSPACE_HOST_ORIGINS)
        : BASE_HOST_ORIGINS;
}

function refreshHostNotice() {
    try {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs: any[]) => {
            const url = tabs && tabs[0] && typeof tabs[0].url === "string" ? tabs[0].url : "";
            refreshHostNoticeFor(hostOriginsForTab(url));
        });
    } catch (_) {
        refreshHostNoticeFor(BASE_HOST_ORIGINS);
    }
}

function refreshHostNoticeFor(origins: string[]) {
    try {
        const permissions: any = (chrome as any).permissions;
        if (!permissions || typeof permissions.contains !== "function") {
            return;
        }
        permissions.contains({ origins: origins }, (hasHosts: boolean) => {
            if (chrome.runtime.lastError || hasHosts === true) {
                return;
            }
            const notice = document.getElementById("hostNotice");
            if (!notice) {
                return;
            }
            notice.innerHTML = message.hostGrantNotice(origins);
            notice.hidden = false;
            const grantButton = document.getElementById("buttonGrantHosts");
            if (!grantButton) {
                return;
            }
            grantButton.addEventListener("click", function() {
                const granted = (ok: boolean) => {
                    if (ok) {
                        // Re-run the whole popup flow with hosts now granted
                        // (metadata fetches go through the tab + host perms).
                        window.location.reload();
                    }
                };
                try {
                    const result: any = permissions.request({ origins: origins }, (ok: boolean) => {
                        granted(!!ok && !chrome.runtime.lastError);
                    });
                    if (result && typeof result.then === "function") {
                        result.then(granted).catch(() => { /* user dismissed the prompt */ });
                    }
                } catch (_) { /* permissions API unavailable: notice stays visible */ }
            });
        });
    } catch (_) { /* best effort only */ }
}

function refreshCdnNotice() {
    try {
        chrome.runtime.sendMessage({ action: "getCdnStatus" }, (status: any) => {
            const notice = document.getElementById("cdnNotice");
            if (!notice || !status || status.result !== "success"
                || !Array.isArray(status.missingOrigins) || status.missingOrigins.length === 0) {
                return;
            }
            const missingOrigins: string[] = status.missingOrigins;
            notice.innerHTML = message.cdnNotice(missingOrigins);
            notice.hidden = false;
            const grantButton = document.getElementById("buttonGrantCdn");
            if (!grantButton) {
                return;
            }
            grantButton.addEventListener("click", function() {
                const granted = (ok: boolean) => {
                    if (ok) {
                        notice.hidden = true;
                    }
                };
                try {
                    const result: any = (chrome as any).permissions.request({ origins: missingOrigins }, (ok: boolean) => {
                        granted(!!ok && !chrome.runtime.lastError);
                    });
                    if (result && typeof result.then === "function") {
                        result.then(granted).catch(() => { /* user dismissed the prompt */ });
                    }
                } catch (_) { /* permissions API unavailable: notice stays visible */ }
            });
        });
    } catch (_) { /* worker unreachable: no notice */ }
}

function siteForSelection(url: string): string {
    try {
        const source = getSourceForUrl(url);
        return source ? source.site : "";
    } catch (_) {
        return "";
    }
}

// Last URL the view was rendered for (side-panel mode re-renders on change).
let lastBootstrappedUrl: string | null = null;

// The root id is the theme switch (style.css / panelRenderers.css key their
// dark rules on #htmlDark). It is set from the stored preference on every
// bootstrap - the drawer bootstraps again on each tab change, and the old
// one-way rename (`getElementById('htmlLight')!.id = 'htmlDark'`) threw on
// the second pass once the root was already dark, taking the re-render with
// it (Chrome 3.12.0 fix, ported) - and it follows a live options change.
function applyDarkMode(on: boolean): void {
    document.documentElement.id = on ? "htmlDark" : "htmlLight";
}
try {
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "sync" && changes && changes.darkMode) {
            applyDarkMode(!!changes.darkMode.newValue);
        }
    });
} catch (_) { /* no storage events here: the next bootstrap re-reads it */ }

function bootstrapForActiveTab() {
    getPreviewTab().then((tab) => {
    chrome.storage.sync.get({
        darkMode: false,
        htmlParsing: false
    }, function(elems) {
        if (popup.parsing === null) {
            popup.parsing = elems.htmlParsing ? new HtmlParsing() : new ApiParsing();
        }
        applyDarkMode(!!elems.darkMode);

        // Empty/closed source still renders progress, failures and settings;
        // the ordinary unsupported-page notice replaces a stuck "Loading...".
        let currUrl = tab && tab.url ? tab.url : "";
        popup.url = currUrl;
        lastBootstrappedUrl = currUrl;
        // Independent of the download state: surface the optional host grant
        // when nhentai's CDN config reports hosts we have no permission for.
        refreshCdnNotice();
        refreshHostNotice();
        // Galleries that failed earlier in this session (named, retryable).
        refreshFailedNotice();
        chrome.storage.local.get({
            lastUrl: "",
            allIds: [],
            allIdsSite: ""
        }, function(elemsLocal: any) {
            const currentSite = siteForSelection(currUrl);
            const storedSite = String(elemsLocal && elemsLocal.allIdsSite ? elemsLocal.allIdsSite : "nhentai");
            if (storedSite !== currentSite) {
                // Reset ONLY the transient selection when the site namespace
                // changes. Same-site URL changes keep allIds so a listing
                // selection survives opening a title or moving through pages.
                chrome.storage.local.set({
                    allIds: [],
                    allIdsSite: currentSite,
                    lastUrl: currUrl
                });
            } else {
                chrome.storage.local.set({
                    allIdsSite: currentSite,
                    lastUrl: currUrl
                });
            }
            // Use message passing instead of direct background page access for Firefox private mode compatibility
            chrome.runtime.sendMessage({ action: "isDownloadFinished" }, function(response) {
                // Guard against a missing response (service worker still waking up
                // or failed to load): treat it as "no download in progress" instead
                // of throwing a TypeError before the popup renders.
                if (!response || !response.result) {
                    chrome.runtime.sendMessage({ action: "updateProgress" });
                    return;
                }
                if (response.interrupted) {
                    // A previous download died with the service worker /
                    // offscreen document. Tell the user instead of silently
                    // forgetting it, and let them dismiss the notice.
                    document.getElementById('action')!.innerHTML = message.downloadInterrupted();
                    setTimeout(() => {
                        const buttonDismiss = document.getElementById('buttonDismiss');
                        if (buttonDismiss) {
                            buttonDismiss.addEventListener('click', function() {
                                chrome.runtime.sendMessage({ action: "clearJobMarker" }, function() {
                                    popup.updatePreviewAsync(popup.url);
                                });
                            });
                        }
                    }, 0);
                    return;
                }
                // Two-mode gate: ask once for an API key (Submit key /
                // Continue without API key) before the preview renders. After
                // a decision this is a pass-through.
                popup.ensureApiGateThen(() => popup.updatePreviewAsync(currUrl));
            });
            return; // Early return as we're handling the async response above
        });
    });
    });
}

bootstrapForActiveTab();

// Side-panel mode: the same document stays open while the user switches tabs
// and navigates, so the view must follow the active tab instead of rendering
// once at open time. In popup mode these events effectively never fire (the
// popup is destroyed as soon as focus leaves it), so registering them is free.
function rebootstrapIfUrlChanged() {
    getPreviewTab().then((tab) => {
        const url = tab && tab.url ? tab.url : "";
        if (url === lastBootstrappedUrl) {
            return;
        }
        lastBootstrappedUrl = url;
        bootstrapForActiveTab();
    });
}
try {
    chrome.tabs.onActivated.addListener(() => rebootstrapIfUrlChanged());
    chrome.tabs.onUpdated.addListener((_tabId, changeInfo, _tab) => {
        if (changeInfo.status === "complete" || changeInfo.url !== undefined) {
            // In a full-panel tab the pinned source is intentionally inactive.
            // The helper filters unrelated tabs by the resolved source URL.
            rebootstrapIfUrlChanged();
        }
    });
} catch (_) { /* chrome.tabs events unavailable: single-shot popup behaviour */ }

// Display popup for many doujinshis
chrome.runtime.onMessage.addListener(function(request, _) {
    if (request.action == "getGalleries") {
        readListSettings().then((listSettings) => {
            popup.updatePreviewAll(
                request.galleries || [],
                request.currentPage || 0,
                request.maxPage || 0,
                listSettings
            );
        });
    }
});