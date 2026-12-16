const assert = require("assert");
const { mergeVolumeIndexes } = require("../build/test/library/volumeIndexMerge.js");
const { chooseWriteVolume, listVolumes, probeVolume, rememberVolumeObservations, volumeRootForWrite, VOLUME_MARKER } = require("../build/test/library/volumeManager.js");
const { findDuplicateGroups, redundantCopies, safeRelativePath, sampleRangeCovers, scanVolumeDuplicates, cleanDuplicates, moveUniqueAsset, recordArchiveForRoot } = require("../build/test/library/volumeReconcile.js");

function fakeFile(value) {
    if (value && typeof value === "object" && typeof value.size === "number" && typeof value.text === "function") return value;
    const data = Buffer.from(value || "");
    return { size: data.length, async text() { return data.toString(); }, async arrayBuffer() { return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength); }, slice(start, end) { return fakeFile(data.slice(start, end)); } };
}
function notFound(name) { const e = new Error("NotFoundError: " + name); e.name = "NotFoundError"; return e; }
function directory(name = "root", initial = {}) {
    const files = new Map(); const dirs = new Map();
    function set(path, value) { const parts = path.split("/"); if (parts.length === 1) { files.set(path, value); return; } const head = parts.shift(); if (!dirs.has(head)) dirs.set(head, directory(head)); dirs.get(head).set(parts.join("/"), value); }
    for (const [key, value] of Object.entries(initial)) set(key, value);
    return {
        name, files, dirs, set,
        async *keys() { for (const key of files.keys()) yield key; for (const key of dirs.keys()) yield key; },
        async getFileHandle(fileName, opts) {
            if (!files.has(fileName)) { if (opts && opts.create) files.set(fileName, ""); else throw notFound(fileName); }
            return { async getFile() { return fakeFile(files.get(fileName)); }, async createWritable() { let next; return { async write(value) { next = value; }, async close() { files.set(fileName, next); } }; }, async move(target) { if (!files.has(fileName)) throw notFound(fileName); files.set(target, files.get(fileName)); files.delete(fileName); } };
        },
        async getDirectoryHandle(dirName, opts) { if (!dirs.has(dirName)) { if (opts && opts.create) dirs.set(dirName, directory(dirName)); else throw notFound(dirName); } return dirs.get(dirName); },
        async removeEntry(entry) { if (files.delete(entry)) return; if (dirs.delete(entry)) return; throw notFound(entry); },
        async queryPermission() { return "granted"; }, async requestPermission() { return "granted"; },
    };
}
function volume(id, label, root, role = "secondary") { return { volumeId: id, label, handle: root, role, addedAt: 1, lastOnlineAt: 0 }; }
function marker(id) { return JSON.stringify({ version: 1, volumeId: id }); }
function ledger(id, archives = [], samples = []) { return JSON.stringify({ version: 1, volumeId: id, archives, samples, slices: [], thumbs: [] }); }

function installIdb(initial = {}) {
    const stores = new Map();
    for (const [name, rows] of Object.entries(initial)) stores.set(name, new Map(rows.map((row) => [row.volumeId || row.name || row.key, row])));
    global.indexedDB = { open(_name, version) {
        const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
        const names = { contains: (name) => stores.has(name) };
        const db = { objectStoreNames: names, createObjectStore(name) { stores.set(name, new Map()); }, close() {}, transaction(name) {
            const tx = { oncomplete: null, onabort: null, onerror: null, error: null, objectStore() { const map = stores.get(name) || new Map(); stores.set(name, map); return {
                get(key) { const r = {}; queueMicrotask(() => { r.result = map.get(key); if (r.onsuccess) r.onsuccess(); }); return r; },
                getAll() { const r = {}; queueMicrotask(() => { r.result = Array.from(map.values()); if (r.onsuccess) r.onsuccess(); }); return r; },
                put(row) { map.set(row.volumeId || row.name || row.key, row); const r = {}; queueMicrotask(() => { r.result = row; if (r.onsuccess) r.onsuccess(); }); return r; },
                delete(key) { map.delete(key); const r = {}; queueMicrotask(() => { if (r.onsuccess) r.onsuccess(); }); return r; }
            }; } };
            setImmediate(() => { if (tx.oncomplete) tx.oncomplete(); }); return tx;
        } };
        req.result = db; queueMicrotask(() => { if (req.onupgradeneeded) req.onupgradeneeded(); if (req.onsuccess) req.onsuccess(); }); return req;
    } };
    return stores;
}

const oldIndexedDb = global.indexedDB;
afterEach(() => { if (oldIndexedDb === undefined) delete global.indexedDB; else global.indexedDB = oldIndexedDb; });

