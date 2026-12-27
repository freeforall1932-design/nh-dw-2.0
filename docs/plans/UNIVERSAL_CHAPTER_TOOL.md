# Universal chapter collector (Chromium, experimental)

A user-driven way to save **one open chapter** or **a title's chapters** from a
normally accessible website as ordered image archives — without adding that
website to the extension's built-in site list, without `host_permissions`, and
without any mirror/batch resolver.

This is deliberately *not* "support for every website". It is a generic reader
that only works where the user can supply a working CSS selector and the site
serves ordinary HTML. Nothing has been validated against a live site yet.

## Where it lives

| Piece | Path |
|---|---|
| Panel tab button (`Chapters ↗`, opens a new tab) | `index.html`, `src/preview/preview.ts` |
| Collector page | `chapters.html`, `css/chapters.css`, `src/chapters/chapters.ts` |
| Injected probe (only after the user opens the tool) | `src/content/universalChapterProbe.ts` |
| Pure discovery/extraction helpers | `src/utils/universalChapter.ts` |
| Sequential archive executor | `src/utils/universalChapterBatch.ts` |
| Relay guard in the service worker | `src/background/background.ts` |
| Tests | `test/universal-chapter.test.js`, `scripts/e2e-universal.js`, `scripts/e2e-chapter-relay.js` |

## Workflow

1. Open the title (or a single chapter) in a tab.
2. Extension panel → **Chapters ↗**. A blank extension page opens bound to that tab.
3. **Find chapters**
   - *Add chapter URLs* takes one chapter URL per line (same site as the source
     tab) when you only want specific chapters, without scanning a title.
   - *Scan / add title page* collects links matching the given CSS selector.
   - Only links on the same HTTPS origin under the title's path are kept unless
     **Include links outside the title path** is enabled.
   - If the title list is paginated (many WordPress/manga themes are), navigate
     the source tab to the next list page and scan again. The tool never guesses
     hidden pages, sorts by number, or follows "related series".
   - *Use open chapter* records only the currently open chapter.
4. Tick exactly the chapters you want, then state the **order of the collected
   list** (oldest→newest, or newest→oldest for reversing a typical listing).
   The order is never inferred from labels.
5. **Inspect the selected readers** with a selector that matches only page
   images. Static chapter HTML is fetched and parsed as data; `src`, `data-src`,
   `data-lazy-src` and `data-original` are supported. If one element has
   different values in several attributes, the automatic mode refuses and asks
   for an explicit attribute instead of guessing full-size vs thumbnail.
   The chosen **page order** is then applied (see below) and the review shows the
   resolved order, e.g. `Chapter 1 — 7 image reference(s) · sorted by page links
   (differs from reader order — verify): #1 pics.example/…-mini.jpg, …`.
6. **Save**: pick a folder name and CBZ/ZIP, approve each discovered image host,
   tick the confirmation, and press the save button. One archive per chapter,
   named `001 - <label>.cbz` under the title folder, pages `001.jpg`, `002.png`…
   Hosts approved for this exact site are remembered (pre-ticked next time, still
   listed so any one can be unticked for a run), and chapters recorded as already
   saved are skipped — both on by default, both revocable in the same step.
7. **If something went wrong**: press **Run benchmark and save log** (step 04).
   It first presses this page's own controls and puts them back, then re-checks
   the open page read-only, and writes `nhdw-log-<timestamp>.txt` to your
   downloads. There is no guide to read: the log is the artifact.

## Page order when image names are meaningless

Reader-embedded galleries often use hashed file names, so sorting by file name
is worthless: Tailspace (checked only through its public page text) lists a
seven-page comic as `…/a1B2c3D4e5F6g7H8-mini.jpg` (illustrative placeholder), etc., with the page
number living in the link (`?page=1 … ?page=7`) and the caption (`page 1`).
The tool therefore offers three explicit strategies:

