#!/usr/bin/env node
'use strict';
// Companion full-metadata catalog exporter for the koboldcpp librarian:
//   <root>/library/<site>.full.jsonl
//
// Additive companion to <root>/library/<site>.jsonl (INDEX_SCHEMA = 1):
//   line 1: {"_meta":{"schema":1,"kind":"full","site":"<site>","count":N}}
//   lines 2..N+1: one JSON object per entry keyed by "<site>:<id>"
//
// Usage:
//   node tools/indexer/export-full.js --library-dir /path/to/data-root [--site nhentai]
//   node tools/indexer/export-full.js --in indexes/nhentai.jsonl.gz [--cards indexes/nhentai-all.cards.jsonl] [--out indexes/nhentai.full.jsonl]
//
// Stage-then-promote: writes a unique <out>.<pid>.<timestamp>.<nonce>.tmp,
// fsyncs, then atomically renames -> <out>. Existing <site>.jsonl files are never modified.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const FULL_CATALOG_SCHEMA = 1;
const FULL_CATALOG_KIND = 'full';

const GENRE_TAG_SET = new Set([
    'doujinshi',
    'manga',
    'artist cg',
    'game cg',
    'western',
    'non-h',
    'imageset',
    'anthology',
    'webtoon',
    '4-koma',
    'full color',
    'uncensored',
    'romance',
    'vanilla',
    'wholesome',
    'comedy',
    'fantasy',
    'sci-fi',
    'horror',
    'mystery',
    'action',
    'adventure',
    'drama',
    'slice of life',
    'supernatural',
    'historical',
    'school life',
    'sports',
    'isekai',
    'harem',
    'yuri',
    'yaoi',
    'shoujo ai',
    'shounen ai',
    'ecchi',
]);

function sha256Hex(text) {
    return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

class InvalidCatalogSiteError extends Error {
    constructor(site) {
        super('invalid source slug in catalog header: ' + JSON.stringify(site) + ' (use letters, numbers, dots, underscores or hyphens; no paths)');
        this.name = 'InvalidCatalogSiteError';
    }
}

function normalizeSite(site) {
    const raw = String(site === undefined || site === null ? '' : site).trim().toLowerCase();
    if (raw === '') return 'nhentai';
    if (!/^[a-z0-9_-][a-z0-9._-]*$/.test(raw)) throw new InvalidCatalogSiteError(site);
    return raw;
}

function sourceUrlForSite(site, id, overrideUrl) {
    if (typeof overrideUrl === 'string' && /^https?:\/\//i.test(overrideUrl.trim())) {
        return overrideUrl.trim();
    }
    const cleanSite = normalizeSite(site);
    const cleanId = String(id === undefined || id === null ? '' : id).trim();
    if (!cleanId) return '';
    if (cleanSite === 'tailspace') {
        const seg = /^[A-Za-z0-9\-_.!~*'()%]+$/.test(cleanId) ? cleanId : encodeURIComponent(cleanId);
        return 'https://tailspace.com/c/' + seg;
    }
    const enc = encodeURIComponent(cleanId);
    switch (cleanSite) {
        case 'nhentai': return 'https://nhentai.net/g/' + enc + '/';
        case 'hitomi': return 'https://hitomi.la/galleries/' + enc + '.html';
        case 'hentaifox': return 'https://hentaifox.com/gallery/' + enc + '/';
        case 'imhentai': return 'https://imhentai.xxx/gallery/' + enc + '/';
        case 'hentaiera': return 'https://hentaiera.to/gallery/' + enc + '/';
        case 'hentaienvy': return 'https://hentaienvy.com/gallery/' + enc + '/';
        case 'nhentai_com': return 'https://nhentai.com/en/comic/' + enc;
        case 'asmhentai': return 'https://asmhentai.com/g/' + enc + '/';
        case 'mrm': return 'https://myreadingmanga.info/' + enc + '/';
        case 'luscious': return 'https://www.luscious.net/albums/' + enc + '/';
        case 'hf': return 'https://www.hentai-foundry.com/pictures/user/_/' + enc;
        case 'ehen': return 'https://e-hentai.org/g/' + enc + '/';
        case 'exhen': return 'https://exhentai.org/g/' + enc + '/';
        default: return '';
    }
}

function coverThumbUrl(site, mediaId, thumbExt) {
    if (site === 'nhentai' && mediaId) {
        return 'https://t.nhentai.net/galleries/' + mediaId + '/thumb.' + (thumbExt || 'jpg');
    }
    return null;
}

function pushDeduped(list, seen, raw) {
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const folded = trimmed.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(folded)) return;
    seen.add(folded);
    list.push(trimmed);
}

function normalizeStatus(raw) {
    if (typeof raw !== 'string') return null;
    const folded = raw.trim().toLowerCase();
    if (folded === 'ongoing' || folded === 'incomplete' || folded === 'in progress') return 'ongoing';
    if (folded === 'completed' || folded === 'complete' || folded === 'finished') return 'completed';
    if (folded === 'unknown') return 'unknown';
    return null;
}

function parseCompactIndex(text) {
    const lines = String(text || '').split(/\r?\n/);
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    if (lines.length === 0) throw new Error('index file is empty');

    const header = JSON.parse(lines[0]);
    const meta = header && header._meta;
    if (!meta || meta.schema !== 1 || (typeof meta.kind === 'string' && meta.kind !== '') || typeof meta.site !== 'string') {
        throw new Error('not a compact schema-1 <site>.jsonl catalog');
    }
    if (!meta.site.trim()) throw new InvalidCatalogSiteError(meta.site);
    normalizeSite(meta.site);

    const tags = new Map();
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        const val = JSON.parse(line);
        if (Array.isArray(val)) {
            rows.push(val);
        } else if (val && val._t === 1 && Number.isInteger(val.id)) {
            tags.set(val.id, val);
        }
    }
    return { meta, tags, rows };
}

