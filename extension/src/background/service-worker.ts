import { contentApiServer } from "./content-api-server";
import { fetchAds } from "./ad-server";
import { getUserPreferences, STORAGE_KEYS } from "../shared/storage";
import type { ContentRequestPayload } from "../shared/types";
import type { AdRequestPayload } from "../shared/ad-types";

const ENABLED_BADGE_COLOR = "#2f855a";
const DISABLED_BADGE_COLOR = "#6b7280";

async function updateActionState(enabled: boolean): Promise<void> {
  await chrome.action.setBadgeText({
    text: enabled ? "ON" : "OFF",
  });
  await chrome.action.setBadgeBackgroundColor({
    color: enabled ? ENABLED_BADGE_COLOR : DISABLED_BADGE_COLOR,
  });
  await chrome.action.setTitle({
    title: enabled
      ? "MySpace Assistant is enabled. Click to open config."
      : "MySpace Assistant is disabled. Click to open config.",
  });
}

async function syncActionStateFromPreferences(): Promise<void> {
  const prefs = await getUserPreferences();
  await updateActionState(Boolean(prefs.enabled));
}

async function openInlineConfigPopup(): Promise<void> {
  const actionWithPopup = chrome.action as typeof chrome.action & {
    openPopup?: () => Promise<void>;
  };

  if (typeof actionWithPopup.openPopup === "function") {
    await chrome.action.setPopup({ popup: "config.html" });
    await actionWithPopup.openPopup();
    return;
  }

  await chrome.tabs.create({
    url: chrome.runtime.getURL("config.html"),
  });
}

async function clearActionPopup(): Promise<void> {
  await chrome.action.setPopup({ popup: "" });
}

chrome.runtime.onInstalled.addListener(() => {
  console.info("[myspace-assistant] Extension installed.");
  void syncActionStateFromPreferences();
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  void chrome.tabs
    .sendMessage(activeInfo.tabId, {
      type: "MYSPACE_ASSIST_TAB_ACTIVATED",
    })
    .catch((error: unknown) => {
      const message =
        error instanceof Error ? error.message : String(error ?? "");
      if (!message.includes("Receiving end does not exist")) {
        console.warn("[myspace-assistant] tab activation message failed", message);
      }
    });
});

chrome.runtime.onStartup.addListener(() => {
  void syncActionStateFromPreferences();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "sync" || !changes[STORAGE_KEYS.USER_PREFERENCES]) {
    return;
  }

  const next = changes[STORAGE_KEYS.USER_PREFERENCES]
    ?.newValue as { enabled?: unknown } | undefined;
  const enabled = Boolean(next?.enabled);
  void updateActionState(enabled);
});

chrome.action.onClicked.addListener(() => {
  void openInlineConfigPopup();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "MYSPACE_ASSIST_CONFIG_POPUP_READY") {
    void clearActionPopup();
    sendResponse({
      ok: true,
    });
    return false;
  }

  if (message?.type === "MYSPACE_ASSIST_AD_REQUEST") {
    const adPayload = message.payload as AdRequestPayload;
    void fetchAds(adPayload)
      .then((response) => sendResponse({ ok: true, response }))
      .catch((error: unknown) => {
        const messageText = error instanceof Error ? error.message : String(error ?? "UNKNOWN_ERROR");
        sendResponse({ ok: false, error: messageText });
      });
    return true;
  }

  if (message?.type !== "MYSPACE_ASSIST_CONTENT_REQUEST") {
    return false;
  }

  const payload = message.payload as ContentRequestPayload | undefined;

  if (!payload) {
    sendResponse({
      ok: false,
      error: "MISSING_PAYLOAD",
    });
    return false;
  }

  void contentApiServer
    .enqueue(payload)
    .then((response) => {
      sendResponse({
        ok: true,
        response,
      });
    })
    .catch((error: unknown) => {
      const messageText =
        error instanceof Error ? error.message : String(error ?? "UNKNOWN_ERROR");
      sendResponse({
        ok: false,
        error: messageText,
      });
    });

  return true;
});