| Strategy | Signal | Refuses when |
|---|---|---|
| Reader order (default) | the order the reader/DOM lists them — for a top-down reader this *is* page 1, 2, 3… | never (nothing is reordered) |
| Page links | `data-page`/`data-index`/`data-number`, then `?page=N`/`?p=N`/`?pg=N` or a `/page-N/` path on the nearest enclosing link, then “page N” in `alt`/`title` | any page lacks a number, or two pages share one |
| File numbers | numeric groups of the final URL segment, compared numerically (`2` before `10` before `100`) | any name has no digits (hashes, word-only names), or two names collide |

The review line states which strategy ran, flags reordering that differs from the
reader order, and previews the first four resolved pages so a wrong guess is
visible before saving. Nothing is ever fuzzy-matched or silently re-sorted.

## Thumbnail-only readers (the explicit suffix rule)

Some readers list `…abc-mini.jpg` and only serve the full-size file at
`…abc.jpg`. Deriving one name from the other is a guess, so it never happens on its
own: type the tail in **Thumbnail suffix to remove from page URLs** (`-mini`,
`_thumb`, …) and the rule is applied to the whole chapter or not at all.

- Every page must carry the tail. One page without it refuses the chapter with a
  clear message instead of mixing thumbnails and full-size files.
- The derived URL must still be public HTTPS, must not collide with another page,
  and must still pass the signature and 128 px dimension checks when fetched.
- The review states what happened: `· full-size rule removed “-mini” from 7 URL(s)`,
  and the log records it. An invalid tail (no `-`/`_` separator, a pattern, a dot)
  is refused rather than interpreted.
- Empty field = off. Streaming scroll readers normally need nothing here.

## Remembered reader settings per site

Once a site works, **Remember these reader settings for this site** stores the
selector, image attribute, page order and suffix against that exact HTTPS origin
(max 50 sites, oldest evicted). The next scan on that site fills the panel in and
says so. The stored values are re-validated every time they are read, so a
hand-edited or outdated entry is ignored rather than used. A profile is not a
permission: it never approves an image host, never widens host access and never
injects anything by itself. **Forget this site's reader settings** removes it and
leaves the current field values alone.

## Readers whose page list is inside a script (MangaThemesia family)

Some WordPress manga themes (the MangaThemesia base, which sasangeyou inherits)
serve a chapter page with an empty reader container and keep the page list in a
base64 script:

```html
<script src="data:text/javascript;base64,dHNfcmVhZGVyLnJ1bih7…"></script>
```

`dHNfcmVhZGVyLnJ1bih7` decodes to `ts_reader.run({`, and the payload contains
`"images":["https://…", …]`. When the supplied selector matches **no** images, the
probe decodes that payload as text — it is never executed — keeps the site's own
order, drops anything that is not a public HTTPS URL, and the review says:

> Chapter 1 — 8 image reference(s) · read from the reader's own embedded page list

If the selector *does* match images, the script is ignored: a normal reader is
never second-guessed. This is what makes a whole title inspectable in one pass on
that site family; the reference behaviour comes from the open-source extension’s
parser (see [EXTENSION_PARSER_RESEARCH.md](../archive/EXTENSION_PARSER_RESEARCH.md)).

A site that encrypts its reader API (DoujinDesu does, with an hour-derived key) is
**not** handled this way on purpose — that would be reproducing a scraping
countermeasure. Use *Use open chapter* there: the site's own JavaScript has already
rendered the images in your tab.

## Next.js sites: page list in `__NEXT_DATA__` (mangak.io)

Sites built on the Next.js "pages" router render each chapter with its full,
ordered page list inside a JSON block, then build the visible reader from it in
the browser:

```html
<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"initialChapter":{"images":["https://…/1.webp", …]}}}, "page":"/[slug]/[chapter]", …}</script>
```

mangak.io (title `https://mangak.io/{slug}`, chapters `https://mangak.io/{slug}/chapter-N`)
is the motivating site; the layout was confirmed from the open-source
Keiyoushi (Apache-2.0) and Aidoku (MIT) parsers, used as factual reference only,
no code copied. Behaviour:

- **Fallback only, same rule as the reader script.** Consulted only when the
  selector matched no images *and* there is no MangaThemesia script. Known
  places are checked first (`initialChapter.images`, `chapter.images`,
  `…imageUrls`). Otherwise exactly one distinct `images`/`imageUrls`/`pageImages`
  list must exist, or nothing is used. Lists of cards (related titles) are
  never searched.
