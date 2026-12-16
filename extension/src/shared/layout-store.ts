import { normalizeSiteDomain } from "./domain-settings";
import { readLayout, type SavedLayout } from "./layout-authoring";
import { pageKindLabel, readPageMatch, type PageMatch } from "./page-kind";
import {
  isLayoutId, isSavedLayoutKey, LAYOUT_ID_PREFIX, layoutSiteUrl, LEGACY_PREFIX, legacyRedditUrl, PAGE_VIEW_SUFFIX,
  readPageView, type PageView,
} from "./saved-layouts";

/**
 * Storage v2. Every layout lives under its own stable id (`altview_layout:<id>`) and a small
 * per-website index lists the ids, so the background can decide with one read whether a
 * navigation needs the editor script, on any site.
 */
export const SITE_INDEX_PREFIX = "altview_site_layouts:";
export const MIGRATION_KEY = "altview_layout_migration";
export const MIGRATION_VERSION = 2;
export const MAX_LAYOUTS_PER_SITE = 50;

export const APPLIES_TO = ["page", "similar", "site"] as const;
export type AppliesTo = (typeof APPLIES_TO)[number];

export interface LayoutRecord {
  layout: SavedLayout;
  /** Where it was saved, without query or fragment. */
  url: string;
  domain: string;
  appliesTo: AppliesTo;
  enabled: boolean;
  savedAt: number;
  /** Exact-page key of the page it was saved on. Absent on older Reddit feed layouts. */
  pageKey?: string;
  /** Older Reddit feed layouts also match every address of that feed. */
  legacyKey?: string;
  /** What the layout is for, in the user's words or written by the on-device model. */
  description?: string;
  /** The description was written by the on-device model, not the user. */
  descriptionAuto?: true;
  /** The kind of page it was saved on; "Pages like this" means pages of this kind. */
  match?: PageMatch;
}

export const MAX_DESCRIPTION_LENGTH = 200;

/** A layout description as plain single-line text, or null when there is none. */
export function readDescription(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > MAX_DESCRIPTION_LENGTH ? text.slice(0, MAX_DESCRIPTION_LENGTH - 1).trimEnd() + "…" : text;
}

export interface LayoutEntry extends LayoutRecord {
  id: string;
}

/** What the background needs to decide about injecting the editor script. */
export interface SiteIndexEntry {
  id: string;
  appliesTo: AppliesTo;
  enabled: boolean;
  pageKey?: string;
  /** Came from an older Reddit feed layout, which a page's deletion tombstone keeps hidden. */
  legacy?: true;
}

export interface MigrationMarker {
  version: number;
  /** Older exact-page layouts that had no address on record; they move over when that page is opened. */
  skipped: string[];
}

const PAGE_KEY = /^altview_url_layout:[0-9a-f]{64}$/;
const LEGACY_KEY = /^altview_reddit_layout:(?:feed:(?:home|popular)|[a-z0-9_]{2,32})$/;

export function siteIndexKey(domain: string): string {
  return SITE_INDEX_PREFIX + domain;
}

export function newLayoutId(): string {
  return LAYOUT_ID_PREFIX + crypto.randomUUID();
}

export function appliesToLabel(appliesTo: AppliesTo, domain: string, match?: PageMatch): string {
  if (appliesTo === "similar" && match && match.kind !== "other") {
    const label = pageKindLabel(match.kind);
    return label[0].toUpperCase() + label.slice(1);
  }
  return appliesTo === "page" ? "This page" : appliesTo === "similar" ? "Pages like this" : "All of " + domain;
}

export function readLayoutRecord(value: unknown): LayoutRecord | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as Record<string, unknown>;
  const layout = readLayout(entry.layout);
  const site = typeof entry.url === "string" ? layoutSiteUrl(entry.url) : null;
  const domain = site && normalizeSiteDomain(site.hostname);
  if (!layout || !site || !domain || entry.domain !== domain || !APPLIES_TO.includes(entry.appliesTo as AppliesTo) ||
      typeof entry.enabled !== "boolean" || typeof entry.savedAt !== "number" || !Number.isFinite(entry.savedAt) ||
      entry.savedAt < 0) return null;
  const record: LayoutRecord = {
    layout, url: site.href, domain, appliesTo: entry.appliesTo as AppliesTo, enabled: entry.enabled, savedAt: entry.savedAt,
  };
  if (typeof entry.pageKey === "string" && PAGE_KEY.test(entry.pageKey)) record.pageKey = entry.pageKey;
  if (typeof entry.legacyKey === "string" && LEGACY_KEY.test(entry.legacyKey)) record.legacyKey = entry.legacyKey;
  const match = readPageMatch(entry.match);
  if (match) record.match = match;
  const description = readDescription(entry.description);
  if (description) {
    record.description = description;
    if (entry.descriptionAuto === true) record.descriptionAuto = true;
  }
  return record;
}

