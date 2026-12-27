# Library index tools — Route A

Build the offline library index ([INDEXER_PLAN.md](../../docs/plans/INDEXER_PLAN.md) §2).
`crawl.js` walks nhentai's **documented API v2** politely; `hitomi-crawl.js`
maps hitomi's per-gallery metadata; `delta.js` diffs two index files into an
updatable delta. All emit the `.jsonl` files the Library tab imports. Nothing
here scrapes HTML or bypasses anything: the nhentai API is the site's own
documented door (`old deprecated source code/NHENTAI_API_V2.md`), and the
hitomi endpoint (`ltn.gold-usergeneratedcontent.net/galleries/<id>.js`) is the
exact file the extension's own parser already reads.

## First run

```bash
node tools/indexer/crawl.js --tags            # tag dictionary (~6 requests)
node tools/indexer/crawl.js --all             # full catalog, newest first
node tools/indexer/crawl.js --finish --gz     # build indexes/nhentai.jsonl(.gz)
```

Then in the extension: **Library → Settings → Index file**.

## Keyed vs anonymous

A key (nhentai account settings → API keys) doubles the documented listing
rate limit (30/min vs 15/min). The client spaces requests from the documented
limits automatically; `--key KEY` or `NHENTAI_API_KEY` env. The key never
leaves your machine and is only sent as `Authorization: Key …` to the API.

## What walks are available

| Mode | What it walks |
| --- | --- |
| `--all` | The whole catalog, newest first (`/galleries`) |
| `--tag-id 17` | One tag, `sort=date` — the shape watches need (§6) |
| `--query "…"` | Any site query — the slicing tool for tags deeper than the listing cap (§8.5) |
| `--tags` | Refreshes the tag dictionary only |

## Resume, caps, honesty

* Every page is appended to `indexes/<job>.cards.jsonl` and state is saved
  **before** the next fetch. A 429, a Cloudflare challenge or a network
  failure exits with code 2 and a message; **rerun the same command** to
  continue. Rerunning never refetches a saved page.
* A 404 past page 1 is the listing-depth cap: the walk keeps what it has and
  tells you to slice deeper fills with `--query` (date-range syntax).
* `--finish` maps cards → §2 rows, **recounts** every tag from the rows, drops
  duplicate cards, and reports (in words) any tag id that was not in the
  dictionary. It never guesses.
* Offline checks: `node tools/indexer/test-crawl.js` (fake fetch, no network;
  round-trips the produced file through the extension's real importer when
  `NHDW_Extension_v3.0.0/build/test` exists).

## Scale honesty (§2/§10)

The catalog walk is thousands of pages: at the polite pace roughly **2–3 h
keyed, 5–6 h anonymous** for `--all` (per_page=100). Overnight job; the output
is one 50–100 MB file. `vanilla + english`-scale *downloads* remain a
separate, much heavier conversation (multi-TB) — the index is only metadata.

## Second source: hitomi (metadata)

```bash
node tools/indexer/hitomi-crawl.js --selftest                 # offline sanity pass
node tools/indexer/hitomi-crawl.js --ids ids.txt --out indexes/hitomi.jsonl.gz
node tools/indexer/hitomi-crawl.js --offline ./js-dumps --out indexes/hitomi.jsonl
```

`ids.txt` carries one hitomi gallery id per line (discovery is deliberately
out of scope: hitomi has no polite public listing API — ids come from you, and
the extension's queue/history already produce them). Each gallery is ONE fetch
of `ltn.gold-usergeneratedcontent.net/galleries/<id>.js` — the same payload
`extractHitomiGallery` parses — rate-limited to ~15/min. `--offline` instead
converts previously saved `.js` dumps. A 404 or junk payload is skipped WITH a
count, never fatal, never guessed into a row.

hitomi specifics: tags arrive as `name:namespace` strings — artist/group/
character/parody/language/tag map straight onto §2, hitomi's `female`/`male`
fold into the §2 tag namespace WITH the prefix kept (`female:big breasts`),
and `category`/`series` are dropped (no §2 namespace). hitomi has no
media_id, so the row's media_id slot carries the gallery id. **No thumbnail
URL is guessed** (hitomi covers need unverified gg.js math) — hitomi rows
render the placeholder card in Browse.

## Delta updates

```bash
node tools/indexer/delta.js indexes/nhentai-old.jsonl indexes/nhentai-new.jsonl indexes/nhentai-delta.jsonl.gz
```

Diffs two §2 files of the SAME site and emits a delta: only the rows that are
NEW or CHANGED (id, title, pages, uploaded, tags, thumb ext), plus a tag
dictionary LOCAL to the delta (ids 1..k; the importer remaps them). Import it
like any index file — Library → Settings → Index file — and it **merges into
the stored index of the same site** (insert-or-replace by id, base rows keep
their place, counts recomputed, unused tags dropped). A delta without a
stored base refuses with the reason; the merged result is a full file.

## Companion full-metadata export (`<root>/library/<site>.full.jsonl`)

`koboldcpp/library-app/librarian.py` reads `<site>.full.jsonl` for hybrid
search (exact `authors` / `genres` / `status` filters + `/v1/embeddings` text
vectors over `title` + `tags` + `description` + local VLM `thumb_path`).
Existing `<site>.jsonl` files are never altered; writes use stage-then-promote
(unique `*.tmp` per process → atomic rename). Source slugs in index headers must
be safe identifiers (letters, numbers, dots, underscores or hyphens; no leading dot); paths are refused.

```bash
# Convert every <site>.jsonl inside an nh-dw data root in place:
node tools/indexer/export-full.js --library-dir /path/to/data-root

# Convert one file (optionally enriching category/description from raw cards):
node tools/indexer/export-full.js --in indexes/nhentai.jsonl.gz --cards indexes/nhentai-all.cards.jsonl --out indexes/nhentai.full.jsonl

# Or emit directly alongside --finish / hitomi-crawl:
node tools/indexer/crawl.js --finish --job nhentai-all --full --gz
node tools/indexer/hitomi-crawl.js --ids ids.txt --out indexes/hitomi.jsonl --full
```

In the extension UI, **Library → Settings → Index import → Export librarian `.full.jsonl`**
writes `<site>.full.jsonl` into `<root>/library/` (and automatically refreshes
it on subsequent index imports / watch refreshes). Both `library.html` and
`export-full.js --library-dir` parse only primary `<site>.jsonl` catalogs and
skip companion `<site>.full.jsonl`, librarian-owned `<site>.vecs.jsonl`, and
`*.tmp` staging files.