- **Parsed, never executed; all or nothing.** The block is `JSON.parse`d as text.
  Every entry must be a public HTTPS URL (relative entries resolve against the
  chapter). One bad entry rejects the whole list instead of leaving a gap.
- **Batch-friendly.** Fetched chapter HTML for the exact chapter URL carries
  the data, so a whole selection can be inspected without opening each chapter.
  The review says `read from the page's embedded Next.js data (__NEXT_DATA__)`.
- **Stale data in an open tab is refused.** Next.js switches pages without
  reloading and does **not** refresh `__NEXT_DATA__`. A tab opened on chapter 1,
  then clicked through to chapter 2, still carries chapter 1's list. *Use open
  chapter* therefore checks the data's route pattern and query against the tab
  URL segment by segment. On a mismatch it stops with *"Reload the chapter tab,
  then try again"* instead of saving the wrong pages.

mangak.io workflow: open the title page and wait for its chapter list to show.
Run **Scan / add title page** (the default filter accepts `/{slug}/chapter-N` links,
which sit inside the title path), pick chapters and **Inspect**. If the image
server refuses the page fetches, tick the referrer option below and run the
benchmark again.

## React Router sites: page data at `<path>.data` (Tailspace)

Sites built on React Router 7 "framework mode" (and Remix) serve every page's
loader data at the same path plus `.data` (`/` uses `/_root.data`), as
turbo-stream v2 text (`Content-Type: text/x-script`). The visible reader is
rendered from that data, so it is the site's own complete, ordered page list.
Code: `src/utils/routeData.ts` (shared, byte-identical in both trees).

- **Decoder.** `decodeTurboStream` follows the format react-router 7 bundles
  (turbo-stream v2, MIT; checked against the npm source, re-implemented):
  flat value array, `_<key>` objects, negative special values, D/U/B/R/Y/S/M/N/P/Z/E
  tags, later `P<id>:`/`E<id>:` lines, and react-router's plugin types. It is
  bounded (5 MiB, 250,000 values, depth 256), cycle-safe, and builds objects
  with no prototype, so page data cannot pollute `Object.prototype`. Text is
  parsed, never executed.
- **Generic fallback (any React Router site).** When the selector, the reader
  script and `__NEXT_DATA__` all find nothing *and* the page shows
  `window.__reactRouterContext`/`__remixContext`, the probe fetches the
  chapter's `.data` (same origin, query kept) and accepts exactly one distinct
  URL list under `images`/`imageUrls`/`pageImages`/`pages`. Card lists are not
  searched; anything ambiguous gives nothing.
- **Known-site recipes.** Some sites store page *tokens*, not URLs. A recipe is
  a few lines of reviewed code, not storage: which route holds a chapter, how to
  build the page URL, and how parts of a series link. It never grants or
  approves a host and never injects anything. The only recipe is Tailspace:
  - loader `routes/pages/comic/ComicPage` at `/c/<slug>.data?_routes=…` (the
    reader position `?page=N` is dropped);
  - `comic.pages[]` `{token, pageNumber, fileType}` → full size
    `https://pics.tailspace.com/comics/<id>/<token>.<fileType or jpg>`, sorted by
    `pageNumber`; one unexpected entry rejects the whole list;
  - `comic.numberOfPages` is the site's stated total, cross-checked in the
    review ("site's own page data disagrees with its stated total");
  - a series is a chain of comics (`previousComic`/`nextComic`).
  Sources: keiyoushi/extensions-source `src/en/tailspace` (Apache-2.0, added
  2026-11-01) and, independently, cofob/memesave-bot `scraper/src_tailspace.go`
  (no licence stated, facts only). No code copied.
- **Recipe first, reader second.** On a recipe site the page data is tried
  before the selector. If it fails (site changed, HTML instead of data), the
  normal reader paths run as before.