describe("multi-drive volume registry and in-memory index merge", () => {
    it("probes both permission and marker so an unplugged drive is skipped", async () => {
        const root = directory("E", { [VOLUME_MARKER]: marker("e") });
        const online = await probeVolume(volume("e", "E", root)); assert.strictEqual(online.status, "online"); assert.strictEqual(online.writable, true);
        root.files.delete(VOLUME_MARKER);
        const offline = await probeVolume(volume("e", "E", root)); assert.strictEqual(offline.status, "offline"); assert.strictEqual(offline.writable, false);
        root.queryPermission = async () => "prompt"; const prompt = await probeVolume(volume("e", "E", root)); assert.strictEqual(prompt.status, "needs-grant");
    });

    it("persists offline observations so reconnect is detectable after reopening the tab", async () => {
        const root = directory("E", { [VOLUME_MARKER]: marker("e") });
        installIdb({ volumes: [volume("e", "E", root)] });
        const online = await probeVolume(volume("e", "E", root)); await rememberVolumeObservations([online]);
        assert.strictEqual((await listVolumes())[0].lastStatus, "online");
        root.files.delete(VOLUME_MARKER);
        const offline = await probeVolume(volume("e", "E", root)); await rememberVolumeObservations([offline]);
        assert.strictEqual((await listVolumes())[0].lastStatus, "offline");
        root.files.set(VOLUME_MARKER, marker("e"));
        const again = await probeVolume((await listVolumes())[0]); assert.strictEqual(again.status, "online"); assert.strictEqual(again.lastStatus, "offline");
    });

    it("routes writes to the next writable drive when primary is offline", () => {
        const d = { volumeId: "d", label: "D", role: "secondary", status: "online", writable: true };
        const e = { volumeId: "e", label: "E", role: "primary", status: "offline", writable: false };
        assert.strictEqual(chooseWriteVolume([e, d]), d);
        assert.strictEqual(chooseWriteVolume([e]), null);
    });

    it("migrates the legacy dataRoot handle once and does not resurrect it after forgetting", async () => {
        const root = directory("D"); const stores = installIdb({ handles: [{ name: "dataRoot", handle: root, addedAt: 1 }] });
        const rows = await listVolumes(); assert.strictEqual(rows.length, 1); assert.strictEqual(rows[0].role, "primary"); assert.strictEqual(rows[0].handle, root);
        assert.strictEqual(stores.get("handles").has("dataRoot"), false);
        assert.ok(root.files.has(VOLUME_MARKER));
        assert.strictEqual(await volumeRootForWrite(), root);
    });

    it("unions duplicate gallery rows by tag name while keeping primary IDs and newest metadata", () => {
        const a = { meta: { schema: 1, site: "nhentai", exported: "2026-01-01", count: 1, tagCount: 1 }, tags: new Map([[7, { id: 7, ns: "tag", n: "vanilla", c: 1 }]]), rows: [["1", "m1", "Old", 10, 1, [7], "jpg"]] };
        const b = { meta: { schema: 1, site: "nhentai", exported: "2026-02-01", count: 1, tagCount: 2 }, tags: new Map([[7, { id: 7, ns: "tag", n: "english", c: 1 }], [8, { id: 8, ns: "tag", n: "vanilla", c: 1 }]]), rows: [["1", "m1", "New", 12, 2, [7, 8], "jpg"]] };
        const merged = mergeVolumeIndexes([a, b]); assert.strictEqual(merged.rows.length, 1); assert.strictEqual(merged.rows[0][2], "New"); assert.deepStrictEqual(merged.rows[0][5], [7, 8]); assert.strictEqual(merged.tags.get(7).n, "vanilla"); assert.strictEqual(merged.tags.get(8).n, "english"); assert.strictEqual(merged.meta.exported, "2026-02-01");
        const blank = { meta: { schema: 1, site: "nhentai", exported: "2026-03-01", count: 1, tagCount: 0 }, tags: new Map(), rows: [["1", "", "", 0, 2, [], ""]] };
        assert.strictEqual(mergeVolumeIndexes([blank, b]).rows[0][2], "New");
    });
});