export function indexEntryFor(entry: LayoutEntry): SiteIndexEntry {
  const index: SiteIndexEntry = { id: entry.id, appliesTo: entry.appliesTo, enabled: entry.enabled };
  if (entry.pageKey) index.pageKey = entry.pageKey;
  if (entry.legacyKey) index.legacy = true;
  return index;
}

export function readSiteIndex(value: unknown): SiteIndexEntry[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const entries: SiteIndexEntry[] = [];
  // Writes never grow the index past the cap, so a longer one came from elsewhere; keep the newest
  // (the end). Layouts dropped here still exist as records, so the library can list and delete them.
  for (const item of value.slice(-MAX_LAYOUTS_PER_SITE)) {
    if (!item || typeof item !== "object") continue;
    const { id, appliesTo, enabled, pageKey, legacy } = item as Partial<SiteIndexEntry>;
    if (!isLayoutId(id) || seen.has(id) || !APPLIES_TO.includes(appliesTo as AppliesTo) || typeof enabled !== "boolean") continue;
    seen.add(id);
    const entry: SiteIndexEntry = { id, appliesTo: appliesTo as AppliesTo, enabled };
    if (typeof pageKey === "string" && PAGE_KEY.test(pageKey)) entry.pageKey = pageKey;
    if (legacy === true) entry.legacy = true;
    entries.push(entry);
  }
  return entries;
}

export function upsertIndexEntry(index: SiteIndexEntry[], entry: SiteIndexEntry): SiteIndexEntry[] {
  return [...index.filter(({ id }) => id !== entry.id), entry].slice(-MAX_LAYOUTS_PER_SITE);
}

/** Drops index ids whose record is gone (for example after an interrupted delete). */
export function withoutGhostIds(index: SiteIndexEntry[], values: Record<string, unknown>): SiteIndexEntry[] {
  return index.filter(({ id }) => readLayoutRecord(values[id]) !== null);
}

export function removeIndexEntry(index: SiteIndexEntry[], id: string): SiteIndexEntry[] {
  return index.filter((entry) => entry.id !== id);
}

/** Every valid layout in a storage snapshot, ordered for display. */
export function listLayoutEntries(values: Record<string, unknown>): LayoutEntry[] {
  const entries: LayoutEntry[] = [];
  for (const [id, value] of Object.entries(values)) {
    if (!isLayoutId(id)) continue;
    const record = readLayoutRecord(value);
    if (record) entries.push({ id, ...record });
  }
  return entries.sort((a, b) => a.url.localeCompare(b.url) || a.layout.name.localeCompare(b.layout.name) ||
    a.id.localeCompare(b.id));
}

export interface PageContext {
  pageKey: string;
  legacyKey: string | null;
  /** The page address without query or fragment. */
  url: string;
  origin: string;
  domain: string;
  /** Same page structure as the layout was made on; needs the page, so callers without one say no. */
  similar: (entry: LayoutEntry) => boolean;
  /** The user deleted an older Reddit feed layout on exactly this page; it must not come back here. */
  deleted: boolean;
}

/**
 * Older builds deleted a feed layout on one page by writing `null` under that page's key (a
 * tombstone). Storage keeps it, so a missing value and a null value are different things.
 */
export function isDeletedPage(values: Record<string, unknown>, pageKey: string): boolean {
  return Object.hasOwn(values, pageKey) && values[pageKey] === null;
}

export function pageContext(
  href: string, pageKey: string, legacyKey: string | null, similar: PageContext["similar"] = () => false, deleted = false,
): PageContext | null {
  const site = layoutSiteUrl(href);
  const domain = site && normalizeSiteDomain(site.hostname);
  return site && domain ? { pageKey, legacyKey, url: site.href, origin: site.origin, domain, similar, deleted } : null;
}

const LEVEL: Record<AppliesTo, number> = { page: 3, similar: 2, site: 1 };

