#!/usr/bin/env node
'use strict';
// Offline check that relative Markdown links resolve to files in the repo.
//
//   node tools/check-doc-links.js
//
// Scans every tracked *.md file (via `git ls-files`, so ignored/untracked
// trees are skipped) and fails when a relative link target does not exist.
// External links (http/https/mailto), pure in-page anchors and links inside
// fenced code blocks are ignored. docs/archive/ is historical and not
// checked (its links were already stale when the docs were consolidated). Anchors (#section) are stripped before the
// file check; heading anchors are not verified.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const LINK = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

const ARCHIVE_PREFIX = 'docs/archive/';

function trackedMarkdown() {
    const out = execFileSync('git', ['ls-files', '*.md'], { cwd: ROOT, encoding: 'utf8' });
    return out.split('\n').filter((f) => f && !f.startsWith(ARCHIVE_PREFIX));
}

function brokenLinksIn(relFile) {
    const abs = path.join(ROOT, relFile);
    const lines = fs.readFileSync(abs, 'utf8').split('\n');
    const broken = [];
    let inFence = false;
    lines.forEach((line, index) => {
        if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return; }
        if (inFence) return;
        LINK.lastIndex = 0;
        let match;
        while ((match = LINK.exec(line)) !== null) {
            let target = match[1];
            if (/^(https?:|mailto:|tel:|#)/i.test(target)) continue;
            if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1);
            target = decodeURI(target.split('#')[0]);
            if (target === '') continue;
            const resolved = target.startsWith('/')
                ? path.join(ROOT, target)
                : path.join(path.dirname(abs), target);
            if (!fs.existsSync(resolved)) {
                broken.push({ line: index + 1, target: match[1] });
            }
        }
    });
    return broken;
}

function main() {
    const files = trackedMarkdown();
    const problems = [];
    for (const file of files) {
        for (const b of brokenLinksIn(file)) problems.push(`${file}:${b.line} -> ${b.target}`);
    }
    if (problems.length > 0) {
        console.error('Broken relative Markdown links:');
        for (const p of problems) console.error('  ' + p);
        process.exit(1);
    }
    console.log(`check-doc-links: ${files.length} Markdown files, no broken relative links.`);
}

if (require.main === module) main();
module.exports = { brokenLinksIn };