describe("safe cross-volume duplicate reconciliation", () => {
    it("records an archive under the actual non-overwritten filename and canonical key", async () => {
        const d = directory("D", { [VOLUME_MARKER]: marker("d"), "NHDW/Title (1).zip": "archive" });
        await recordArchiveForRoot(d, "hitomi:42", "NHDW/Title (1).zip", 7, "zip");
        const file = await (await (await d.getDirectoryHandle("library")).getFileHandle("volume-ledger.json")).getFile();
        const raw = JSON.parse(await file.text()); assert.strictEqual(raw.volumeId, "d"); assert.strictEqual(raw.archives[0].key, "hitomi:42"); assert.strictEqual(raw.archives[0].relPath, "NHDW/Title (1).zip"); assert.strictEqual(raw.archives[0].bytes, 7);
    });

    it("refuses unsafe paths and detects sample subset coverage", () => {
        for (const path of ["../escape", "/absolute", "D:\\secret", "a/../b", ".nhdw-volume.json", "library/volume-ledger.json"]) assert.strictEqual(safeRelativePath(path), null, path);
        assert.strictEqual(safeRelativePath("NHDW/Title.zip"), "NHDW/Title.zip");
        assert.strictEqual(sampleRangeCovers("1-10", "1-5"), true); assert.strictEqual(sampleRangeCovers("1-5", "1-10"), false); assert.strictEqual(sampleRangeCovers("6-10", "1-5"), false);
    });

    it("groups archives by canonical key but never flags differing index snapshots", () => {
        const assets = [
            { volumeId: "d", kind: "archive", key: "nhentai:1", relPath: "D.zip", bytes: 10 },
            { volumeId: "e", kind: "archive", key: "nhentai:1", relPath: "E.zip", bytes: 10 },
            { volumeId: "d", kind: "slice", key: "nhentai\u0000all", site: "nhentai", queryKey: "all", relPath: "library/nhentai.jsonl", bytes: 10, sha256: "a".repeat(64) },
            { volumeId: "e", kind: "slice", key: "nhentai\u0000all", site: "nhentai", queryKey: "all", relPath: "library/nhentai.jsonl", bytes: 10, sha256: "b".repeat(64) },
        ];
        const groups = findDuplicateGroups(assets); assert.strictEqual(groups.length, 1); assert.strictEqual(groups[0].kind, "archive"); assert.strictEqual(redundantCopies(groups, "e")[0].volumeId, "d");
    });

    it("verifies the surviving copy before deleting and leaves source untouched if the keeper is empty", async () => {
        const d = directory("D", { [VOLUME_MARKER]: marker("d"), "D.zip": "archive-d", "library/volume-ledger.json": ledger("d", [{ key: "nhentai:1", relPath: "D.zip", bytes: 9 }]) });
        const e = directory("E", { [VOLUME_MARKER]: marker("e"), "E.zip": "", "library/volume-ledger.json": ledger("e", [{ key: "nhentai:1", relPath: "E.zip", bytes: 0 }]) });
        installIdb({ volumes: [volume("d", "D", d, "primary"), volume("e", "E", e)] });
        const groups = findDuplicateGroups([{ volumeId: "d", kind: "archive", key: "nhentai:1", relPath: "D.zip", bytes: 9 }, { volumeId: "e", kind: "archive", key: "nhentai:1", relPath: "E.zip", bytes: 0 }]);
        const skipped = await cleanDuplicates(groups, "e"); assert.strictEqual(skipped.skipped, 1); assert.strictEqual(d.files.has("D.zip"), true);
        e.files.set("E.zip", "archive-e");
        const kept = await cleanDuplicates(groups, "e"); assert.strictEqual(kept.deleted, 1); assert.strictEqual(d.files.has("D.zip"), false); assert.strictEqual(e.files.has("E.zip"), true);
    });

    it("refuses read-only move destinations and does not overwrite a destination conflict", async () => {
        const d = directory("D", { [VOLUME_MARKER]: marker("d"), "D.zip": "archive", "library/volume-ledger.json": ledger("d", [{ key: "nhentai:1", relPath: "D.zip", bytes: 7 }]) });
        const e = directory("E", { [VOLUME_MARKER]: marker("e"), "D.zip": "other", "library/volume-ledger.json": ledger("e") });
        installIdb({ volumes: [volume("d", "D", d, "primary"), volume("e", "E", e)] });
        const row = { volumeId: "d", kind: "archive", key: "nhentai:1", relPath: "D.zip", bytes: 7 };
        const conflict = await moveUniqueAsset(row, "e"); assert.strictEqual(conflict.skipped, 1); assert.strictEqual(d.files.get("D.zip"), "archive"); assert.strictEqual(e.files.get("D.zip"), "other");
        e.files.delete("D.zip"); e.queryPermission = async (options) => options.mode === "readwrite" ? "denied" : "granted";
        const readonly = await moveUniqueAsset(row, "e"); assert.strictEqual(readonly.skipped, 1); assert.strictEqual(d.files.get("D.zip"), "archive"); assert.strictEqual(e.files.has("D.zip"), false);
    });

    it("scans ledgers and physical indexes, then copies unique archives before removing source", async () => {
        const index = JSON.stringify({ _meta: { schema: 1, site: "nhentai", exported: "2026-01-01", count: 0, tagCount: 0 } }) + "\n";
        const d = directory("D", { [VOLUME_MARKER]: marker("d"), "D.zip": "archive", "library/nhentai.jsonl": index, "library/volume-ledger.json": ledger("d", [{ key: "nhentai:1", relPath: "D.zip", bytes: 7 }]) });
        const e = directory("E", { [VOLUME_MARKER]: marker("e"), "library/nhentai.jsonl": index, "library/volume-ledger.json": ledger("e") });
        installIdb({ volumes: [volume("d", "D", d, "primary"), volume("e", "E", e)] });
        const scan = await scanVolumeDuplicates(); assert.ok(scan.assets.some((row) => row.kind === "archive")); assert.ok(scan.groups.some((group) => group.kind === "slice"));
        const row = scan.assets.find((asset) => asset.kind === "archive"); const moved = await moveUniqueAsset(row, "e"); assert.strictEqual(moved.deleted, 1); assert.strictEqual(d.files.has("D.zip"), false); assert.strictEqual(e.files.has("D.zip"), true);
    });
});
