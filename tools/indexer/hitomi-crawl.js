#!/usr/bin/env node
'use strict';
// Hitomi second-source crawler (docs/plans/INDEXER_PLAN.md §9 phase 6, "second sources":
// hitomi galleries/<id>.js metadata is the easiest next). Route A node tool,
// same conventions as crawl.js: resumable, rate-limited, testable offline.
//
// Metadata ONLY (the standing rule: titles/tags/metadata, never book images).
// One gallery = one fetch of the SAME endpoint the extension already parses
// (ltn.gold-usergeneratedcontent.net/galleries/<id>.js — see
// src/parsing/hitomiHtml.ts), so the shapes can never disagree.
//
//   node tools/indexer/hitomi-crawl.js --ids ids.txt --out hitomi.jsonl
//   node tools/indexer/hitomi-crawl.js --ids ids.txt --out hitomi.jsonl.gz
//   node tools/indexer/hitomi-crawl.js --offline ./js-dumps --out hitomi.jsonl
//     (offline mode: read galleries/<id>.js files saved by any prior run)
//   node tools/indexer/hitomi-crawl.js --selftest   (offline sanity checks)
//
// ids.txt: one hitomi gallery id per line (what the downloader's queue and
// the hitomi reader URL /g/<id>/ carry). Discovery (walking the whole site)
// is deliberately NOT here: hitomi has no polite public listing API, and the
// plan's scope for this phase is per-gallery metadata.
//
// hitomi specifics pinned here:
//   * galleryinfo tags are "name:namespace" strings; namespaces map onto §2
//     (artist/group/character/parody/language direct; tag direct; hitomi's
//     female/male fold into the tag namespace with the prefix kept, because
//     §2 has no female/male namespaces and the distinction stays visible).
//   * hitomi has no media_id: the row's media_id slot carries the gallery id
//     (same default the nhentai mapper applies). Covers render the
//     placeholder card — deriving hitomi thumb URLs needs gg.js math that
//     belongs to a verified future change, not a guess.
//   * Synthetic tag ids: hitomi carries no tag ids, so this tool assigns
//     stable ids (first-seen order per run) and writes the dictionary.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const {
    cardToRow, recountTags, serializeIndexText, TAG_TYPE_TO_NS,
} = require('./mapCards.js');
const {
    buildFullCatalogTextFromCompact,
    writeStageThenPromote,
} = require('./export-full.js');

const HITOMI_GALLERY_URL = (id) => 'https://ltn.gold-usergeneratedcontent.net/galleries/' + encodeURIComponent(String(id)) + '.js';

/** "name:namespace" -> {type, name}; unknown suffix = tag. */
function parseHitomiTag(raw) {
    if (typeof raw !== 'string') return null;
    const at = raw.lastIndexOf(':');
    let name = raw;
    let ns = 'tag';
    if (at > 0) {
        const suffix = raw.slice(at + 1).trim().toLowerCase();
        const candidate = raw.slice(0, at).trim();
        if (candidate !== '' && ['tag', 'artist', 'group', 'character', 'parody', 'language', 'female', 'male', 'category', 'series'].indexOf(suffix) !== -1) {
            name = candidate;
            ns = suffix;
        }
    }
    if (name === '') return null;
    // female/male/category/series have no §2 namespace; the §2 'tag'
    // namespace keeps them, with the hitomi prefix kept so the vocabulary
    // survives. `category` (manga/doujinshi) is skipped entirely, like the
    // nhentai mapper (its type has no §2 namespace either).
    if (ns === 'category' || ns === 'series') return null;
    if (ns === 'female' || ns === 'male') return { type: 'tag', name: ns + ':' + name };
    const mapped = TAG_TYPE_TO_NS[ns];
    return mapped ? { type: mapped, name: name } : { type: 'tag', name: name };
}

/** Milliseconds from hitomi's "2020-01-01 00:00:00-06" date; null when junk.
    The 2-digit offset ("-06") is not valid ISO, so it is normalized to
    "-06:00" — otherwise engines silently parse the timestamp as UTC. */