function readCardsEnrichments(cardsText, site) {
    const cleanSite = normalizeSite(site);
    const map = Object.create(null);
    if (!cardsText) return map;

    for (const rawLine of String(cardsText).split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        let card;
        try {
            card = JSON.parse(line);
        } catch (_) {
            continue;
        }
        if (!card || card.id === undefined || card.id === null) continue;
        const key = cleanSite + ':' + String(card.id).trim();
        const categories = [];
        if (Array.isArray(card.tags)) {
            for (const t of card.tags) {
                if (t && t.type === 'category' && typeof t.name === 'string' && t.name.trim()) {
                    categories.push(t.name.trim());
                }
            }
        }
        if (typeof card.category === 'string' && card.category.trim()) {
            categories.push(card.category.trim());
        }
        const description = typeof card.description === 'string'
            ? card.description.trim()
            : typeof card.synopsis === 'string'
                ? card.synopsis.trim()
                : '';
        const status = typeof card.status === 'string' ? card.status : undefined;
        const sourceUrl = typeof card.source_url === 'string' ? card.source_url : undefined;
        const coverUrl = typeof card.cover_url === 'string' ? card.cover_url : undefined;

        map[key] = { categories, description, status, sourceUrl, coverUrl };
    }
    return map;
}

function buildFullCatalogTextFromCompact(compactText, enrichmentsByKey) {
    const { meta, tags, rows } = parseCompactIndex(compactText);
    const site = normalizeSite(meta.site);
    const enrichments = enrichmentsByKey || Object.create(null);
    const outLines = [];

    outLines.push(JSON.stringify({
        _meta: {
            schema: FULL_CATALOG_SCHEMA,
            kind: FULL_CATALOG_KIND,
            site,
            count: rows.length,
        },
    }));

    for (const row of rows) {
        const id = String(row[0]);
        const mediaId = String(row[1]);
        const title = String(row[2] || '');
        const pages = Number.isInteger(row[3]) && row[3] >= 0 ? row[3] : 0;
        const uploaded = Number.isFinite(row[4]) && row[4] >= 0 ? row[4] : 0;
        const tagIds = Array.isArray(row[5]) ? row[5] : [];
        const rawThumbExt = typeof row[6] === 'string' ? row[6].trim() : '';
        const thumbExt = rawThumbExt || (site === 'nhentai' ? 'jpg' : '');
        const key = site + ':' + id;
        const extra = enrichments[key] || null;

        const authors = [];
        const authorsSeen = new Set();
        const genres = [];
        const genresSeen = new Set();
        const plainTags = [];
        const tagsSeen = new Set();

        if (extra && Array.isArray(extra.categories)) {
            for (const c of extra.categories) pushDeduped(genres, genresSeen, c);
        }

        const artists = [];
        const groups = [];
        let inferredStatus = 'unknown';

        for (const tagId of tagIds) {
            const t = tags.get(tagId);
            if (!t || typeof t.n !== 'string') continue;
            const name = t.n.trim();
            if (!name) continue;
            if (t.ns === 'artist') {
                artists.push(name);
                continue;
            }
            if (t.ns === 'group') {
                groups.push(name);
                continue;
            }
            pushDeduped(plainTags, tagsSeen, name);
            if (t.ns === 'tag') {
                const gk = name.toLowerCase().replace(/^(?:female|male):/, '').replace(/\s+/g, ' ');
                if (GENRE_TAG_SET.has(gk)) pushDeduped(genres, genresSeen, gk);
                if (inferredStatus === 'unknown') {
                    if (gk === 'ongoing' || gk === 'incomplete') inferredStatus = 'ongoing';
                    else if (gk === 'complete' || gk === 'completed') inferredStatus = 'completed';
                }
            }
        }
        for (const a of artists) pushDeduped(authors, authorsSeen, a);
        for (const g of groups) pushDeduped(authors, authorsSeen, g);

        const forced = extra ? normalizeStatus(extra.status) : null;
        const status = forced && forced !== 'unknown' ? forced : inferredStatus;
        const description = extra && typeof extra.description === 'string' ? extra.description.trim() : '';
        const sourceUrl = sourceUrlForSite(site, id, extra && extra.sourceUrl);
        const coverUrl = (extra && typeof extra.coverUrl === 'string' && extra.coverUrl.trim())
            || coverThumbUrl(site, mediaId, thumbExt);

        const entry = {
            key,
            id,
            media_id: mediaId,
            title,
            authors,
            genres,
            tags: plainTags,
            description,
            status,
            pages,
            uploaded,
            thumb_ext: thumbExt,
            source_url: sourceUrl,
        };
        if (coverUrl) {
            entry.thumb_path = 'thumbs/' + sha256Hex(coverUrl);
        }
        outLines.push(JSON.stringify(entry));
    }

    return { site, count: rows.length, text: outLines.join('\n') + '\n' };
}

