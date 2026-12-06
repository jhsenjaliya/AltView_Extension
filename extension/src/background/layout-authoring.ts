import {
  REDDIT_HOST_PERMISSION, REDDIT_SCRIPT_ID, authoringUrl, legacyRedditLayoutKey, pageLayoutKey, readLayout,
} from "../shared/layout-authoring";
import { getUserPreferences } from "../shared/storage";

export function installLayoutAuthoring(): void {
  let writes: Promise<unknown> = Promise.resolve();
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
    if (!url || url.origin + "/*" === REDDIT_HOST_PERMISSION || legacyRedditLayoutKey(url.href)) return;
    void (async () => {
      const key = await pageLayoutKey(url.href);
      const values = await chrome.storage.local.get(key);
      if (!readLayout(values[key])) return;
      if ((await chrome.tabs.get(tabId)).url !== url.href) return;
      await chrome.scripting.executeScript({ target: { tabId }, files: ["authoring.js"] });
    })().catch(() => {});
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    const type = message?.type;
    if (type !== "ALTVIEW_AUTHORING_OPEN_PANEL" && type !== "ALTVIEW_AUTHORING_SAVE" &&
        type !== "ALTVIEW_AUTHORING_ORIGINAL" && type !== "ALTVIEW_AUTHORING_SCOPE") return false;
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
      if (message.type === "ALTVIEW_AUTHORING_ORIGINAL" && typeof message.original === "boolean") {
        await chrome.storage.local.set({ [key + ":original"]: message.original });
        return { ok: true };
      }
      if (message.type !== "ALTVIEW_AUTHORING_SAVE") return { ok: false };
      const layout = readLayout(message.layout);
      if (!layout) return { ok: false, reason: "This layout could not be saved." };
      const values = await chrome.storage.local.get(legacyKey ? [key, legacyKey] : [key]);
      const existing = readLayout(values[key] ?? (legacyKey ? values[legacyKey] : undefined));
      if (JSON.stringify(existing) !== JSON.stringify(readLayout(message.expected))) {
        return { ok: false, reason: "The saved layout changed in another tab. Reopen the editor to use that version." };
      }
      await chrome.storage.local.set({ [key]: layout, [key + ":original"]: false });
      return { ok: true };
    });
    writes = write.catch(() => {});
    void write.then(reply).catch(() => reply({ ok: false, reason: "Chrome could not save the layout." }));
    return true;
  });
}