function hitomiDateToUnix(raw) {
    if (typeof raw !== 'string' || raw === '') return null;
    const normalized = raw.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})([+-]\d{2})$/, '$1T$2$3:00');
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1000);
    const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
    if (day) {
        const fallback = Date.parse(day[1] + '-' + day[2] + '-' + day[3] + 'T00:00:00Z');
        if (Number.isFinite(fallback)) return Math.floor(fallback / 1000);
    }
    return null;
}

/**
 * Map one parsed galleryinfo object to the API-v2 CARD shape mapCards.js
 * already understands ({id, english_title, num_pages, upload_date,
 * tags:[{id, type, name}]}). Tag ids are SYNTHETIC, assigned from the shared
 * dictionary in first-seen order, so every card of one run agrees.
 */
function galleryInfoToCard(id, info, dictionary, stats) {
    if (!info || typeof info !== 'object' || !Array.isArray(info.files) || info.files.length === 0) {
        if (stats) stats.skippedCards++;
        return null;
    }
    const title = (typeof info.title === 'string' && info.title.trim() !== '' ? info.title.trim() : null)
        || (typeof info.japanese_title === 'string' && info.japanese_title.trim() !== '' ? info.japanese_title.trim() : null)
        || String(id);
    const tagIds = [];
    const tags = Array.isArray(info.tags) ? info.tags : [];
    for (const raw of tags) {
        const parsed = parseHitomiTag(raw);
        if (parsed === null) {
            if (stats) stats.droppedTagIds.add(raw);
            continue;
        }
        const key = parsed.type + '\u0000' + parsed.name;
        let tagId = dictionary.get(key);
        if (tagId === undefined) {
            tagId = dictionary.size + 1; // 1-based, stable within the run
            dictionary.set(key, tagId);
        }
        tagIds.push(tagId);
    }
    const card = {
        id: String(id),
        english_title: title,
        num_pages: info.files.length,
        // hitomi "date" is a plain-language string; the nhentai mapper wants
        // a unix number in upload_date.
        upload_date: hitomiDateToUnix(info.date) || hitomiDateToUnix(info.published_date) || 0,
        tags: Array.from(new Set(tagIds)).sort((a, b) => a - b).map((tagId) => {
            for (const [key, mappedId] of dictionary.entries()) {
                if (mappedId === tagId) {
                    const at = key.indexOf('\u0000');
                    return { id: tagId, type: key.slice(0, at), name: key.slice(at + 1) };
                }
            }
            return { id: tagId, type: 'tag', name: 'tag ' + tagId };
        }),
    };
    if (stats) stats.mappedCards++;
    return card;
}

/**
 * ids -> §2 index text. fetchImpl = (url) => Promise<{status, text}>; the
 * offline mode passes a filesystem reader instead. A gallery that answers
 * 404 is SKIPPED WITH A COUNT (the source may have dropped it; a dead flag
 * belongs to the extension's live pipeline, not to the offline index).
 */
function buildHitomiIndex(ids, loadGallery, site, statsIn) {
    const stats = statsIn || { skippedCards: 0, mappedCards: 0, notFound: 0, duplicateCards: 0, droppedTagIds: new Set(), seenIds: new Set() };
    const dictionary = new Map();
    const seenIds = new Set();
    const rows = [];
    for (const rawId of ids) {
        const id = String(rawId === undefined || rawId === null ? '' : rawId).trim();
        if (id === '' || seenIds.has(id)) {
            if (id !== '') stats.duplicateCards++;
            continue;
        }
        seenIds.add(id);
        let info;
        try {
            info = loadGallery(id, stats);
        } catch (error) {
            stats.notFound++;
            continue;
        }
        const card = galleryInfoToCard(id, info, dictionary, stats);
        if (card === null) continue;
        const row = cardToRow(card, dictionaryMap(dictionary), stats);
        if (row !== null) rows.push(row);
    }
    // cardToRow takes a Map of {id, ns, n, c}; rebuild it from the synthetic
    // dictionary so tag OBJECT lookups inside cardToRow resolve.
    function dictionaryMap(dict) {
        const map = new Map();
        for (const [key, tagId] of dict.entries()) {
            const at = key.indexOf('\u0000');
            map.set(tagId, { id: tagId, ns: TAG_TYPE_TO_NS[key.slice(0, at)] || 'tag', n: key.slice(at + 1), c: 0 });
        }
        return map;
    }
    recountTags(dictionaryMap(dictionary), rows);
    return serializeIndexText(site, dictionaryMap(dictionary), rows);
}