function stageFile(outPath, content) {
    const tmpPath = outPath + '.' + process.pid + '.' + Date.now() + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
    let fd;
    let created = false;
    try {
        fd = fs.openSync(tmpPath, 'wx');
        created = true;
        fs.writeFileSync(fd, content);
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        return tmpPath;
    } catch (error) {
        if (fd !== undefined) {
            try { fs.closeSync(fd); } catch (_) { /* preserve the original error */ }
        }
        if (created) {
            try { fs.rmSync(tmpPath, { force: true }); } catch (_) { /* best effort */ }
        }
        throw error;
    }
}

function writeStageThenPromote(outPath, content, gzAlso) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const staged = [];
    try {
        staged.push({ tmp: stageFile(outPath, content), target: outPath });
        if (gzAlso) {
            const gzPath = outPath + '.gz';
            const gzBuf = zlib.gzipSync(Buffer.from(content, 'utf8'));
            staged.push({ tmp: stageFile(gzPath, gzBuf), target: gzPath });
        }
        for (const item of staged) fs.renameSync(item.tmp, item.target);
    } finally {
        for (const item of staged) {
            try { fs.rmSync(item.tmp, { force: true }); } catch (_) { /* best effort */ }
        }
    }
}

function readMaybeGzipText(filePath) {
    const raw = fs.readFileSync(filePath);
    if (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
        return zlib.gunzipSync(raw).toString('utf8');
    }
    return raw.toString('utf8');
}

function defaultFullOutPath(inPath, site) {
    const dir = path.dirname(inPath);
    return path.join(dir, normalizeSite(site) + '.full.jsonl');
}

function exportIndexFileToFull({ inPath, cardsPath, outPath, gz }) {
    const compactText = readMaybeGzipText(inPath);
    const peek = parseCompactIndex(compactText);
    const site = normalizeSite(peek.meta.site);
    const enrichments = cardsPath && fs.existsSync(cardsPath)
        ? readCardsEnrichments(readMaybeGzipText(cardsPath), site)
        : Object.create(null);
    const built = buildFullCatalogTextFromCompact(compactText, enrichments);
    const target = outPath || defaultFullOutPath(inPath, built.site);
    writeStageThenPromote(target, built.text, !!gz);
    return { site: built.site, count: built.count, outPath: target };
}

