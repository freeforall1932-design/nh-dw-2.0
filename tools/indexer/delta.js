#!/usr/bin/env node
'use strict';
// Index delta generator (docs/plans/INDEXER_PLAN.md §9 phase 6): diff two §2 index
// files of the SAME site and emit a delta — only the rows that are NEW or
// CHANGED since the base — so the extension's importer can merge instead of
// replacing. The delta file is schema 1 with `_meta.delta: true`; its tag
// dictionary carries ONLY the tags those rows use (ids are local to the
// delta; the importer remaps them against the stored dictionary).
//
//   node tools/indexer/delta.js <old.jsonl|.gz> <new.jsonl|.gz> <out.jsonl|.gz>
//
// Pure halves are exported for the extension's test suite.

const fs = require('fs');
const zlib = require('zlib');

const SCHEMA = 1;

function readMaybeGzip(path) {
    const buffer = fs.readFileSync(path);
    if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
        return zlib.gunzipSync(buffer).toString('utf8');
    }
    return buffer.toString('utf8');
}

function writeMaybeGzip(path, text) {
    const data = /\.gz$/i.test(path) ? zlib.gzipSync(Buffer.from(text, 'utf8')) : Buffer.from(text, 'utf8');
    const tmp = path + '.tmp';
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, path);
}

/** Minimal §2 parse — same rules as the extension's parseIndexText. */
function parseIndexText(text) {
    const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    if (lines.length === 0) throw new Error("index file is empty");
    const meta = JSON.parse(lines[0])._meta;
    if (meta.schema !== SCHEMA) throw new Error("unsupported index schema " + meta.schema);
    const tags = new Map(); // id -> {id, ns, n, c}
    const rows = [];
    let sawGallery = false;
    for (let i = 1; i < lines.length; i++) {
        if (lines[i] === "") continue;
        const value = JSON.parse(lines[i]);
        if (Array.isArray(value)) {
            sawGallery = true;
            rows.push(value);
            continue;
        }
        if (sawGallery) throw new Error("tag rows must come before gallery rows (line " + (i + 1) + ")");
        tags.set(value.id, { id: value.id, ns: value.ns, n: value.n, c: value.c || 0 });
    }
    return { meta, tags, rows };
}

/** normTitle -> nothing; used only for the changed-row test. */
function rowChanged(a, b) {
    if (a[2] !== b[2]) return true;
    if (a[3] !== b[3] || a[4] !== b[4]) return true;
    const at = JSON.stringify(a[5]);
    const bt = JSON.stringify(b[5]);
    return at !== bt || (a[6] || "") !== (b[6] || "");
}

/**
 * Build the delta: rows of `next` whose id is absent from `base`, or whose
 * title/pages/uploaded/tags/thumb differ. The emitted dictionary carries
 * only the tags the delta rows use, renumbered 1..k in first-seen order —
 * the importer remaps them, so ids are local to the delta file.
 */
function buildDelta(base, next, exportedDate) {
    if (base.meta.site !== next.meta.site) {
        throw new Error("delta needs both files for the SAME site (" + base.meta.site + " vs " + next.meta.site + ")");
    }
    const baseRows = new Map();
    for (const row of base.rows) baseRows.set(String(row[0]), row);
    const baseTags = new Map();
    for (const tag of base.tags.values()) baseTags.set(tag.ns + "\u0000" + tag.n, tag.id);

    const dictionary = new Map(); // (ns\u0000n) -> local id
    const rows = [];
    for (const row of next.rows) {
        const previous = baseRows.get(String(row[0]));
        if (previous !== undefined && !rowChanged(previous, row)) continue;
        const tagIds = [];
        for (const tagId of row[5]) {
            const tag = next.tags.get(tagId);
            if (!tag) continue; // ghost id: the row already survives without it
            const key = tag.ns + "\u0000" + tag.n;
            let local = dictionary.get(key);
            if (local === undefined) {
                local = dictionary.size + 1;
                dictionary.set(key, local);
            }
            tagIds.push(local);
        }
        const out = [String(row[0]), String(row[1]), String(row[2]), row[3], row[4], Array.from(new Set(tagIds)).sort((a, b) => a - b)];
        if (row[6]) out.push(row[6]);
        rows.push(out);
    }
    const tags = new Map();
    for (const [key, local] of dictionary.entries()) {
        const at = key.indexOf("\u0000");
        tags.set(local, { id: local, ns: key.slice(0, at), n: key.slice(at + 1), c: 0 });
    }
    for (const row of rows) {
        for (const tagId of row[5]) {
            const tag = tags.get(tagId);
            tag.c++;
        }
    }
    const header = {
        _meta: {
            schema: SCHEMA,
            site: next.meta.site,
            exported: exportedDate || next.meta.exported || "",
            count: rows.length,
            tagCount: tags.size,
            delta: true,
        },
    };
    const lines = [JSON.stringify(header)];
    const tagIds = Array.from(tags.keys()).sort((a, b) => a - b);
    for (const id of tagIds) lines.push(JSON.stringify(Object.assign({ _t: 1 }, tags.get(id))));
    for (const row of rows) lines.push(JSON.stringify(row));
    return lines.join("\n") + "\n";
}

function main() {
    const args = process.argv.slice(2);
    if (args.length !== 3) {
        console.error('usage: node tools/indexer/delta.js <old.jsonl|.gz> <new.jsonl|.gz> <out.jsonl|.gz>');
        process.exit(1);
    }
    const base = parseIndexText(readMaybeGzip(args[0]));
    const next = parseIndexText(readMaybeGzip(args[1]));
    const text = buildDelta(base, next, new Date().toISOString().slice(0, 10));
    writeMaybeGzip(args[2], text);
    const header = JSON.parse(text.split("\n")[0])._meta;
    console.log('delta written: ' + args[2] + ' — ' + header.count + ' new/changed row(s), ' + header.tagCount + ' tag(s)');
}

if (require.main === module) {
    main();
}

module.exports = { parseIndexText, buildDelta, rowChanged, readMaybeGzip, writeMaybeGzip };
