// Sorter taxonomy chips (koboldcpp `library-app/NHDW_WIRING.md` §3.4c).
//
// A sorted picture folder carries the same per-bucket chips in two places:
// `<out>/taxonomy.json` (written by every `sorter.py media` run:
// `{version, mode, default_bucket, buckets: [{bucket, priority, description,
// catch_all, tags[]}]}`) and one sidecar per picture (`{bucket, bucket_tags,
// tags}`). The slot's `GET /api/rules` publishes the equivalent taxonomy in
// force as rules specs (`{buckets: [{name, description, tags?, any/all/none}]}`).
//
// Tags are chips, never match conditions (§3.4c): they describe where the
// sorter filed pictures; renaming or grouping them must not change sorting.
// These helpers only normalize those payloads into one chip shape — every
// function is tolerant of missing/garbled input (empty list, never a throw),
// so the Browse bar simply stays empty until an operator-host sorted folder
// (via the slot's rules) actually provides a taxonomy.

export interface TaxonomyChip {
    bucket: string;
    description: string;
    /** Display tags as published (original case); matching lowercases. */
    tags: string[];
    catchAll: boolean;
    priority: number;
}

function cleanStrings(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const entry of value) {
        if (typeof entry === "string" && entry.trim()) out.push(entry.trim());
    }
    return out;
}

function dedupe(values: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const value of values) {
        const key = value.toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(value);
    }
    return out;
}

/**
 * Mirror of the slot rules `_terms()`: a term spec is a bare string, a list
 * of strings, or a `{namespace: value | [values]}` object. Namespaced terms
 * become `namespace:value`; unknown namespaces degrade to the bare value.
 * `NAMESPACES` on the slot side is the tag-namespace set; nh-dw mirrors the
 * common ones and treats anything else as a bare value (chips only).
 */
const KNOWN_NAMESPACES = new Set([
    "tag", "tags", "genre", "artist", "author", "group", "language", "type", "character", "parody", "series",
]);

export function flattenRuleTerms(spec: unknown): string[] {
    if (typeof spec === "string") return spec.trim() ? [spec.trim()] : [];
    if (Array.isArray(spec)) {
        return spec.filter((value): value is string => typeof value === "string" && !!value.trim()).map((value) => value.trim());
    }
    if (spec && typeof spec === "object") {
        const out: string[] = [];
        for (const [key, values] of Object.entries(spec as Record<string, unknown>)) {
            const list = Array.isArray(values) ? values : [values];
            const ns = key.trim().toLowerCase().replace(/ /g, "");
            for (const value of list) {
                if (typeof value !== "string" || !value.trim()) continue;
                out.push(KNOWN_NAMESPACES.has(ns) ? ns + ":" + value.trim() : value.trim());
            }
        }
        return out;
    }
    return [];
}

/** The value half of a possibly namespaced term (`tag:vanilla` → `vanilla`). */
export function termValue(term: string): string {
    const idx = term.lastIndexOf(":");
    return (idx >= 0 && idx < term.length - 1 ? term.slice(idx + 1) : term).trim();
}

/**
 * Mirror of the slot's `bucket_tags()`: explicit `tags: [...]` wins;
 * otherwise the chips are the value half of the bucket's any/all terms plus
 * the bucket name itself, lowercased and de-duplicated in order.
 */
export function bucketChipTags(bucketName: string, spec: Record<string, unknown> = {}): string[] {
    const explicit = cleanStrings(spec.tags);
    if (explicit.length) return dedupe(explicit.map((tag) => tag.toLowerCase()));
    const raw: string[] = [];
    for (const term of [...flattenRuleTerms(spec.any), ...flattenRuleTerms(spec.all)]) {
        raw.push(termValue(term).toLowerCase());
    }
    if (bucketName) raw.push(bucketName.toLowerCase());
    return dedupe(raw);
}

function toChip(bucket: string, description: unknown, tags: string[], catchAll: unknown, priority: unknown): TaxonomyChip | null {
    const name = typeof bucket === "string" ? bucket.trim() : "";
    if (!name) return null;
    return {
        bucket: name,
        description: typeof description === "string" ? description : "",
        tags: dedupe(tags),
        catchAll: catchAll === true,
        priority: typeof priority === "number" && Number.isFinite(priority) ? priority : 0,
    };
}