/** Whether a layout covers this page, whatever its state. */
export function layoutApplies(entry: LayoutEntry, ctx: PageContext): boolean {
  if (entry.appliesTo === "site") return entry.domain === ctx.domain;
  if (entry.appliesTo === "page") return entry.pageKey ? entry.pageKey === ctx.pageKey : entry.url === ctx.url;
  if (entry.pageKey && entry.pageKey === ctx.pageKey) return true;
  if (entry.legacyKey && ctx.deleted) return false;
  if (entry.legacyKey && entry.legacyKey === ctx.legacyKey) return true;
  return new URL(entry.url).origin === ctx.origin && ctx.similar(entry);
}

export type PageChoice = "original" | "built-in" | "layout" | "none";

/**
 * Which layout a page shows. The page's own stored choice comes first; otherwise the layout made
 * for this page, then for pages like it, then for the whole site, and among equals the one saved last.
 * `ordered` lists every layout that could be shown, best first.
 */
export function chooseLayout(entries: LayoutEntry[], view: PageView | null, ctx: PageContext) {
  const applicable = entries.filter((entry) => entry.enabled && layoutApplies(entry, ctx))
    .sort((a, b) => LEVEL[b.appliesTo] - LEVEL[a.appliesTo] || b.savedAt - a.savedAt || a.id.localeCompare(b.id));
  const picked = view?.layout ? applicable.find((entry) => entry.id === view.layout) : undefined;
  const ordered = picked ? [picked, ...applicable.filter((entry) => entry !== picked)] : applicable;
  const choice: PageChoice = view?.paused ? "original" : view?.choice === "built-in" ? "built-in" :
    ordered.length ? "layout" : "none";
  return { ordered, choice, entry: choice === "layout" ? ordered[0] : null };
}

/** The editor script is needed when a layout could apply to the page; one index read decides it. */
export function shouldInjectAuthoring(index: SiteIndexEntry[], pageKey: string, deleted = false): boolean {
  return couldShow(index, pageKey, deleted).length > 0;
}

/** Layouts that may show on a page: enabled, in scope, and not an older feed layout deleted here. */
function couldShow(index: SiteIndexEntry[], pageKey: string, deleted: boolean): SiteIndexEntry[] {
  return index.filter((entry) => entry.enabled && (entry.appliesTo !== "page" || entry.pageKey === pageKey) &&
    !(deleted && entry.legacy && entry.pageKey !== pageKey));
}

/**
 * The page view the rest of the extension should assume (for example to hold back a built-in view).
 * A saved layout that could show on the page counts as a custom choice even before the user chose one.
 */
export function effectivePageView(
  view: PageView | null, index: SiteIndexEntry[], pageKey: string, deleted = false,
): PageView | null {
  if (view?.paused || view?.choice === "built-in") return view;
  const candidates = couldShow(index, pageKey, deleted);
  if (view?.layout && candidates.some((entry) => entry.id === view.layout)) return view;
  if (candidates.length) return view ?? { choice: "custom", paused: false };
  return view?.choice === "custom" ? null : view;
}

export function readMigrationMarker(value: unknown): MigrationMarker | null {
  if (!value || typeof value !== "object") return null;
  const { version, skipped } = value as Partial<MigrationMarker>;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return null;
  return { version, skipped: Array.isArray(skipped) ? skipped.filter((key): key is string => typeof key === "string" && PAGE_KEY.test(key)) : [] };
}

function migratedId(oldKey: string): string {
  return LAYOUT_ID_PREFIX + (oldKey.startsWith(LEGACY_PREFIX) ? "m-r-" + oldKey.slice(LEGACY_PREFIX.length).replace(":", "-") : "m-" + oldKey.slice(-32));
}

/** Where the old build would have shown this exact-page layout, for state that lived in two places. */
function pageEnabled(values: Record<string, unknown>, key: string): boolean {
  const view = readPageView(values[key + PAGE_VIEW_SUFFIX]);
  return view ? !view.paused : values[key + ":original"] !== true;
}

export interface MigrationPlan {
  /** Everything to write, in one `set` call. */
  writes: Record<string, unknown>;
  migrated: string[];
  skipped: string[];
  /** Layouts that could not be read; they stay where they are. */
  invalid: string[];
}

