import { normalizeSiteDomain } from "./domain-settings";
import { authoringUrl, legacyRedditLayoutKey, pageLayoutKey, readLayout, type SavedLayout } from "./layout-authoring";

export const PAGE_VIEW_SUFFIX = ":view";
const LEGACY_PREFIX = "altview_reddit_layout:";

export interface PageView {
  choice: "built-in" | "custom";
  paused: boolean;
}

export interface SavedLayoutEntry {
  key: string;
  url: string;
  domain: string;
  layout: SavedLayout;
  enabled: boolean;
}

export function isSavedLayoutKey(key: string): boolean {
  return /^altview_url_layout:[0-9a-f]{64}$|^altview_reddit_layout:(?:feed:(?:home|popular)|[a-z0-9_]{2,32})$/.test(key);
}

export function layoutSiteUrl(input: string): URL | null {
  const url = authoringUrl(input);
  if (!url || !normalizeSiteDomain(url.hostname)) return null;
  url.search = "";
  url.hash = "";
  return url;
}

export function readPageView(value: unknown): PageView | null {
  if (!value || typeof value !== "object") return null;
  const { choice, paused } = value as Partial<PageView>;
  return (choice === "built-in" || choice === "custom") && typeof paused === "boolean" ? { choice, paused } : null;
}

export function pageLayoutStorageKeys(key: string, legacy: string | null): string[] {
  const keys = [key, key + ":original", key + PAGE_VIEW_SUFFIX, key + ":site"];
  if (legacy) keys.push(legacy, legacy + ":original");
  return keys;
}

export function resolveSavedPage(values: Record<string, unknown>, key: string, legacy: string | null) {
  const savedKey = !Object.hasOwn(values, key) && legacy ? legacy : key;
  const layout = readLayout(values[savedKey]);
  const view = readPageView(values[key + PAGE_VIEW_SUFFIX]);
  const original = (values[key + ":original"] ?? values[savedKey + ":original"]) === true;
  // Pausing a legacy Reddit layout from its card writes `<legacy>:original`. That layout covers
  // several addresses, each with its own exact-page view, so the pause must win over them;
  // resuming clears it and each page's own choice applies again.
  const legacyPaused = savedKey !== key && values[savedKey + ":original"] === true;
  return {
    key: savedKey,
    layout,
    view,
    customEnabled: !legacyPaused && (view ? !view.paused && view.choice === "custom" : !original),
  };
}

export async function loadSavedPage(href: string) {
  const key = await pageLayoutKey(href);
  const legacy = legacyRedditLayoutKey(href);
  const values = await chrome.storage.local.get(pageLayoutStorageKeys(key, legacy));
  return { ...resolveSavedPage(values, key, legacy), pageKey: key, indexed: typeof values[key + ":site"] === "string" };
}

function legacyUrl(key: string): string {
  const scope = key.slice(LEGACY_PREFIX.length);
  if (scope === "fixture") return "";
  const path = scope === "feed:home" ? "/" : scope === "feed:popular" ? "/popular/" : "/r/" + scope + "/";
  return "https://www.reddit.com" + path;
}

export function listSavedLayouts(values: Record<string, unknown>): SavedLayoutEntry[] {
  const entries: SavedLayoutEntry[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (!isSavedLayoutKey(key)) continue;
    const layout = readLayout(value);
    const storedUrl = values[key + ":site"];
    const url = layoutSiteUrl(typeof storedUrl === "string" ? storedUrl : key.startsWith(LEGACY_PREFIX) ? legacyUrl(key) : "");
    if (!layout || !url) continue;
    const domain = normalizeSiteDomain(url.hostname);
    if (!domain) continue;
    const page = resolveSavedPage(values, key, null);
    entries.push({ key, layout, url: url.href, domain, enabled: page.customEnabled });
  }
  return entries.sort((a, b) => a.url.localeCompare(b.url) || a.layout.name.localeCompare(b.layout.name));
}