function isCatalogIndexFileName(fileName) {
    const name = String(fileName || '');
    if (!name || /\.tmp$/i.test(name) || !/\.jsonl$/i.test(name)) return false;
    if (/\.full\.jsonl$/i.test(name) || /\.vecs\.jsonl$/i.test(name)) return false;
    return true;
}

function exportLibraryDirFullCatalogs({ rootDir, siteFilter, gz }) {
    const filter = siteFilter ? normalizeSite(siteFilter) : '';
    const resolved = path.resolve(rootDir);
    const libDir = fs.existsSync(path.join(resolved, 'library')) && fs.statSync(path.join(resolved, 'library')).isDirectory()
        ? path.join(resolved, 'library')
        : resolved;
    if (!fs.existsSync(libDir)) {
        throw new Error('library directory does not exist: ' + libDir);
    }
    const exported = [];
    const names = fs.readdirSync(libDir).sort();
    for (const name of names) {
        if (!isCatalogIndexFileName(name)) continue;
        const inPath = path.join(libDir, name);
        let peek;
        try {
            peek = parseCompactIndex(readMaybeGzipText(inPath));
        } catch (error) {
            if (error instanceof InvalidCatalogSiteError) throw error;
            continue;
        }
        const site = normalizeSite(peek.meta.site);
        if (filter && site !== filter) continue;
        const outPath = path.join(libDir, site + '.full.jsonl');
        exported.push(exportIndexFileToFull({ inPath, outPath, gz }));
    }
    return { libDir, exported };
}

const USAGE = `Export companion <site>.full.jsonl full-metadata catalogs for librarian.py

Usage:
  node tools/indexer/export-full.js --library-dir <root> [--site <slug>] [--gz]
  node tools/indexer/export-full.js --in <site.jsonl[.gz]> [--cards <job.cards.jsonl>] [--out <site.full.jsonl>] [--gz]
`;

function main(argv) {
    let inPath = '';
    let cardsPath = '';
    let outPath = '';
    let libraryDir = '';
    let siteFilter = '';
    let gz = false;

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--in') inPath = argv[++i] || '';
        else if (arg === '--cards') cardsPath = argv[++i] || '';
        else if (arg === '--out') outPath = argv[++i] || '';
        else if (arg === '--library-dir') libraryDir = argv[++i] || '';
        else if (arg === '--site') siteFilter = argv[++i] || '';
        else if (arg === '--gz') gz = true;
        else if (arg === '--help' || arg === '-h') {
            console.log(USAGE);
            return 0;
        } else {
            console.error('unknown option: ' + arg);
            console.log(USAGE);
            return 1;
        }
    }

    if (libraryDir) {
        const { exported } = exportLibraryDirFullCatalogs({ rootDir: libraryDir, siteFilter, gz });
        if (exported.length === 0) {
            console.error('no schema-1 <site>.jsonl catalogs found in ' + libraryDir);
            return 1;
        }
        for (const item of exported) {
            console.log('wrote ' + item.outPath + ' (' + item.count + ' full metadata entries)');
        }
        return 0;
    }

    if (!inPath) {
        console.log(USAGE);
        return 1;
    }
    const res = exportIndexFileToFull({ inPath, cardsPath, outPath: outPath || undefined, gz });
    console.log('wrote ' + res.outPath + ' (' + res.count + ' full metadata entries)');
    return 0;
}

if (require.main === module) {
    try {
        process.exitCode = main(process.argv.slice(2));
    } catch (err) {
        console.error('error: ' + (err && err.message ? err.message : String(err)));
        process.exitCode = 1;
    }
}

module.exports = {
    FULL_CATALOG_SCHEMA,
    FULL_CATALOG_KIND,
    GENRE_TAG_SET,
    isCatalogIndexFileName,
    sourceUrlForSite,
    readCardsEnrichments,
    buildFullCatalogTextFromCompact,
    writeStageThenPromote,
    exportIndexFileToFull,
    exportLibraryDirFullCatalogs,
    main,
};
