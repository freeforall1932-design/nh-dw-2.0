# Documentation index

Where every root-level document lives after the December 2026
consolidation. Status key: **maintained** (current, edit here) ·
**active plan** (describes intended future work) · **guide**
(how-to reference) · **archive** (historical, preserved via `git mv`;
do not edit — superseded material lives in `WORKLIST.md`).

## Root (maintained)

| File | Purpose | Status |
| --- | --- | --- |
| [`README.md`](README.md) | Project overview, features, build/test commands | maintained |
| [`WORKLIST.md`](WORKLIST.md) | Canonical open-work list | maintained |
| [`DEPENDENCY_MAINTENANCE.md`](DEPENDENCY_MAINTENANCE.md) | Dependency versions, audit policy, test counts | maintained |
| [`SECURITY.md`](SECURITY.md) | Captures-in-history decision and purge recipe | maintained |
| [`DOCS_INDEX.md`](DOCS_INDEX.md) | This index | maintained |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Setup, rules, what never to commit | maintained |
| [`NHDW_Extension_v3.0.0/README.md`](NHDW_Extension_v3.0.0/README.md) | Chrome tree: build, tests, library page | maintained |
| [`NHDW_Firefox_v1.0.0/README.md`](NHDW_Firefox_v1.0.0/README.md) | Firefox tree: build, tests, validator | maintained |
| [`NHDW_Firefox_v1.0.0/PORTING_AUDIT.md`](NHDW_Firefox_v1.0.0/PORTING_AUDIT.md) | What differs between the Chrome and Firefox trees | maintained |
| [`NHDW_Firefox_v1.0.0/FIREFOX_PARITY_PLAN.md`](NHDW_Firefox_v1.0.0/FIREFOX_PARITY_PLAN.md) | Firefox parity plan | active plan |

## `docs/plans/` (active plans)

| File | Purpose | Status |
| --- | --- | --- |
| [`docs/plans/INDEXER_PLAN.md`](docs/plans/INDEXER_PLAN.md) | Offline indexer design (index format, delta files, crawl) | active plan |
| [`docs/plans/LIBRARIAN_AND_MULTIROOT_PLAN.md`](docs/plans/LIBRARIAN_AND_MULTIROOT_PLAN.md) | Librarian / multi-root library design | active plan |
| [`docs/plans/UPSCALER_AND_SORTER_SLOTS_PLAN.md`](docs/plans/UPSCALER_AND_SORTER_SLOTS_PLAN.md) | Manga Upscale (5012) + Library Sorter (5013) slot wiring record | active plan |
| [`docs/plans/KOBOLDCPP_REMAINING_FOR_NHDW.md`](docs/plans/KOBOLDCPP_REMAINING_FOR_NHDW.md) | KoboldCpp re-read: everything still remaining for nh-dw, categorized | active plan |
| [`docs/plans/NEW_DOMAIN_PLANNING.md`](docs/plans/NEW_DOMAIN_PLANNING.md) | New-domain (server archive) planning and safety analysis | active plan |
| [`docs/plans/MULTISITE_V4_PLAN.md`](docs/plans/MULTISITE_V4_PLAN.md) | Multi-site expansion decision record | active plan |
| [`docs/plans/TAILSPACE_PLAN.md`](docs/plans/TAILSPACE_PLAN.md) | Tailspace adapter plan | active plan |
| [`docs/plans/UNIVERSAL_CHAPTER_TOOL.md`](docs/plans/UNIVERSAL_CHAPTER_TOOL.md) | Universal chapter collector design | active plan |
| [`docs/plans/ASSET_PLAN.md`](docs/plans/ASSET_PLAN.md) | Theme/asset layer plan | active plan |
| [`docs/plans/ADAPTER_WIRING_PLAN.md`](docs/plans/ADAPTER_WIRING_PLAN.md) | Site-adapter wiring plan | active plan |
| [`docs/plans/TREE_DEDUPLICATION_PLAN.md`](docs/plans/TREE_DEDUPLICATION_PLAN.md) | Chrome/Firefox deduplication phases and guardrails | active plan |

## `docs/guides/` (how-tos)

| File | Purpose | Status |
| --- | --- | --- |
| [`docs/guides/ARCHITECTURE.md`](docs/guides/ARCHITECTURE.md) | Components, message protocol, design rules | guide |
| [`docs/guides/CAPTURE_GUIDE.md`](docs/guides/CAPTURE_GUIDE.md) | Capturing site structure for adapters | guide |
| [`docs/guides/SITE_CAPTURE_GUIDE.md`](docs/guides/SITE_CAPTURE_GUIDE.md) | Site-capture walkthrough (used by `tools/test-capture-site-structure.js`) | guide |
| [`docs/guides/DATA_COLLECTION_GUIDE.md`](docs/guides/DATA_COLLECTION_GUIDE.md) | Manual website-capture/data-collection task, step by step | guide |

## `docs/archive/` (historical)

| File | Purpose | Status |
| --- | --- | --- |
| [`docs/archive/SESSION_HANDOFF.md`](docs/archive/SESSION_HANDOFF.md) | Session handoff notes (superseded by `WORKLIST.md`) | archive |
| [`docs/archive/IMPROVEMENT_BACKLOG.md`](docs/archive/IMPROVEMENT_BACKLOG.md) | Full historical improvement specs and session logs | archive |
| [`docs/archive/WORKLIST.md`](docs/archive/WORKLIST.md) | Previous worklist, replaced December 2026 | archive |
| [`docs/archive/DESIGN_REFERENCE.md`](docs/archive/DESIGN_REFERENCE.md) | Historical design reference | archive |
| [`docs/archive/CANDIDATE_SITES.md`](docs/archive/CANDIDATE_SITES.md) | Historical candidate-site notes | archive |
| [`docs/archive/EXTENSION_PARSER_RESEARCH.md`](docs/archive/EXTENSION_PARSER_RESEARCH.md) | Research on open-source Mihon/Keiyouski parsers per site | archive |
| [`docs/archive/FOLDER_NAMING_STUDY.md`](docs/archive/FOLDER_NAMING_STUDY.md) | Historical folder-naming study | archive |
| [`docs/archive/SITE_DOWNLOAD_CONTROL_EFFORT.md`](docs/archive/SITE_DOWNLOAD_CONTROL_EFFORT.md) | Historical nhentai-only download-control effort notes | archive |

Extension-local documents stay in their trees (e.g.
`NHDW_Extension_v3.0.0/ci/README.md`, `NHDW_Firefox_v1.0.0/README.md`,
`NHDW_Firefox_v1.0.0/PORTING_AUDIT.md`) and are not indexed here.