- **Whole series from any part.** *Scan / add title page* on any Tailspace
  comic walks the series links in both directions, one `.data` request per part
  with the usual pause (cap 200, loop-safe), and lists the parts oldest first.
  The order select is preset to *Oldest to newest*. Inspection reuses the
  decoded data, so it makes no second request per chapter.
- **Referrer.** Both reference projects send `Referer: https://tailspace.com/`
  for images. The tool still sends none unless you tick the opt-in below; after a
  Tailspace scan the status points at that box (it never ticks it).

Tailspace workflow: open any comic in a series (`https://tailspace.com/c/<name>`),
open the tool, **Scan / add title page**, select parts, **Inspect**, approve
`pics.tailspace.com`, save. If the pages fail, tick the referrer option and try
again. If they still fail, the image server probably sends no CORS headers for
extension-initiated reads, and the run log will say so.

**Find what others already know first.** `node tools/find-site-references.js
<domain>` searches GitHub for the domain and searches the known scraper
catalogs for the site name (two searches through the signed-in `gh` CLI).
Each hit is labelled reusable-with-attribution (Apache/MIT/Unlicense) or
facts-only (GPL). Tailspace had a Keiyoushi source the day after it was
recorded as "none".

## Opt-in referrer for page images

Some image servers only answer requests that carry the site as referrer. By
default the probe still fetches with `referrerPolicy: "no-referrer"`. The
checkbox **Send this site's address (origin only) as the referrer…** switches
**page-image** fetches (never the chapter HTML) to the browser's own
`"strict-origin"` policy. Chrome then sends the source tab's origin, e.g.
`https://mangak.io/`, which is the truthful value for a request made from that
tab. No header is written by this code, there is no `declarativeNetRequest`
rule, and HTTPS→HTTP downgrades send nothing. It is off by default, stored per
site in the reader profile (`sendReferrer`), and recorded in the batch and
benchmark log.

It does **not** relax CORS. A CDN that sends no CORS headers still fails, and
that is still by design.

## Top-down / scroll readers (random file names are fine)

A vertical reader lists every page as an image, so **page 1 is simply the first
image in document order** — no file name is involved. That is the default
`Reader order` strategy, and it is why random hashes (Tailspace, DoujinDesu) are
not a problem *when the reader is top-down*.

Two helpers make that reliable:

- **Advertised page count.** The tool reads a total the reader states
  (`data-total-pages`, `data-page-count`, `data-pages`, or visible counters such
  as `3 / 57`, `Page 3 of 57`, `57 pages`) from live or fetched HTML. If the
  number of images found differs, the review shows a warning with
  `found 2 of 3`; nothing is silently reordered or dropped. Ambiguous or
  conflicting totals are ignored rather than guessed.
- **`Load all pages (top-down)`.** Lazy readers only materialize images near the
  viewport. With one chapter open via *Use open chapter*, this scrolls the source
  tab from top to bottom (bounded: ≤ 80 steps, ~120 ms each, stops when the page
  height stops growing, restores your scroll position, aborts on Cancel) so the
  rest of the pages exist in the DOM. Then press *Inspect*.

For readers that only build images after their own scripts run (an obfuscated
API, for instance), *Use open chapter* is the only path — the page has already
decoded its URLs by the time the tool reads them. Static-HTML inspection finds
nothing there. That means such a site is currently **one chapter at a time**;
batch-opening chapters sequentially is on the worklist, not implemented.

## Partial chapters (your "download all instead of nothing")

`Keep incomplete chapters` (on by default) changes only what a *recoverable*
page failure does:

- pages that already arrived are written as
  `001 - <label> (incomplete 4 of 12 pages).cbz`, and the run summary lists
  `1 incomplete: <label> (4 of 12)`;
- if the failure happened on the first page (nothing usable), that chapter is
  reported as `failed` and the **rest of the batch still runs**;
- with the option off, the chapter is simply reported as `failed` — no partial
  file. Either way a failing chapter no longer discards the other chapters;
- **throttling (429), access denial (401/403) and your Cancel are never
  salvaged** — they stop the run immediately, because a truncated file there
  would mean hammering a site that asked you to stop.

## Guarantees and safety properties (what the tests cover)

