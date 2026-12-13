import { normalizeSiteDomain } from "./domain-settings";
import { authoringUrl, readLayout } from "./layout-authoring";

export const PAGE_VIEW_SUFFIX = ":view";
export const LAYOUT_ID_PREFIX = "altview_layout:";
export const LEGACY_PREFIX = "altview_reddit_layout:";

/**
 * What a page shows. `layout` names the saved layout the user picked on this page; without it the
 * best layout for the page is chosen automatically. Older builds stored only `choice` and `paused`.
 */
export interface PageView {
  choice: "built-in" | "custom";
  paused: boolean;
  layout?: string;
}

export function isLayoutId(value: unknown): value is string {
  return typeof value === "string" && /^altview_layout:[a-z0-9-]{1,80}$/.test(value);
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
  const { choice, paused, layout } = value as Partial<PageView>;
  if ((choice !== "built-in" && choice !== "custom") || typeof paused !== "boolean") return null;
  const view: PageView = { choice, paused };
  if (isLayoutId(layout)) view.layout = layout;
  return view;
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

export function legacyRedditUrl(key: string): string {
  const scope = key.slice(LEGACY_PREFIX.length);
  if (scope === "fixture") return "http://127.0.0.1:4173/tests/fixtures/reddit-community-feed.html";
  const path = scope === "feed:home" ? "/" : scope === "feed:popular" ? "/popular/" : "/r/" + scope + "/";
  return "https://www.reddit.com" + path;
}
