import {
  REDDIT_HOST_PERMISSION, REDDIT_SCRIPT_ID, authoringUrl, legacyRedditLayoutKey, pageLayoutKey, readLayout,
} from "../shared/layout-authoring";
import {
  isSavedLayoutKey, layoutSiteUrl, PAGE_VIEW_SUFFIX, pageLayoutStorageKeys, readPageView, resolveSavedPage,
} from "../shared/saved-layouts";
import { getUserPreferences } from "../shared/storage";

export function installLayoutAuthoring(): void {
  let writes: Promise<unknown> = Promise.resolve();
  async function indexSavedLayout(key: string, url: URL): Promise<void> {
    const site = layoutSiteUrl(url.href);
    if (!site) return;
    const stored = await chrome.storage.local.get([key, key + ":site"]);
    if (readLayout(stored[key]) && !stored[key + ":site"]) {
      await chrome.storage.local.set({ [key + ":site"]: site.href });
    }
  }

  // Older builds registered the Reddit script after a runtime grant. The manifest
  // now owns future injection; remove that registration when Chrome updates us.
  chrome.runtime.onInstalled.addListener(() => {
    void chrome.scripting?.unregisterContentScripts({ ids: [REDDIT_SCRIPT_ID] }).catch(() => {});
  });

  // On other websites the script loads only when the chosen URL has a saved layout.
  // The static Reddit script stays available for existing installations and feed profiles.
  chrome.tabs.onUpdated?.addListener((tabId, change, tab) => {
    if (!change.url && change.status !== "complete") return;
    if (change.url) {
      void chrome.tabs.sendMessage(tabId, { type: "ALTVIEW_AUTHORING_ROUTE" }, { frameId: 0 }).catch(() => {});
    }
    const url = tab.url && authoringUrl(tab.url);
    if (!url) return;
    void (async () => {
      const key = await pageLayoutKey(url.href);
      const values = await chrome.storage.local.get([key, key + ":site"]);
      if (!readLayout(values[key])) return;
      if ((await chrome.tabs.get(tabId)).url !== url.href) return;
      if (!values[key + ":site"]) {
        const write = writes.then(() => indexSavedLayout(key, url));
        writes = write.catch(() => {});
      }
      if (url.origin + "/*" !== REDDIT_HOST_PERMISSION && !legacyRedditLayoutKey(url.href)) {
        await chrome.scripting.executeScript({ target: { tabId }, files: ["authoring.js"] });
      }
    })().catch(() => {});
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    const type = message?.type;
    if (type === "ALTVIEW_LAYOUT_SETTINGS") {
      if (sender.url?.split(/[?#]/, 1)[0] !== chrome.runtime.getURL("config.html")) return false;
      const write = writes.then(async () => {
        const url = typeof message.url === "string" && authoringUrl(message.url);
        if (url && (message.action === "view" || message.action === "index")) {
          const key = await pageLayoutKey(url.href);
          const legacy = legacyRedditLayoutKey(url.href);
          const tab = Number.isInteger(message.tabId) ? await chrome.tabs.get(message.tabId) : null;
          if (tab?.url !== url.href) return { ok: false };
          if (message.action === "index") {
            await indexSavedLayout(key, url);
            return { ok: true };
          }
          const values = await chrome.storage.local.get(pageLayoutStorageKeys(key, legacy));
          const saved = resolveSavedPage(values, key, legacy);
          const view = readPageView(message.view);
          if (!view || (view.choice === "custom" && !saved.layout)) return { ok: false };
          await chrome.storage.local.set({ [key + PAGE_VIEW_SUFFIX]: view });
          return { ok: true };
        }
        const key = message.key;
        if (typeof key !== "string" || !isSavedLayoutKey(key)) return { ok: false };
        const values = await chrome.storage.local.get([key, key + PAGE_VIEW_SUFFIX]);
        const saved = readLayout(values[key]);
        if (!saved || JSON.stringify(saved) !== JSON.stringify(readLayout(message.expected))) {
          return { ok: false, reason: "The saved layout changed. Refresh and try again." };
        }
        if (message.action === "rename") {
          const renamed = readLayout({ ...saved, name: message.name });
          if (!renamed) return { ok: false };
          await chrome.storage.local.set({ [key]: renamed });
        } else if (message.action === "delete") {
          // The null layout is an exact URL tombstone that keeps an older Reddit feed layout from
          // reappearing. The page falls back to the built-in view, unless the user had chosen the
          // original website; pausing it here would turn off a site's built-in view on that page.
          const view = readPageView(values[key + PAGE_VIEW_SUFFIX]);
          const replacement = view ? { choice: "built-in", paused: view.paused } : null;
          await chrome.storage.local.set({ [key]: null, [key + ":site"]: null, [key + PAGE_VIEW_SUFFIX]: replacement });
        } else if (message.action === "enabled" && typeof message.enabled === "boolean") {
          if (key.startsWith("altview_reddit_layout:")) {
            await chrome.storage.local.set({ [key + ":original"]: !message.enabled });
          } else {
            await chrome.storage.local.set({ [key + PAGE_VIEW_SUFFIX]: { choice: "custom", paused: !message.enabled } });
          }
        } else {
          return { ok: false };
        }
        return { ok: true };
      });
      writes = write.catch(() => {});
      void write.then(reply, () => reply({ ok: false }));
      return true;
    }
    if (type !== "ALTVIEW_AUTHORING_OPEN_PANEL" && type !== "ALTVIEW_AUTHORING_SAVE" &&
        type !== "ALTVIEW_AUTHORING_SCOPE") return false;
    if (sender.frameId !== 0 || !sender.tab?.id || !sender.url) return false;
    const tabId = sender.tab.id;
    const senderPage = authoringUrl(sender.url);
    if (!senderPage) return false;

    if (type === "ALTVIEW_AUTHORING_SCOPE") {
      void chrome.tabs.get(tabId).then(async (tab) => {
        const current = tab.url && authoringUrl(tab.url);
        if (!current || current.origin !== senderPage.origin || current.href !== message.url) return null;
        return { key: await pageLayoutKey(current.href), legacyKey: legacyRedditLayoutKey(current.href) };
      }).then(reply, () => reply(null));
      return true;
    }

    if (type === "ALTVIEW_AUTHORING_OPEN_PANEL") {
      // Opening must be the first operation in the click's message handler.
      void chrome.sidePanel.open({ windowId: sender.tab.windowId })
        .then(() => reply({ ok: true }), () => reply({ ok: false }));
      return true;
    }

    const write = writes.then(async () => {
      const [tab, prefs] = await Promise.all([chrome.tabs.get(tabId), getUserPreferences()]);
      const current = tab.url && authoringUrl(tab.url);
      if (!current || current.origin !== senderPage.origin || current.href !== message.url || !prefs.enabled) {
        return { ok: false, reason: "This page is no longer active for authoring." };
      }
      if (!await chrome.permissions.contains({ origins: [current.protocol + "//" + current.hostname + "/*"] })) {
        return { ok: false, reason: "AltView’s access to this site was removed." };
      }
      const key = await pageLayoutKey(current.href);
      const legacyKey = legacyRedditLayoutKey(current.href);
      if (message.type !== "ALTVIEW_AUTHORING_SAVE") return { ok: false };
      const layout = readLayout(message.layout);
      if (!layout) return { ok: false, reason: "This layout could not be saved." };
      const values = await chrome.storage.local.get(pageLayoutStorageKeys(key, legacyKey));
      const existing = resolveSavedPage(values, key, legacyKey).layout;
      if (JSON.stringify(existing) !== JSON.stringify(readLayout(message.expected))) {
        return { ok: false, reason: "The saved layout changed in another tab. Reopen the editor to use that version." };
      }
      await chrome.storage.local.set({
        [key]: layout,
        [key + ":site"]: layoutSiteUrl(current.href)?.href ?? null,
        [key + PAGE_VIEW_SUFFIX]: { choice: "custom", paused: false },
      });
      return { ok: true };
    });
    writes = write.catch(() => {});
    void write.then(reply).catch(() => reply({ ok: false, reason: "Chrome could not save the layout." }));
    return true;
  });
}
