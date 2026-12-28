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

  const hostOf = (url: string | undefined): string => {
    try { return url && /^https?:/.test(url) ? new URL(url).hostname : ""; } catch { return ""; }
  };

  /**
   * Brings one tab's custom CSS in line with the stored settings. `fresh` means a new document;
   * `committed` means the page finished loading, so the CSS is re-applied to whatever document the
   * tab now holds (an insert during "loading" can land in the document being replaced).
   */
  function syncTabCss(tabId: number, url: string | undefined, fresh = false, committed = false): Promise<void> {
    return queue(async () => {
      const host = hostOf(url);
      const previous = fresh ? "" : await appliedCss(tabId);
      let css = "";
      if (host) {
        const prefs = await getUserPreferences();
        if (prefs.enabled && prefs.advancedEditing) {
          const stored = await local().get(cssKeysFor(host));
          css = desiredCss(host, prefs, stored);
        }
      }
      if (css === previous && !(committed && css)) {
        if (fresh && memory.has(tabId)) await remember(tabId, css);
        return;
      }
      if (previous) await chrome.scripting.removeCSS({ target: { tabId }, css: previous }).catch(() => {});
      if (css) {
        try { await chrome.scripting.insertCSS({ target: { tabId }, css }); } catch { css = ""; }
      }
      await remember(tabId, css);
      if (!css) return;
      // The tab may have moved to another site while the CSS was going in; take that CSS back out.
      const now = await chrome.tabs.get(tabId).then((tab) => tab.url, () => undefined);
      if (now !== undefined && hostOf(now) !== host) {
        await chrome.scripting.removeCSS({ target: { tabId }, css }).catch(() => {});
        await remember(tabId, "");
        void syncTabCss(tabId, now, true);
      }
    }).catch(() => {});
  }

  async function syncAllTabs(): Promise<void> {
    const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] }).catch(() => []);
    await Promise.all(tabs.map((tab) => tab.id === undefined ? undefined : syncTabCss(tab.id, tab.url)));
  }

  const FAILED_KEY = "altview_user_script_failures";
  // Until a sync has succeeded the registered scripts may be stale (for example Chrome's "Allow User
  // Scripts" switch was off), so a page load retries; after that it costs nothing.
  let scriptsPending = true;

  function syncScripts(): Promise<boolean> {
    return queue(async () => {
      const api = (chrome as unknown as { userScripts?: UserScriptsApi }).userScripts;
      if (!api) { scriptsPending = true; return false; }
      const [prefs, stored] = await Promise.all([getUserPreferences(), local().get(null)]);
      const result = await syncUserScripts(api, planUserScripts(prefs, stored));
      scriptsPending = !result.available;
      try {
        if (result.failed.length) await chrome.storage.session?.set({ [FAILED_KEY]: result.failed });
        else await chrome.storage.session?.remove(FAILED_KEY);
      } catch { /* the failure is only informational */ }
      return result.available;
    }).catch(() => { scriptsPending = true; return false; });
  }

  const syncEverything = () => { void syncAllTabs(); void syncScripts(); };

  chrome.tabs.onUpdated?.addListener((tabId, change, tab) => {
    if (change.status === "loading") {
      void syncTabCss(tabId, change.url ?? tab.url, true);
      if (scriptsPending && (chrome as unknown as { userScripts?: unknown }).userScripts) void syncScripts();
    } else if (change.status === "complete") void syncTabCss(tabId, change.url ?? tab.url, false, true);
    else if (change.url) void syncTabCss(tabId, change.url);
  });
  chrome.tabs.onRemoved?.addListener((tabId) => {
    if (memory.has(tabId)) void remember(tabId, "");
  });

  // The Configuration Center asks for a resync when it opens or regains focus, because turning
  // Chrome's switch on fires no event.
  chrome.runtime.onMessage?.addListener((message, sender, reply) => {
    if (message?.type !== "ALTVIEW_USER_SCRIPTS_RESYNC" ||
        sender.url?.split(/[?#]/, 1)[0] !== chrome.runtime.getURL("config.html")) return false;
    void syncScripts().then((ok) => reply({ ok }), () => reply({ ok: false }));
    return true;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[STORAGE_KEYS.USER_PREFERENCES]) syncEverything();
    if (area !== "local") return;
    const keys = Object.keys(changes);
    if (keys.some((key) => key.startsWith(SITE_CSS_PREFIX))) void syncAllTabs();
    if (keys.some((key) => key.startsWith(SITE_JS_PREFIX))) void syncScripts();
  });

  // Granting an optional permission (host or userScripts), or switching Chrome's toggle on, lets CSS and scripts apply.
  chrome.permissions?.onAdded?.addListener(syncEverything);
  chrome.runtime.onInstalled.addListener(syncEverything);
  chrome.runtime.onStartup.addListener(syncEverything);
}