/**
 * Plans the one-time move from the per-page and Reddit-feed keys to storage v2. Old keys are never
 * touched, an existing v2 record is never overwritten, and a finished marker makes it a no-op, so a
 * second run changes nothing.
 */
export function planMigration(values: Record<string, unknown>): MigrationPlan | null {
  if ((readMigrationMarker(values[MIGRATION_KEY])?.version ?? 0) >= MIGRATION_VERSION) return null;
  const writes: Record<string, unknown> = {};
  const migrated: string[] = [];
  const skipped: string[] = [];
  const invalid: string[] = [];
  const indexes = new Map<string, SiteIndexEntry[]>();
  const index = (domain: string) => {
    if (!indexes.has(domain)) indexes.set(domain, readSiteIndex(values[siteIndexKey(domain)]));
    return indexes.get(domain)!;
  };
  for (const key of Object.keys(values).sort()) {
    if (!isSavedLayoutKey(key) || values[key] === null || values[key] === undefined) continue;
    const layout = readLayout(values[key]);
    if (!layout) {
      invalid.push(key);
      continue;
    }
    const legacy = key.startsWith(LEGACY_PREFIX);
    const stored = values[key + ":site"];
    const site = layoutSiteUrl(legacy ? legacyRedditUrl(key) : typeof stored === "string" ? stored : "");
    const domain = site && normalizeSiteDomain(site.hostname);
    if (!site || !domain) {
      skipped.push(key);
      continue;
    }
    const id = migratedId(key);
    if (values[id] !== undefined) continue; // the index repair below covers a record that is already there
    const record: LayoutRecord = {
      layout, url: site.href, domain, appliesTo: legacy ? "similar" : "page",
      enabled: legacy ? values[key + ":original"] !== true : pageEnabled(values, key), savedAt: 0,
    };
    if (legacy) record.legacyKey = key;
    else record.pageKey = key;
    writes[id] = record;
    writes[siteIndexKey(domain)] = upsertIndexEntry(index(domain), indexEntryFor({ id, ...record }));
    indexes.set(domain, writes[siteIndexKey(domain)] as SiteIndexEntry[]);
    migrated.push(key);
  }
  // A record that exists but is missing from its site's index (an interrupted write) is listed again.
  for (const id of Object.keys(values).sort()) {
    if (!isLayoutId(id)) continue;
    const record = readLayoutRecord(values[id]);
    if (!record || index(record.domain).some((entry) => entry.id === id)) continue;
    const next = upsertIndexEntry(index(record.domain), indexEntryFor({ id, ...record }));
    writes[siteIndexKey(record.domain)] = next;
    indexes.set(record.domain, next);
  }
  const previous = readMigrationMarker(values[MIGRATION_KEY]);
  writes[MIGRATION_KEY] = { version: MIGRATION_VERSION, skipped: [...new Set([...skipped.filter((key) => key.startsWith("altview_url_layout:")), ...(previous?.skipped ?? [])])] };
  return { writes, migrated, skipped, invalid };
}

/**
 * Moves one older exact-page layout, whose address was never recorded, to v2 when its page is
 * opened. Returns what to write, or null when the layout is not waiting for this.
 */
export function planPageMigration(
  values: Record<string, unknown>, pageKey: string, href: string,
): Record<string, unknown> | null {
  const marker = readMigrationMarker(values[MIGRATION_KEY]);
  const site = layoutSiteUrl(href);
  const domain = site && normalizeSiteDomain(site.hostname);
  const layout = readLayout(values[pageKey]);
  if (!marker || !marker.skipped.includes(pageKey) || !layout || !site || !domain) return null;
  const id = migratedId(pageKey);
  const writes: Record<string, unknown> = {
    [MIGRATION_KEY]: { version: marker.version, skipped: marker.skipped.filter((key) => key !== pageKey) },
  };
  const record: LayoutRecord | null = values[id] === undefined ? {
    layout, url: site.href, domain, appliesTo: "page", enabled: pageEnabled(values, pageKey), savedAt: 0, pageKey,
  } : readLayoutRecord(values[id]);
  if (record) {
    if (values[id] === undefined) writes[id] = record;
    const index = readSiteIndex(values[siteIndexKey(record.domain)]);
    if (!index.some((entry) => entry.id === id)) writes[siteIndexKey(record.domain)] = upsertIndexEntry(index, indexEntryFor({ id, ...record }));
  }
  return writes;
}