- **Opt-in only.** `activeTab` + `chrome.scripting`; the probe is injected only
  when the user opens the tool. There is no wildcard host permission, no
  content-script registration for it, and no network request at extension load.
- **Public HTTPS only.** URLs with credentials, a port, a fragment, IP literals,
  `localhost`/`.local` names or non-HTTPS schemes are rejected.
- **Explicit membership.** Same-origin + same title path by default; outside
  paths require a checkbox. Document order is preserved; duplicates are removed
  only by URL, and the cap reports truncation instead of pretending the list is
  complete.
- **No silent page loss.** Every matched element must be an `<img>` with exactly
  one usable URL; a missing or ambiguous one fails the whole chapter.
- **Data parsing, not page execution.** React Router `.data` text is decoded by
  a bounded, prototype-free parser, never evaluated. Fetched chapter HTML is parsed by
  `htmlparser2`/`css-select` (no `DOMParser`, no detached `<img>`, no script
  execution), so no subresource is requested before the host approval step.
- **Bounded and fail-closed.** Redirects (`redirect: "error"`), 429 and
  401/403 stop the run; there is no retry, mirror switch or challenge bypass.
  HTML is capped at 5 MB, a page at 12 MB, a chapter at 128 MB, a chapter list at
  200 entries and 500 images; reads are streamed and checked, not trusted from
  `Content-Length`.
- **Real image bytes.** JPEG/PNG/GIF/WebP/AVIF signatures are checked in the
  probe, and again in the archive builder against the declared extension.
- **Strict save completion.** The page hands its `blob:` URL to the worker's
  existing tracked download path and waits for `state === "complete"`; a merely
  created download, an interruption, a timeout or an unavailable tracker fails
  that chapter. `scripts/e2e-chapter-relay.js` proves the relay accepts only
  this extension page, only `blob:` artifacts, and only with strict completion.
- **No silent truncation.** A full chapter is written only after every page
  succeeded; a partial archive is always named `(incomplete X of Y pages)` and
  reported, and later chapters are still attempted. Throttling is polite: one
  page request at a time with a short pause between them, plus a pause between
  chapter inspections.
- **Cancel** aborts the in-flight fetch, stops the loop and cancels the current
  browser download.

## Decisions and their trade-offs

**“Remember approved hosts per site” — implemented, on by default.** Before
saving, the tool lists every image host it would contact and you tick each one.
The choice is stored per **exact HTTPS origin** (max 30 hosts per origin) and
pre-ticked on the next inspection of that same site; every host is still listed
with a *(remembered)* marker, so it can be unticked for one run, and *Forget
remembered hosts* clears the site. Trade-off, as accepted: a host that later
re-points at something else would not be asked about again — which is why the
list stays visible and revocable rather than becoming invisible.

**Skipping chapters already saved.** A chapter is recorded (bounded: 500 per
title, 100 titles, oldest evicted) only when the browser confirmed the archive
**complete**, keyed by its exact URL. Salvaged/partial archives are deliberately
not recorded, so they are retried rather than silently skipped. Skipped chapters
stay visible in the review with their page counts; *Forget saved chapters for
this title* clears one title.

**Log and benchmark.** Two diagnostics were added rather than relying on the
browser console, which is gone after a reload. The log redacts on the way in
(query/fragment dropped, cookie/token/body keys dropped, base64 and `data:`
payloads replaced), keeps 500 entries in `chrome.storage.local`, and exports as a
text file. The benchmark runs the same read-only checks from whatever page the
source tab is on; its only network request is one page image **from a host you
already approved for that site**, plus a twenty-step scroll that restores the
position. Nothing it does can approve a host or start a download.

**`ComicInfo.xml`** — the file comic readers (Komga, Kavita, CDisplayEx, YACReader)
read from inside a CBZ. Without it a chapter shows as an unnamed grey box; with
it the reader shows the series and chapter. This tool writes only what it truly
knows:

| Field | Source | Why |
|---|---|---|
| `Series` | the title folder you typed | groups chapters of one title |
| `Title` | the chapter label | what the reader shows per file |
| `Number` | first number in the label (`36.10`) | correct sort order in a library |
| `PageCount` | pages actually written | a short file is visible as short |
| `Notes` | only for a salvaged archive | records “Incomplete archive: 4 of 12 pages” |