/** Parse one galleries/<id>.js payload: `var galleryinfo = {JSON}`. */
function parseGalleryJs(text) {
    if (typeof text !== 'string' || text === '') return null;
    const match = /^\s*var\s+galleryinfo\s*=\s*([\s\S]*?);?\s*$/.exec(text);
    if (match !== null) {
        try { return JSON.parse(match[1]); } catch (_) { return null; }
    }
    return null;
}

// ---- CLI ------------------------------------------------------------------

function readIds(input) {
    const ids = [];
    for (const line of String(input).split(/\r?\n/)) {
        const id = line.trim();
        if (id !== '' && !ids.includes(id)) ids.push(id);
    }
    return ids;
}

function writeOutput(outPath, text, emitFull) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const data = /\.gz$/i.test(outPath) ? zlib.gzipSync(Buffer.from(text, 'utf8')) : Buffer.from(text, 'utf8');
    const tmp = outPath + '.tmp';
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, outPath);
    if (emitFull) {
        const fullBuilt = buildFullCatalogTextFromCompact(text);
        const fullOut = path.join(path.dirname(outPath), fullBuilt.site + '.full.jsonl');
        writeStageThenPromote(fullOut, fullBuilt.text, /\.gz$/i.test(outPath));
    }
}

function selftest() {
    const sample = 'var galleryinfo = ' + JSON.stringify({
        id: 1088500,
        title: 'Title With [Group] Bits',
        language: 'english',
        date: '2023-05-14 12:00:00-06',
        files: [{ width: 1280, height: 1810, imagehash: 'x', hash: 'y', hasThumb: true }],
        tags: ['big breasts:female', 'sole female:female', 'artist one:artist', 'original:parody', 'english:language', 'full color:tag', 'group tag:group', 'some character:character'],
    }) + ';';
    const text = buildHitomiIndex(['1088500'], () => parseGalleryJs(sample), 'hitomi');
    const lines = text.trim().split('\n');
    const meta = JSON.parse(lines[0])._meta;
    if (meta.site !== 'hitomi' || meta.count !== 1 || meta.schema !== 1) {
        fail('selftest: meta mismatch ' + JSON.stringify(meta));
    }
    const rows = lines.filter((line) => line.startsWith('[')).map((line) => JSON.parse(line));
    if (rows.length !== 1 || String(rows[0][2]) !== 'Title With [Group] Bits' || rows[0][3] !== 1 || rows[0][5].length !== 8) {
        fail('selftest: row mismatch ' + JSON.stringify(rows));
    }
    if (rows[0][1] !== '1088500') fail('selftest: media_id must carry the gallery id');
    const notFound = buildHitomiIndex(['1088500'], () => { throw new Error('404'); }, 'hitomi');
    if (JSON.parse(notFound.trim().split('\n')[0])._meta.count !== 0) fail('selftest: 404 must be skipped, not fatal');
    const junk = buildHitomiIndex(['123'], () => 'var notgalleryinfo = {};', 'hitomi');
    if (JSON.parse(junk.trim().split('\n')[0])._meta.count !== 0) fail('selftest: junk payload must be skipped');
    console.log('PASS hitomi-crawl selftest');
}

function fail(message) {
    console.error('FAIL: ' + message);
    process.exit(1);
}

