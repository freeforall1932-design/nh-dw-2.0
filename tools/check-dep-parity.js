#!/usr/bin/env node
'use strict';
// Guardrail for Chrome/Firefox dependency drift (see WORKLIST review finding
// "Chrome/Firefox duplication is causing real divergence").
//
//   node tools/check-dep-parity.js
//
// Fails when a package that appears in both trees' `dependencies` or
// `devDependencies` pins a different semver range. Packages that exist in
// only one tree are reported but allowed (Firefox-only web-ext tooling, etc.).
// Runtime-only divergence is treated as an error, dev divergence as well,
// because a stale dev range in one tree hides test-only regressions.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TREES = ['NHDW_Extension_v3.0.0', 'NHDW_Firefox_v1.0.0'];

function load(tree) {
    return JSON.parse(fs.readFileSync(path.join(ROOT, tree, 'package.json'), 'utf8'));
}

function check() {
    const [a, b] = TREES.map(load);
    const problems = [];
    const onlyOne = [];
    for (const section of ['dependencies', 'devDependencies']) {
        const left = a[section] || {};
        const right = b[section] || {};
        const names = new Set([...Object.keys(left), ...Object.keys(right)]);
        for (const name of [...names].sort()) {
            const inL = name in left, inR = name in right;
            if (inL && inR) {
                if (left[name] !== right[name]) {
                    problems.push(`${section}: ${name} is "${left[name]}" in ${TREES[0]} but "${right[name]}" in ${TREES[1]}`);
                }
            } else {
                onlyOne.push(`${section}: ${name} (${inL ? TREES[0] : TREES[1]} only)`);
            }
        }
    }
    return { problems, onlyOne };
}

function main() {
    const { problems, onlyOne } = check();
    if (onlyOne.length) {
        console.log('Packages present in only one tree (allowed):');
        for (const line of onlyOne) console.log('  ' + line);
    }
    if (problems.length) {
        console.error('Dependency ranges diverge between trees:');
        for (const line of problems) console.error('  ' + line);
        process.exit(1);
    }
    console.log('check-dep-parity: shared dependency ranges match.');
}

if (require.main === module) main();
module.exports = { check };
