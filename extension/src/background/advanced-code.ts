import { cssKeysFor, desiredCss, planUserScripts, SITE_CSS_PREFIX, SITE_JS_PREFIX, syncUserScripts, type UserScriptsApi } from "../shared/advanced-code";
import { STORAGE_KEYS, getUserPreferences } from "../shared/storage";

const APPLIED_KEY = (tabId: number) => "altview_css_applied:" + tabId;

/**
 * Custom CSS and user scripts for advanced editing. CSS is inserted by the extension (so it works
 * on any site, with or without a layout) and removed again with exactly the text that was
 * inserted; scripts go through chrome.userScripts, the only MV3 route for user-written code.
 */
export function installAdvancedCode(): void {
  const local = () => chrome.storage.local;
  const memory = new Map<number, string>();
  let chain: Promise<unknown> = Promise.resolve();
  const queue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = chain.then(task);
    chain = run.catch(() => {});
    return run;
  };

  async function appliedCss(tabId: number): Promise<string> {
    if (memory.has(tabId)) return memory.get(tabId)!;
    try { return String((await chrome.storage.session?.get(APPLIED_KEY(tabId)))?.[APPLIED_KEY(tabId)] ?? ""); } catch { return ""; }
  }

  async function remember(tabId: number, css: string): Promise<void> {
    if (css) memory.set(tabId, css); else memory.delete(tabId);
    try {
      if (css) await chrome.storage.session?.set({ [APPLIED_KEY(tabId)]: css });
      else await chrome.storage.session?.remove(APPLIED_KEY(tabId));
    } catch { /* the in-memory copy still works while this worker lives */ }
  }

  /** Brings one tab's custom CSS in line with the stored settings; `fresh` means a new document. */
  function syncTabCss(tabId: number, url: string | undefined, fresh = false): Promise<void> {
    return queue(async () => {
      let host = "";
      try { host = url && /^https?:/.test(url) ? new URL(url).hostname : ""; } catch { /* no host */ }
      const previous = fresh ? "" : await appliedCss(tabId);
      let css = "";
      if (host) {
        const [prefs, stored] = await Promise.all([getUserPreferences(), local().get(cssKeysFor(host))]);
        css = desiredCss(host, prefs, stored);
      }
      if (css === previous) {
        if (fresh) await remember(tabId, css);
        return;
      }
      if (previous) await chrome.scripting.removeCSS({ target: { tabId }, css: previous }).catch(() => {});
      if (css) {
        try { await chrome.scripting.insertCSS({ target: { tabId }, css }); } catch { css = ""; }
      }
      await remember(tabId, css);
    }).catch(() => {});
  }

  async function syncAllTabs(): Promise<void> {
    const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] }).catch(() => []);
    await Promise.all(tabs.map((tab) => tab.id === undefined ? undefined : syncTabCss(tab.id, tab.url)));
  }

  function syncScripts(): Promise<boolean> {
    return queue(async () => {
      const api = (chrome as unknown as { userScripts?: UserScriptsApi }).userScripts;
      if (!api) return false;
      const [prefs, stored] = await Promise.all([getUserPreferences(), local().get(null)]);
      return syncUserScripts(api, planUserScripts(prefs, stored));
    }).catch(() => false);
  }

  const syncEverything = () => { void syncAllTabs(); void syncScripts(); };

  chrome.tabs.onUpdated?.addListener((tabId, change, tab) => {
    if (change.status === "loading") void syncTabCss(tabId, change.url ?? tab.url, true);
    else if (change.url || change.status === "complete") void syncTabCss(tabId, change.url ?? tab.url);
  });
  chrome.tabs.onRemoved?.addListener((tabId) => { void remember(tabId, ""); });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[STORAGE_KEYS.USER_PREFERENCES]) syncEverything();
    if (area !== "local") return;
    const keys = Object.keys(changes);
    if (keys.some((key) => key.startsWith(SITE_CSS_PREFIX))) void syncAllTabs();
    if (keys.some((key) => key.startsWith(SITE_JS_PREFIX))) void syncScripts();
  });

  // Granting the optional permission, or the user switching Chrome's toggle on, makes the API appear.
  chrome.permissions?.onAdded?.addListener(() => { void syncScripts(); });
  chrome.runtime.onInstalled.addListener(syncEverything);
  chrome.runtime.onStartup.addListener(syncEverything);
}
