// DOM regression tests for library.html + js/library.js:
//   1. Navigation rail switching (#rail button[data-section] and #hash landing)
//      actually toggles #libraryContent > section[data-name] visibility.
//   2. Browse's #showMore button hides when results fit inside WINDOW_STEP
//      (200) and appears when results exceed WINDOW_STEP, revealing the rest
//      on click.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { JSDOM } = require("jsdom");

const root = path.join(__dirname, "..");
const pageHtml = fs.readFileSync(path.join(root, "library.html"), "utf8");

function makeOpfsStub(filesByDir = {}) {
    function makeDir(name) {
        const map = new Map(Object.entries(filesByDir[name] || {}));
        return {
            async *keys() {
                for (const key of map.keys()) yield key;
            },
            async getFileHandle(fileName, opts) {
                if (!map.has(fileName)) {
                    if (opts && opts.create) map.set(fileName, "");
                    else throw new Error("NotFoundError: " + fileName);
                }
                return {
                    async getFile() {
                        const content = map.get(fileName) || "";
                        return {
                            size: Buffer.byteLength(content, "utf8"),
                            async text() { return content; }
                        };
                    },
                    async createWritable() {
                        let next = "";
                        return {
                            async write(chunk) { next = String(chunk); },
                            async close() { map.set(fileName, next); }
                        };
                    }
                };
            },
            async removeEntry(fileName) {
                map.delete(fileName);
            }
        };
    }
    const dirs = new Map();
    return {
        async getDirectory() {
            return {
                async getDirectoryHandle(name, opts) {
                    if (!dirs.has(name)) {
                        if (opts && opts.create === false && !filesByDir[name]) {
                            throw new Error("NotFoundError: " + name);
                        }
                        dirs.set(name, makeDir(name));
                    }
                    return dirs.get(name);
                }
            };
        },
        async estimate() {
            return { usage: 1024, quota: 1024 * 1024 };
        }
    };
}

async function flushAsync(turns = 8) {
    for (let i = 0; i < turns; i++) {
        await new Promise((resolve) => setImmediate(resolve));
    }
}

async function bootLibrary({ hash = "", libraryFiles = {} } = {}) {
    const bundleCode = fs.readFileSync(path.join(root, "js", "library.js"), "utf8");
    const dom = new JSDOM(pageHtml, {
        url: "chrome-extension://fixture/library.html" + hash,
        runScripts: "outside-only"
    });
    const win = dom.window;

    Object.defineProperty(win.navigator, "storage", {
        configurable: true,
        value: makeOpfsStub({ library: libraryFiles })
    });

    win.chrome = {
        storage: {
            local: {
                get(defaults, cb) {
                    const out = typeof defaults === "object" && defaults !== null ? Object.assign({}, defaults) : {};
                    cb(out);
                },
                set(_items, cb) { if (cb) cb(); }
            },
            sync: {
                get(defaults, cb) {
                    const out = typeof defaults === "object" && defaults !== null ? Object.assign({}, defaults) : {};
                    cb(out);
                },
                set(_items, cb) { if (cb) cb(); }
            },
            onChanged: {
                addListener() {}
            }
        },
        runtime: {
            lastError: null,
            sendMessage(msg, cb) {
                if (!cb) return;
                if (msg && msg.action === "bookmarkGetState") {
                    cb({ state: { version: 1, items: [], lastJob: null } });
                    return;
                }
                cb({ ok: true });
            },
            onMessage: {
                addListener() {}
            }
        },
        permissions: {
            contains(_query, cb) { cb(true); }
        }
    };

    vm.runInContext(bundleCode, dom.getInternalVMContext());
    await flushAsync();
    return dom;
}

function buildLargeIndexJsonl(rowCount) {
    const lines = [
        JSON.stringify({
            _meta: {
                schema: 1,
                site: "nhentai",
                exported: "2026-12-03",
                count: rowCount,
                tagCount: 2
            }
        }),
        JSON.stringify({ _t: 1, id: 1, ns: "language", n: "english", c: rowCount }),
        JSON.stringify({ _t: 1, id: 2, ns: "tag", n: "wholesome", c: rowCount })
    ];
    for (let i = 1; i <= rowCount; i++) {
        lines.push(JSON.stringify([
            String(100000 + i),
            "200" + i,
            "Sample Title " + i,
            24,
            1700000000 + i,
            [1, 2],
            "jpg"
        ]));
    }
    return lines.join("\n") + "\n";
}

describe("library.html UI wiring (rail navigation + Browse #showMore)", () => {
    it("switches visible sections when clicking rail buttons and when opening #queue directly", async () => {
        const dom = await bootLibrary();
        const doc = dom.window.document;

        const visibleNames = () => Array.from(doc.querySelectorAll("#libraryContent > section[data-name]"))
            .filter((sec) => !sec.hidden)
            .map((sec) => sec.getAttribute("data-name"));

        assert.deepStrictEqual(visibleNames(), ["browse"]);

        for (const section of ["bookmarks", "history", "queue", "settings", "browse"]) {
            const btn = doc.querySelector(`#rail button[data-section="${section}"]`);
            assert.ok(btn, "missing rail button for " + section);
            btn.click();
            assert.deepStrictEqual(
                visibleNames(),
                [section],
                `clicking rail "${section}" should leave only section[data-name="${section}"] visible`
            );
            assert.strictEqual(btn.getAttribute("aria-current"), "page");
        }

        const hashDom = await bootLibrary({ hash: "#queue" });
        const hashVisible = Array.from(hashDom.window.document.querySelectorAll("#libraryContent > section[data-name]"))
            .filter((sec) => !sec.hidden)
            .map((sec) => sec.getAttribute("data-name"));
        assert.deepStrictEqual(hashVisible, ["queue"], "opening library.html#queue must reveal the Queue section");
    });

    it("hides #showMore when results fit in one window and paginates when results exceed 200", async () => {
        // 1) Bundled sample index (18 rows <= 200): #showMore must be hidden.
        const smallDom = await bootLibrary();
        const smallDoc = smallDom.window.document;
        const smallMore = smallDoc.getElementById("showMore");
        assert.strictEqual(smallDoc.querySelectorAll("#results .card").length, 18);
        assert.strictEqual(smallMore.hidden, true, "#showMore must be hidden when all 18 rows are already shown");

        // 2) Imported 205-row index (> 200): #showMore must be visible ("Show 5 more"),
        //    reveal the remaining 5 cards when clicked, and then hide itself.
        const largeDom = await bootLibrary({
            libraryFiles: { "nhentai.jsonl": buildLargeIndexJsonl(205) }
        });
        const largeDoc = largeDom.window.document;
        const largeMore = largeDoc.getElementById("showMore");
        assert.strictEqual(largeDoc.querySelectorAll("#results .card").length, 200);
        assert.strictEqual(largeMore.hidden, false, "#showMore must be visible when 205 > 200 rows match");
        assert.strictEqual(largeMore.textContent, "Show 5 more");

        largeMore.click();
        assert.strictEqual(largeDoc.querySelectorAll("#results .card").length, 205);
        assert.strictEqual(largeMore.hidden, true, "#showMore must hide once all 205 rows are displayed");
    });
});
