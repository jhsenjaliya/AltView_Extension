import { contentApiServer } from "./content-api-server";
import { getUserPreferences, STORAGE_KEYS } from "../shared/storage";
import type { ContentRequestPayload } from "../shared/types";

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
      ? "AltView is enabled. Click to open side panel."
      : "AltView is disabled. Click to open side panel.",
  });
}

async function syncActionStateFromPreferences(): Promise<void> {
  const prefs = await getUserPreferences();
  await updateActionState(Boolean(prefs.enabled));
}


async function configureSidePanel(): Promise<void> {
  if (typeof chrome !== "undefined" && chrome.sidePanel?.setPanelBehavior) {
    try {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    } catch (error) {
      console.warn("[AltView] setPanelBehavior failed:", error);
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  console.info("[myspace-assistant] Extension installed.");
  void configureSidePanel();
  void syncActionStateFromPreferences();
});

chrome.runtime.onStartup.addListener(() => {
  void configureSidePanel();
  void syncActionStateFromPreferences();
});

// Configure side panel behavior immediately at top-level
void configureSidePanel();

// Fallback action click listener if setPanelBehavior has not yet taken effect
if (typeof chrome !== "undefined" && chrome.action?.onClicked) {
  chrome.action.onClicked.addListener(async (tab) => {
    if (typeof tab?.windowId === "number" && chrome.sidePanel?.open) {
      try {
        await chrome.sidePanel.open({ windowId: tab.windowId });
      } catch (error) {
        console.warn("[AltView] sidePanel.open failed:", error);
      }
    }
  });
}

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


chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {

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

/* Google layout safety: a tab whose layout was disabled after a failure gets a badge. */

const SAFETY_BADGE_COLOR = "#b45309";

export function adapterSafetyKey(tabId: number): string {
  return `adapterSafety:${tabId}`;
}

async function showAdapterSafety(tabId: number, state: string, reason: string | null): Promise<void> {
  // State name and reason code only: nothing about the page is stored.
  await chrome.storage.session?.set({ [adapterSafetyKey(tabId)]: { state, reason } });
  await chrome.action.setBadgeText({ tabId, text: "!" });
  await chrome.action.setBadgeBackgroundColor({ tabId, color: SAFETY_BADGE_COLOR });
  await chrome.action.setTitle({
    tabId,
    title: state === "restoration-incomplete"
      ? "AltView restored Google's layout on this page, but some content may be out of place. Reload to try again."
      : "AltView left this page as Google made it after a layout problem. Reload to try again.",
  });
}

async function clearAdapterSafety(tabId: number, tabClosed: boolean): Promise<void> {
  await chrome.storage.session?.remove(adapterSafetyKey(tabId));
  if (tabClosed) return;
  // A null value drops the tab's override so the global badge and title show again.
  await chrome.action.setBadgeText({ tabId, text: null as unknown as string });
  await chrome.action.setTitle({ tabId, title: null as unknown as string });
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== "MYSPACE_ASSIST_ADAPTER_SAFETY") {
    return false;
  }
  const tabId = sender?.tab?.id;
  const state = message.state;
  if (typeof tabId === "number" && (state === "disabled" || state === "restoration-incomplete")) {
    const reason = typeof message.reason === "string" ? message.reason : null;
    void showAdapterSafety(tabId, state, reason).catch(() => {});
  }
  return false;
});

// The latch lasts for one document: a tab that loads a new one starts clean.
chrome.tabs.onUpdated?.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    void clearAdapterSafety(tabId, false).catch(() => {});
  }
});

chrome.tabs.onRemoved?.addListener((tabId) => {
  void clearAdapterSafety(tabId, true).catch(() => {});
});