It does **not** write Writer, Artist, Genre, Summary, LanguageISO or Manga —
the tool has no trustworthy source for them, and a wrong value is worse than an
empty one. If you want author/genre, those must come from the site page, which
is a separate (adapter) job.

**Retry** — enabled by default: two extra attempts with 400 ms and 1200 ms waits,
only for transport/timeout/server errors. Throttling, access denial, Cancel, a
changed tab, an unapproved host and a stale inspection are never retried.

## Known gaps

A full audit (memory, retry, resume, CBZ metadata, inner-scroll containers,
iframes, tiny images, host approvals, release hygiene) is recorded in
[WORKLIST.md](../../WORKLIST.md#audit-2026-10-30--gaps-found-now-not-previously-recorded),
together with the sanitized evidence and decisions still needed. Closed since:
tiny/placeholder images, inner-scroll containers, remembered hosts, resume, the
log and the benchmark.

Still open, in order of what unblocks most:

- **A real-browser run** — nothing in the chapter tool has been exercised
  against a live site. Press **Run benchmark and save log**, which also exercises
  the page's own controls (`uiSelfTest.ts`), and keep the file.
- **Per-site captures** ([DATA_COLLECTION_GUIDE.md](../guides/DATA_COLLECTION_GUIDE.md)) —
  the owner's manual extraction task: setup, chapter-list capture, reader
  capture, six questions per reader, per-site walkthrough. Without one, every site
  runs on the generic selector defaults.
- **Iframes** — the probe injects in the main frame only; an embedded reader is
  invisible. Decide `allFrames` support and how the review names the frame.
- **Server picker** — sites that switch between "Server 1/2/3" still cannot have
  the server chosen explicitly.
- **Memory on very long chapters** — every page crosses the message channel as
  base64 and JSZip holds the whole chapter; `streamingZip.ts`/OPFS exists for the
  gallery path but is not reused here.
- **Click-to-select picker** — the last usability item; still requires a
  hand-written CSS selector.
- **Release hygiene** — version bump. The Firefox tree has carried the tool
  since the 2026-11-24 catch-up (1.7.0); there, Chapters ↗ opens
  `chapters.html?tab=<source tab>` because Firefox has no side panel.

The dropped "use the site's own Download control" idea is archived in
[SITE_DOWNLOAD_CONTROL_EFFORT.md](../archive/SITE_DOWNLOAD_CONTROL_EFFORT.md); do not
re-propose it without a sanitized anchor capture *and* a new owner decision.

## Limits (do not overstate this feature)

- **No live validation.** Everything above is synthetic (jsdom, `Response`
  streams, a bundled VM run against stubbed sites). No real website, real
  Chromium, real extension load or real media was exercised. The `Chapters ↗`
  button and the new page have not been clicked in a browser.
- **Selector authoring is the user's job.** Sites whose reader is built by
  JavaScript after load cannot be read from static HTML; "Use open chapter"
  inspects the rendered page instead, one chapter at a time.
- **Cross-origin images need CORS.** The probe fetches images with
  `credentials: "same-origin"`. By default no referrer is sent. With the
  per-site opt-in, the browser's own `strict-origin` referrer is sent (see
  above). A CDN that does not send CORS headers will fail, by design: there is
  no cookie or header forgery.
- **No site-provided batch.** This route deliberately ignores batch links,
  mirror/file hosts and shorteners. The existing offline
  [`chapterPlan.ts`](../../NHDW_Extension_v3.0.0/src/utils/chapterPlan.ts) still says a
  usable same-title batch has priority; that preference is stated in the UI but
  not automated here.
- **No download history, and metadata is minimal.** Nothing is written to the
  extension's download history. What *is* stored locally: remembered hosts per
  origin, saved-chapter records (file name, page count, timestamp — never page
  bytes) and the redacted log. Chapter numbering comes from the supplied order,
  not from the site. A salvaged chapter is a genuinely short archive — the marker
  in its name and `ComicInfo` is the only thing distinguishing it from a complete
  one, and it is never recorded as saved.