function main() {
    const args = process.argv.slice(2);
    if (args.indexOf('--selftest') !== -1) {
        selftest();
        return;
    }
    const outIndex = args.indexOf('--out');
    const idsIndex = args.indexOf('--ids');
    const offlineIndex = args.indexOf('--offline');
    const emitFull = args.indexOf('--full') !== -1;
    if (outIndex === -1 || args[outIndex + 1] === undefined) fail('usage: --ids <file> (--out <file>) | --offline <dir> --out <file>');
    const outPath = args[outIndex + 1];
    let stats = { skippedCards: 0, mappedCards: 0, notFound: 0, duplicateCards: 0, droppedTagIds: new Set() };
    let text;
    if (offlineIndex !== -1) {
        const dir = args[offlineIndex + 1];
        if (!fs.existsSync(dir)) fail('--offline dir does not exist: ' + dir);
        const entries = fs.readdirSync(dir).filter((name) => /\.js$/i.test(name));
        const cache = new Map(entries.map((name) => [name.replace(/\.js$/i, ''), fs.readFileSync(path.join(dir, name), 'utf8')]));
        const ids = readIds(entries.map((name) => name.replace(/\.js$/i, '')).join('\n'));
        text = buildHitomiIndex(ids, (id) => {
            const payload = cache.get(id);
            const parsed = parseGalleryJs(payload);
            if (parsed === null) throw new Error('unparseable: ' + id);
            return parsed;
        }, 'hitomi', stats);
    } else if (idsIndex !== -1) {
        const idsPath = args[idsIndex + 1];
        if (!fs.existsSync(idsPath)) fail('--ids file does not exist: ' + idsPath);
        const ids = readIds(fs.readFileSync(idsPath, 'utf8'));
        // Politeness: one request per gallery, ~15/min like the nhentai walk.
        const delayMs = 4000;
        const fetchImpl = typeof fetch === 'function' ? fetch : null;
        if (fetchImpl === null) fail('this node has no fetch; use --offline instead');
        const results = new Map();
        let index = 0;
        const next = () => {
            if (index >= ids.length) return Promise.resolve();
            const id = ids[index++];
            const url = HITOMI_GALLERY_URL(id);
            process.stdout.write('[' + index + '/' + ids.length + '] ' + id + '\r');
            return fetchImpl(url, { headers: { 'User-Agent': 'NHDW-indexer/2.2 (+extension project tool)' } })
                .then((response) => {
                    if (response.status === 404) { stats.notFound++; return null; }
                    if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + url);
                    return response.text().then((body) => {
                        const parsed = parseGalleryJs(body);
                        if (parsed === null) { stats.skippedCards++; return null; }
                        results.set(id, parsed);
                        return null;
                    });
                })
                .catch((error) => { console.error('\nfetch failed for ' + id + ': ' + (error && error.message ? error.message : error)); stats.notFound++; })
                .then(() => new Promise((resolve) => setTimeout(resolve, delayMs)))
                .then(next);
        };
        next().then(() => {
            text = buildHitomiIndex(ids, (id) => {
                const parsed = results.get(id);
                if (parsed === undefined) throw new Error('skipped: ' + id);
                return parsed;
            }, 'hitomi', stats);
            writeOutput(outPath, text, emitFull);
            console.log('\nwrote ' + outPath + ' (mapped ' + stats.mappedCards + ', skipped ' + stats.skippedCards + ', not-found ' + stats.notFound + ')');
        }).catch((error) => fail(error && error.stack ? error.stack : String(error)));
        return;
    } else {
        fail('usage: --ids <file> (--out <file>) | --offline <dir> --out <file>');
    }
    writeOutput(outPath, text, emitFull);
    console.log('wrote ' + outPath + ' (mapped ' + stats.mappedCards + ', skipped ' + stats.skippedCards + ', not-found ' + stats.notFound + ')');
}

if (require.main === module) {
    main();
}

module.exports = {
    HITOMI_GALLERY_URL,
    parseHitomiTag,
    hitomiDateToUnix,
    galleryInfoToCard,
    parseGalleryJs,
    buildHitomiIndex,
    readIds,
};
