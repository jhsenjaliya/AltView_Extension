import {
  REDDIT_HOST_PERMISSION, REDDIT_SCRIPT_ID, readLayout, redditLayoutKey,
} from "../shared/layout-authoring";
import { getUserPreferences } from "../shared/storage";

export function installLayoutAuthoring(): void {
  let writes: Promise<unknown> = Promise.resolve();
  // Older builds registered the Reddit script after a runtime grant. The manifest
  // now owns future injection; remove that registration when Chrome updates us.
  chrome.runtime.onInstalled.addListener(() => {
    void chrome.scripting?.unregisterContentScripts({ ids: [REDDIT_SCRIPT_ID] }).catch(() => {});
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    const type = message?.type;
    if (type !== "ALTVIEW_AUTHORING_OPEN_PANEL" && type !== "ALTVIEW_AUTHORING_SAVE" &&
        type !== "ALTVIEW_AUTHORING_ORIGINAL") return false;
    if (sender.frameId !== 0 || !sender.tab?.id || !sender.url) return false;
    const senderUrl = sender.url;
    const tabId = sender.tab.id;
    const key = redditLayoutKey(senderUrl);
    if (!key) return false;

    if (type === "ALTVIEW_AUTHORING_OPEN_PANEL") {
      // Opening must be the first operation in the click's message handler.
      void chrome.sidePanel.open({ windowId: sender.tab.windowId })
        .then(() => reply({ ok: true }), () => reply({ ok: false }));
      return true;
    }

    const write = writes.then(async () => {
      const [tab, prefs] = await Promise.all([chrome.tabs.get(tabId), getUserPreferences()]);
      if (tab.url !== senderUrl || !prefs.enabled) return { ok: false, reason: "This page is no longer active for authoring." };
      if (new URL(senderUrl).hostname !== "127.0.0.1" &&
          !await chrome.permissions.contains({ origins: [REDDIT_HOST_PERMISSION] })) {
        return { ok: false, reason: "Reddit access was removed." };
      }
      if (message.type === "ALTVIEW_AUTHORING_ORIGINAL" && typeof message.original === "boolean") {
        await chrome.storage.local.set({ [key + ":original"]: message.original });
        return { ok: true };
      }
      if (message.type !== "ALTVIEW_AUTHORING_SAVE") return { ok: false };
      const layout = readLayout(message.layout);
      if (!layout) return { ok: false, reason: "This layout could not be saved." };
      const current = readLayout((await chrome.storage.local.get(key))[key]);
      if (JSON.stringify(current) !== JSON.stringify(readLayout(message.expected))) {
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