- **No live-browser validation yet.** The benchmark and log have only run in the
  bundled VM harness; the first real run is the next step and its log is the
  artifact to send back.
- **Firefox: ported offline only (2026-11-24, 1.7.0).** Same code plus the
  source-tab binding above; its e2e (`e2e-universal`, `e2e-chapter-relay`,
  popup phase 18) is green, but it has never run in a real Firefox.
- **Content responsibility stays with the user.** The tool has no age or
  entitlement check and cannot grant access. Only save material you can
  normally access and may lawfully download. It does not bypass logins, paywalls,
  Premium chapters, Cloudflare or rate limits.

## Verification

- `test/universal-chapter.test.js` — URL policy, discovery, truncation, image
  extraction/ambiguity, static HTML parsing, signatures, stream bounds,
  429/403 handling, all three page-order strategies (including Tailspace-style
  hashed names and duplicate/missing page numbers), advertised page-count
  detection in both DOM and fetched HTML, the bounded scroll sweep, salvage vs
  strict failures, fatal-code handling and cancellation.
- `scripts/e2e-universal.js` — the built `chapters.js` + built probe in a VM
  with a synthetic site, asserting: scan makes no fetches; inspection fetches
  only selected chapter HTML; the save gate blocks unapproved hosts; ZIPs contain
  the exact ordered bytes; an interrupted browser download is reported as
  `Stopped after 0 completed archive(s)`.
- `test/next-data-reader.test.js` — `__NEXT_DATA__` extraction: known and
  unknown layouts, ambiguity refusal, all-or-nothing URL policy, no execution,
  stale-data detection (route pattern, dynamic and catch-all segments), and the
  `sendReferrer` profile field (default off, legacy profiles read as off).
- `scripts/e2e-universal.js` also covers a mangak-style chapter with no `<img>`
  in its HTML: the page list comes from `__NEXT_DATA__`, the archive holds the
  exact ordered bytes, image fetches use `strict-origin` only when opted in
  while HTML stays `no-referrer`, and the log records both.
- `test/route-data.test.js` — the turbo-stream decoder against official encoder
  output (`test/fixtures/tailspace/`, synthetic data, reproducible with
  `generate.js`): shared references, deferred lines, maps, dates, holes,
  cycles, plugin types, no prototype pollution, refusal of non-stream input and
  the value cap. Also `.data` URL building, the generic finder's ambiguity
  rules, and the Tailspace recipe (exact origin, slugs with spaces, page order,
  default jpg, whole-list refusal, stated total, series walk with loop,
  break and cap).
- `scripts/e2e-route-data.js` — built page + probe against a synthetic
  `tailspace.com` tab. Scanning part 2 lists all 3 parts oldest first from 3
  `.data` requests, without the reader's `?page=1`. Inspection makes no further
  request. The 2-of-3 mismatch is flagged without scrolling advice, and only
  `pics.tailspace.com` is offered for approval. It saves 3 ordered CBZ files
  (jpg/png/webp) and never fetches the gallery `-mini` thumbnails. When the site
  answers HTML instead of data, it falls back to the ordinary link scan.
  `e2e-universal.js` adds the generic fallback on an unknown React Router reader.
- `scripts/e2e-chapter-relay.js` — the worker relay trust boundary.
- `test/chapter-support.test.js` — the supporting pieces on their own, including
  the self-test plan (never drives a button, skips review-wiping controls when a
  review exists, alternative-option and marker selection, failure formatting): image
  header parsing (PNG/GIF/WebP/JPEG, AVIF accepted with unknown dimensions), the
  128 px gate and its error codes, scroll-target selection, per-origin host
  approvals (exact origin only, cap, forget), saved-chapter records
  (partition/record/forget, caps, partial archives never recorded) and the log
  (redaction of query strings, cookies, tokens, base64 and `data:` payloads,
  entry cap, formatted output).
- `test/manifest.test.js`, `test/package-chrome.test.js` — no broad host access,
  no auto-injection, CSP-safe page, files present in the generated package.
