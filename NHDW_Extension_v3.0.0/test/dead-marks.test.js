// Phase 4c pure halves (INDEXER_PLAN.md §8.3 + §7.3): the dead-mark
// classifier and store rules, and the backup payload's dead section.
// The handle glue (dataRoot.ts writeArtifactIntoDirectory) is browser-only.
//
// Contracts pinned here:
//  * deadSignature is CONSERVATIVE: only the site's own "gone" answers
//    (all-pages 404, Tailspace's no-image wording, an explicitly exhausted
//    mirror chain) mark a title dead. A single broken page, a 403/503, a
//    challenge, or a network failure must never produce a dead mark — a
//    false "dead" is worse than a missed one.
//  * Keys are composite "site:id" only; junk is dropped, unions are capped.
//  * The backup's dead section is keys-only and round-trips; the transfer
//    payload stays backward compatible.

const assert = require("assert");
const {
    DEAD_MARKS_STORAGE,
    DEAD_MARKS_CAP,
    deadSignature,
    mergeDeadMarks,
    normalizeDeadMark,
    normalizeDeadMarks,
} = require("../build/test/library/deadMarks.js");
const {
    buildTransferPayload,
    parseTransferPayload,
    serializeTransfer,
} = require("../build/test/utils/queueTransfer.js");
const {
    DOWNLOAD_TO_ROOT_STORAGE,
} = require("../build/test/library/dataRoot.js");

// Real message shapes from Downloader.ts / mirrorFallback.ts (phase 4c):
const MIRROR_EXHAUSTED_404 = "Failed to fetch original image from all image servers (404). Gallery metadata was read; keep the gallery tab open after any browser challenge and try again. Mirror fallback found no copy on the sibling sites.";
const TAILSPACE_404 = "Failed to fetch original image from all image servers (404). Tailspace has no image at the address its page data names; the comic may have been edited. Reload the comic page and try again.";
const MIRRORS_OFF_404 = "Failed to fetch original image from all image servers (404). Gallery metadata was read; keep the gallery tab open after any browser challenge and try again.";
const CHALLENGE_403 = "Failed to fetch original image from all image servers (403). Gallery metadata was read; keep the gallery tab open after any browser challenge and try again.";
const ONE_RAW_PAGE_404 = "Page 7 failed to download (404).";

describe("dead-mark classification (conservative)", () => {
    it("marks a 404 whose mirror run explicitly exhausted dead", () => {
        assert.strictEqual(deadSignature(MIRROR_EXHAUSTED_404), true);
    });

    it("marks Tailspace's own no-image 404 wording dead", () => {
        assert.strictEqual(deadSignature(TAILSPACE_404), true);
    });

    it("never marks a 404 with the mirror setting off — mirrors never ran", () => {
        assert.strictEqual(deadSignature(MIRRORS_OFF_404), false,
            "without the exhausted line nobody knows whether mirrors were tried; the row keeps its honor");
    });

    it("never marks a 403/503 challenge or network failure dead", () => {
        assert.strictEqual(deadSignature(CHALLENGE_403), false);
        assert.strictEqual(deadSignature("network failure after one retry: socket hung up"), false);
        assert.strictEqual(deadSignature(""), false);
        assert.strictEqual(deadSignature(null), false);
    });

    it("never marks a single broken page dead", () => {
        assert.strictEqual(deadSignature(ONE_RAW_PAGE_404), false);
    });
});

describe("dead-mark store rules", () => {
    it("follows the siteKeys house rules: bare ids compose with the default site", () => {
        assert.strictEqual(normalizeDeadMark("nhentai:366220"), "nhentai:366220");
        assert.strictEqual(normalizeDeadMark("366220"), "nhentai:366220", "bare id = default site (house convention)");
        assert.strictEqual(normalizeDeadMark("no-separator"), "nhentai:no-separator");
        assert.strictEqual(normalizeDeadMark(""), null);
        assert.strictEqual(normalizeDeadMark("   "), null);
        assert.strictEqual(normalizeDeadMark(42), null);
    });

    it("normalizes, dedupes and sorts", () => {
        assert.deepStrictEqual(
            normalizeDeadMarks(["imhentai:9", "", "nhentai:1", "imhentai:9", 42]),
            ["imhentai:9", "nhentai:1"]);
    });

    it("merges as a union with a cap", () => {
        const merged = mergeDeadMarks(["nhentai:1"], ["nhentai:2", "nhentai:1", ""]);
        assert.deepStrictEqual(merged, ["nhentai:1", "nhentai:2"]);
        const many = Array.from({ length: DEAD_MARKS_CAP + 10 }, (_, i) => "nhentai:" + i);
        assert.strictEqual(mergeDeadMarks([], many).length, DEAD_MARKS_CAP);
        assert.strictEqual(mergeDeadMarks([], many)[0], "nhentai:10", "oldest marks fall off the front");
    });

    it("names its storage key", () => {
        assert.strictEqual(DEAD_MARKS_STORAGE, "nhdwDeadGalleries");
    });
});

describe("backup dead section", () => {
    function minimalBookmarks() {
        return { v: 3, items: [{ id: "1", title: "T", addedAt: 5, selected: true, state: "pending" }] };
    }

    it("round-trips a payload with dead marks", () => {
        const payload = buildTransferPayload(minimalBookmarks(), {}, new Date("2026-11-26"), {
            watches: [], visits: [], dead: ["nhentai:366220", "imhentai:777"],
        });
        assert.ok(payload.library && payload.library.dead.length === 2);
        const parsed = parseTransferPayload(serializeTransfer(payload));
        assert.strictEqual(parsed.ok, true);
        assert.deepStrictEqual(parsed.library.dead, ["nhentai:366220", "imhentai:777"]);
    });

    it("tolerates a hand-edited dead section", () => {
        const payload = buildTransferPayload(minimalBookmarks(), {}, new Date("2026-11-26"), { watches: [], visits: [], dead: ["nhentai:1"] });
        payload.library.dead = "nonsense";
        const parsed = parseTransferPayload(serializeTransfer(payload));
        assert.strictEqual(parsed.ok, true);
        assert.deepStrictEqual(parsed.library.dead, []);
    });
});

describe("download destination toggle (§7.3)", () => {
    it("names its storage key", () => {
        assert.strictEqual(DOWNLOAD_TO_ROOT_STORAGE, "libraryDownloadToRoot");
    });
});