/** Normalize a `taxonomy.json` payload (§3.4c) into chips. Invalid → []. */
export function normalizeTaxonomy(raw: unknown): TaxonomyChip[] {
    if (!raw || typeof raw !== "object") return [];
    const buckets = (raw as Record<string, unknown>).buckets;
    if (!Array.isArray(buckets)) return [];
    const out: TaxonomyChip[] = [];
    for (const entry of buckets) {
        if (!entry || typeof entry !== "object") continue;
        const record = entry as Record<string, unknown>;
        const name = typeof record.bucket === "string" ? record.bucket : record.name;
        const chip = toChip(
            typeof name === "string" ? name : "",
            record.description,
            cleanStrings(record.tags),
            record.catch_all,
            record.priority,
        );
        if (chip) out.push(chip);
    }
    return mergeTaxonomyChips(out);
}

/** Normalized rules bucket as returned by `fetchSorterRules` (sorterEndpoint). */
export interface RulesSpecBucket {
    name: string;
    description: string;
    priority: number;
    /** Explicit `tags: [...]` from the slot spec (empty when absent). */
    explicitTags: string[];
    /** Flattened `any` / `all` terms (see `flattenRuleTerms`). */
    anyTerms: string[];
    allTerms: string[];
}

/**
 * Chips from one normalized sorter rules spec (see `fetchSorterRules`),
 * derived with the slot's own `bucket_tags` rule so the Browse bar matches
 * what the slot publishes for the same rules file.
 */
export function chipsFromRulesSpec(spec: { buckets?: RulesSpecBucket[] } | null | undefined): TaxonomyChip[] {
    if (!spec || !Array.isArray(spec.buckets)) return [];
    const out: TaxonomyChip[] = [];
    for (const bucket of spec.buckets) {
        if (!bucket || typeof bucket.name !== "string" || !bucket.name) continue;
        const tags = bucketChipTags(bucket.name, {
            tags: bucket.explicitTags,
            any: bucket.anyTerms,
            all: bucket.allTerms,
        });
        const chip = toChip(bucket.name, bucket.description, tags, false, bucket.priority);
        if (chip) out.push(chip);
    }
    return mergeTaxonomyChips(out);
}

export interface SidecarTags {
    bucket: string;
    bucketTags: string[];
    tags: string[];
}

/** Normalize one picture sidecar's tag block (§3.4c). Missing fields → null. */
export function normalizeSidecarTags(raw: unknown): SidecarTags | null {
    if (!raw || typeof raw !== "object") return null;
    const record = raw as Record<string, unknown>;
    const bucket = typeof record.bucket === "string" ? record.bucket.trim() : "";
    const bucketTags = cleanStrings(record.bucket_tags);
    const tags = cleanStrings(record.tags);
    if (!bucket && !bucketTags.length && !tags.length) return null;
    return { bucket, bucketTags: dedupe(bucketTags), tags: dedupe(tags) };
}

/**
 * Merge chip lists by bucket (first wins for description/priority, tags are
 * unioned). Rules (mihon + media) and a taxonomy.json can therefore seed
 * the same bar without duplicates.
 */
export function mergeTaxonomyChips(...lists: TaxonomyChip[][]): TaxonomyChip[] {
    const byBucket = new Map<string, TaxonomyChip>();
    for (const list of lists) {
        for (const chip of list) {
            if (!chip || !chip.bucket) continue;
            const existing = byBucket.get(chip.bucket);
            if (!existing) {
                byBucket.set(chip.bucket, { ...chip, tags: dedupe(chip.tags || []) });
            } else {
                existing.tags = dedupe([...existing.tags, ...(chip.tags || [])]);
                existing.catchAll = existing.catchAll || chip.catchAll;
                if (!existing.description && chip.description) existing.description = chip.description;
            }
        }
    }
    return Array.from(byBucket.values());
}
