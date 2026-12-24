#!/usr/bin/env node
'use strict';
// Copy-sync for shared sources (see docs/plans/TREE_DEDUPLICATION_PLAN.md).
//
// `shared/src/**` at the repo root is the single source of truth for
// modules consumed by both extension trees. Each enabled tree carries a
// committed copy under `<tree>/src/shared/**`, kept byte-identical by
// this script. Committed copies (rather than cross-tree imports) keep
// each tree buildable/testable standalone: webpack, ts-loader and the
// tsconfig.test compiles all stay inside the tree.
//
//   node tools/sync-shared.js           copy shared/src into enabled trees
//   node tools/sync-shared.js --check   fail if any enabled copy is stale
//
// Chrome consumes shared code first (phase 1). Firefox joins by flipping
// its `enabled` flag after its imports are rewired to `../shared/...`
// (phase 4) — until then its own copies under src/utils remain untouched.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SHARED_SRC = path.join(ROOT, 'shared', 'src');

const TREES = [
    { dir: 'NHDW_Extension_v3.0.0', enabled: true },
    { dir: 'NHDW_Firefox_v1.0.0', enabled: false }, // phase 2+: enable when rewired
];

function collectFiles(dir, base, out) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) collectFiles(full, base, out);
        else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(path.relative(base, full));
    }
    return out.sort();
}

function main() {
    const check = process.argv.includes('--check');
    const files = collectFiles(SHARED_SRC, SHARED_SRC, []);
    let problems = 0;
    let copied = 0;

    for (const tree of TREES) {
        if (!tree.enabled) {
            console.log('skip ' + tree.dir + ' (shared consumption not enabled yet)');
            continue;
        }
        const destRoot = path.join(ROOT, tree.dir, 'src', 'shared');
        const wanted = new Set(files);

        for (const rel of files) {
            const from = path.join(SHARED_SRC, rel);
            const to = path.join(destRoot, rel);
            const source = fs.readFileSync(from);
            const current = fs.existsSync(to) ? fs.readFileSync(to) : null;
            if (current && current.equals(source)) continue;
            if (check) {
                console.log('STALE ' + tree.dir + '/src/shared/' + rel);
                problems++;
            } else {
                fs.mkdirSync(path.dirname(to), { recursive: true });
                fs.writeFileSync(to, source);
                copied++;
                console.log('synced ' + tree.dir + '/src/shared/' + rel);
            }
        }

        if (fs.existsSync(destRoot)) {
            for (const rel of collectFiles(destRoot, destRoot, [])) {
                if (wanted.has(rel)) continue;
                if (check) {
                    console.log('ORPHAN ' + tree.dir + '/src/shared/' + rel + ' (not in shared/src)');
                    problems++;
                } else {
                    fs.unlinkSync(path.join(destRoot, rel));
                    console.log('removed orphan ' + tree.dir + '/src/shared/' + rel);
                }
            }
        }
    }

    if (check) {
        if (problems > 0) {
            console.error('sync-shared --check: ' + problems + ' stale/orphan cop' + (problems === 1 ? 'y' : 'ies'));
            process.exit(1);
        }
        console.log('sync-shared --check: all enabled copies match shared/src/');
    } else {
        console.log('sync-shared: ' + copied + ' file(s) updated');
    }
}

main();
