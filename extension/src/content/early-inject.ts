import { isAlternateSiteViewEnabled, normalizeSiteDomain } from "../shared/domain-settings";
import { chooseEarlyCssEntry, EARLY_STYLE_ID, earlyCssKey, readEarlyCssCache } from "../shared/early-css";
import { authoringUrl, legacyRedditLayoutKey, pageLayoutKey } from "../shared/layout-authoring";
import { isDeletedPage } from "../shared/layout-store";
import { PAGE_VIEW_SUFFIX, readPageView } from "../shared/saved-layouts";
import { getUserPreferences } from "../shared/storage";

function mountEarlyStyle(id: string, css: string): void {
  const existing = document.getElementById(EARLY_STYLE_ID) as HTMLStyleElement | null;
  if (existing) {
    if (existing.dataset.altviewEarly !== id) existing.dataset.altviewEarly = id;
    if (existing.textContent !== css) existing.textContent = css;
    if (existing.sheet) existing.sheet.disabled = false;
    return;
  }
  const style = document.createElement("style");
  style.id = EARLY_STYLE_ID;
  style.dataset.altviewEarly = id;
  style.textContent = css;
  (document.head ?? document.documentElement).append(style);
}

/**
 * Runs at `document_start` to inject pre-compiled CSS for simple edits (hide, width, spacing,
 * theme) before first paint. Full editing, drift checks, and DOM edits remain in `authoring.js`.
 */
async function applyEarlyCss(): Promise<void> {
  if (window.top !== window) return;
  const href = location.href;
  if (!authoringUrl(href)) return;
  const domain = normalizeSiteDomain(location.hostname);
  if (!domain) return;

  try {
    const cacheKey = earlyCssKey(domain);
    const [prefs, local] = await Promise.all([
      getUserPreferences(),
      chrome.storage.local.get(cacheKey),
    ]);
    if (location.href !== href || !prefs.enabled || !isAlternateSiteViewEnabled(location.hostname, prefs, [])) {
      return;
    }
    const cache = readEarlyCssCache(local[cacheKey]);
    if (!cache?.entries.length) return;

    const needsPageKey = cache.entries.some((entry) => entry.appliesTo === "page" || Boolean(entry.pageKey) || Boolean(entry.legacyKey));
    const pageKey = needsPageKey ? await pageLayoutKey(href) : null;
    if (location.href !== href) return;
    const pageLocal = pageKey ? await chrome.storage.local.get([pageKey + PAGE_VIEW_SUFFIX, pageKey]) : {};
    if (location.href !== href) return;

    const view = pageKey ? readPageView(pageLocal[pageKey + PAGE_VIEW_SUFFIX]) : null;
    const deleted = pageKey ? isDeletedPage(pageLocal, pageKey) : false;
    const chosen = chooseEarlyCssEntry(cache, href, pageKey, legacyRedditLayoutKey(href), view, deleted);
    if (!chosen) return;

    mountEarlyStyle(chosen.id, chosen.css);
  } catch {
    // Best effort: authoring.js still applies the full layout after the DOM is ready.
  }
}

void applyEarlyCss();
