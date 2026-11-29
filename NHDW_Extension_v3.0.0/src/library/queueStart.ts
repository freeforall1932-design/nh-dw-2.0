// Shared queue-start plumbing (INDEXER_PLAN.md §4, phase 5): ONE entry point
// for every download the bookmark queue can start, used by both surfaces —
// the slim panel (paste "Download now", compact-row retry) and the library
// tab's Queue manager (Download selected, per-row Download). Extracted
// verbatim from the panel's startDownload so the two can never diverge about
// format, folder, naming or the one-job-per-site rule.
//
// IMPORTANT CONTEXT RULE: pure at module scope. chrome.* is only reachable
// through the injected deps (send / resolveTabId / readListSettings), so the
// node test build can drive this module with fakes.

import { DEFAULT_SITE, normalizeSite, splitGalleryKey, toGalleryKey } from "../utils/siteKeys";
import { ListModeSettings, resolveMasterFolder } from "../utils/listSettings";

export interface QueueStartDeps {
    /** The worker is the single writer; every mutation is a message. */
    send(message: any): Promise<any>;
    /** Surface-level status line (panel notice / library status line). */
    notice(text: string, isError?: boolean): void;
    /** The pipeline injects into the active nhentai tab when there is one. */
    resolveTabId(): Promise<number | undefined>;
    /** List-mode settings (format, master folder, name template). */
    readListSettings(): Promise<ListModeSettings>;
}

/** Group pasted/selected ids into per-site job payloads (item 48). */
export function groupIdsBySite(keys: string[]): Array<{ site: string; titles: Record<string, string> }> {
    const groups: Array<{ site: string; titles: Record<string, string> }> = [];
    for (const key of keys) {
        const parts = splitGalleryKey(key);
        const site = normalizeSite(parts.site);
        let group = groups.find((g) => g.site === site);
        if (!group) {
            group = { site: site, titles: {} };
            groups.push(group);
        }
        group.titles[parts.id] = parts.id;
    }
    return groups;
}

export async function startQueueDownload(
    deps: QueueStartDeps,
    groups: Array<{ site: string; titles: Record<string, string> }>,
    fromQueue: boolean,
    skippedCount: number = 0
): Promise<void> {
    // The final notice keeps the "already downloaded" suffix: it is the last
    // thing the user sees, and losing it made a partial download look complete.
    const skipSuffix = skippedCount > 0 ? " (" + skippedCount + " already downloaded skipped)" : "";
    const jobs = groups
        .map((group) => ({ site: normalizeSite(group.site), titles: group.titles || {} }))
        .filter((group) => Object.keys(group.titles).length > 0);
    const total = jobs.reduce((sum, group) => sum + Object.keys(group.titles).length, 0);
    if (total === 0) {
        deps.notice("Nothing to download.", true);
        return;
    }
    let settings: ListModeSettings;
    try {
        settings = await deps.readListSettings();
    } catch (_) {
        deps.notice("Could not read the list-mode settings.", true);
        return;
    }
    // Guarded: the queue UI can be open while the active tab is any website,
    // and the pipeline injects into whatever tab id it is handed. undefined is
    // the correct answer there - the pipeline then resolves metadata from the
    // extension origin, which is the fallback it already has.
    const tabId = await deps.resolveTabId();
    if (fromQueue) {
        // Rows read "downloading" before the first byte arrives rather than
        // after the first broadcast. The ids are composite here: a row's status
        // lives under "site:id", and a bare id would mark the wrong row once two
        // sites use the same gallery number (item 48).
        const ids: string[] = [];
        for (const group of jobs) {
            for (const id of Object.keys(group.titles)) {
                ids.push(toGalleryKey(id, group.site));
            }
        }
        await deps.send({ action: "bookmarkMarkDownloading", ids: ids });
    }

    // ONE JOB PER SITE (item 48): a job payload carries a single site, because
    // the pipeline composes every store key with it. The jobs are sent in
    // sequence, so the worker queues them in the order the sites appear in the
    // list and each one reports its own progress and summary.
    let started = 0;
    let queued = 0;
    let unanswered = 0;
    for (const group of jobs) {
        const message: any = {
            action: "downloadAllDoujinshis",
            allDoujinshis: group.titles,
            galleryMetadata: {},
            finalName: "bookmarks",
            tabId: tabId,
            formatOverride: settings.format,
            // Always one file per title (the queue is a set of individual
            // titles; merging them would decide for the user).
            separate: true,
            masterFolder: resolveMasterFolder(settings),
            nameTemplate: settings.template
        };
        if (group.site !== DEFAULT_SITE) {
            message.site = group.site;
        }
        const response = await deps.send(message);
        if (response === null) {
            unanswered++;
            continue;
        }
        if (response.result === "queued") {
            queued++;
        } else {
            started++;
        }
    }
    if (unanswered === jobs.length) {
        deps.notice("The extension worker did not answer. Reopen the panel and try again.", true);
        return;
    }
    const sites = jobs.length;
    if (queued > 0 && queued === jobs.length) {
        deps.notice((total === 1
            ? "Queued behind the download already running."
            : total + " titles queued behind the download already running.") + skipSuffix);
        return;
    }
    if (sites > 1) {
        deps.notice("Downloading " + total + " titles across " + sites + " sites, one file each."
            + (queued > 0 ? " " + queued + " queued behind the running download." : "")
            + (unanswered > 0 ? " " + unanswered + " site(s) could not be started." : "")
            + skipSuffix,
            unanswered > 0);
        return;
    }
    deps.notice((total === 1 ? "Downloading 1 title." : "Downloading " + total + " titles, one file each.") + skipSuffix);
}
