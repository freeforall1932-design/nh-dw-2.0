#!/usr/bin/env node
'use strict';
// Tree drift guardrail for the Chrome/Firefox source duplication
// (see docs/plans/TREE_DEDUPLICATION_PLAN.md).
//
//   node tools/check-tree-drift.js           print the current drift report
//   node tools/check-tree-drift.js --check   fail if drift differs from the baseline
//
// The baseline (tree-drift-baseline.json, next to this script) records
// the known state: files that exist in both trees but differ, and files
// that exist in only one tree. --check fails when the live drift set
// differs from the baseline in either direction, so new divergence is
// a conscious, reviewed change (regenerate the baseline in the same
// commit: run with --write-baseline). It also runs
// `sync-shared.js --check` so committed shared copies cannot go stale.
//
// Normal intentional progress (extracting a shared module, reconciling
// a differing file) updates the baseline in the same commit.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CHROME = path.join(ROOT, 'NHDW_Extension_v3.0.0', 'src');
const FIREFOX = path.join(ROOT, 'NHDW_Firefox_v1.0.0', 'src');
const BASELINE_PATH = path.join(__dirname, 'tree-drift-baseline.json');

function treeIndex(dir) {
    const index = new Map();
    (function walk(current) {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile() && entry.name.endsWith('.ts')) {
                const rel = path.relative(dir, full).split(path.sep).join('/');
                index.set(rel, crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex'));
            }
        }
    })(dir);
    return index;
}

function computeDrift() {
    const chrome = treeIndex(CHROME);
    const firefox = treeIndex(FIREFOX);
    const differing = [];
    const onlyChrome = [];
    const onlyFirefox = [];
    let identical = 0;
    for (const rel of chrome.keys()) {
        if (!firefox.has(rel)) onlyChrome.push(rel);
        else if (firefox.get(rel) === chrome.get(rel)) identical++;
        else differing.push(rel);
    }
    for (const rel of firefox.keys()) {
        if (!chrome.has(rel)) onlyFirefox.push(rel);
    }
    return {
        identicalCount: identical,
        differing: differing.sort(),
        onlyChrome: onlyChrome.sort(),
        onlyFirefox: onlyFirefox.sort(),
    };
}

function diffSets(label, expected, actual) {
    const fresh = actual.filter((rel) => !expected.includes(rel));
    const gone = expected.filter((rel) => !actual.includes(rel));
    for (const rel of fresh) console.log('  NEW ' + label + ': ' + rel);
    for (const rel of gone) console.log('  GONE ' + label + ': ' + rel);
    return fresh.length + gone.length;
}

function main() {
    const check = process.argv.includes('--check');
    const writeBaseline = process.argv.includes('--write-baseline');
    const drift = computeDrift();

    console.log('tree drift: ' + drift.identicalCount + ' identical, ' +
        drift.differing.length + ' differing, ' + drift.onlyChrome.length +
        ' Chrome-only, ' + drift.onlyFirefox.length + ' Firefox-only');
    for (const rel of drift.differing) console.log('  differ: ' + rel);

    if (writeBaseline) {
        const baseline = {
            differing: drift.differing,
            onlyChrome: drift.onlyChrome,
            onlyFirefox: drift.onlyFirefox,
        };
        fs.writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2) + '\n');
        console.log('baseline written to ' + path.relative(ROOT, BASELINE_PATH));
        return;
    }

    if (!fs.existsSync(BASELINE_PATH)) {
        console.error('no baseline at ' + path.relative(ROOT, BASELINE_PATH) + ' (run with --write-baseline)');
        process.exit(1);
    }
    const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
    let problems = 0;
    problems += diffSets('differing', baseline.differing || [], drift.differing);
    problems += diffSets('onlyChrome', baseline.onlyChrome || [], drift.onlyChrome);
    problems += diffSets('onlyFirefox', baseline.onlyFirefox || [], drift.onlyFirefox);

    try {
        execFileSync(process.execPath, [path.join(__dirname, 'sync-shared.js'), '--check'], { stdio: 'inherit' });
    } catch (_) {
        problems++;
    }

    if (check && problems > 0) {
        console.error('check-tree-drift: ' + problems + ' drift problem(s) vs baseline (see docs/plans/TREE_DEDUPLICATION_PLAN.md)');
        process.exit(1);
    }
    if (check) console.log('check-tree-drift: drift matches baseline');
}

main();
