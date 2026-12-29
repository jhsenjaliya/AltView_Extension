import { installAdvancedCode } from "./advanced-code";
import { installLayoutAuthoring } from "./layout-authoring";
import { installLocalAiOverview } from "./research/research-engine";
import { installTelemetry } from "./telemetry";
import { ACTION_CLICKED_MESSAGE, adapterSafetyKey } from "../shared/constants";
import { getUserPreferences, STORAGE_KEYS } from "../shared/storage";

installLayoutAuthoring();
installAdvancedCode();
installTelemetry();
installLocalAiOverview();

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
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
    } catch (error) {
      console.warn("[AltView] setPanelBehavior failed:", error);
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  console.info("[myspace-assistant] Extension installed.");
  void configureSidePanel();
  void syncActionStateFromPreferences().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  void configureSidePanel();
  void syncActionStateFromPreferences().catch(() => {});
});

// Configure side panel behavior immediately at top-level
void configureSidePanel();

// The panel is opened from the click itself: Chrome grants activeTab only that way, not when it toggles
// the panel for the extension, and without the grant the panel cannot tell which site it is looking at.
if (typeof chrome !== "undefined" && chrome.action?.onClicked) {
  chrome.action.onClicked.addListener((tab) => {
    if (typeof tab?.windowId !== "number" || !chrome.sidePanel?.open) return;
    // No await before open(): it is only allowed while the click is still being handled.
    chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => {
      console.warn("[AltView] sidePanel.open failed:", error);
    });
    // A panel that is already open re-reads the tab it now has access to. Nobody listens otherwise.
    chrome.runtime.sendMessage?.({ type: ACTION_CLICKED_MESSAGE })?.catch(() => {});
  });
}

const CONTENT_SCRIPT_HOST_RE = /(?:^|\.)google\.[a-z.]+$|^vedapath\.app$|^localhost$|^127\.0\.0\.1$/;

chrome.tabs.onActivated.addListener((activeInfo) => {
  const notify = () => {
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
  };
  if (typeof chrome.tabs.get !== "function") {
    notify();
    return;
  }
  void chrome.tabs.get(activeInfo.tabId).then((tab) => {
    if (!tab?.url) return;
    try {
      const parsed = new URL(tab.url);
      if ((parsed.protocol === "https:" || parsed.protocol === "http:") &&
          CONTENT_SCRIPT_HOST_RE.test(parsed.hostname.toLowerCase())) {
        notify();
      }
    } catch {
      // Ignore non-standard tab URLs (chrome://, about:, etc.)
    }
  }).catch(() => {});
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "sync" || !changes[STORAGE_KEYS.USER_PREFERENCES]) {
    return;
  }

  const next = changes[STORAGE_KEYS.USER_PREFERENCES]
    ?.newValue as { enabled?: unknown } | undefined;
  const enabled = Boolean(next?.enabled);
  void updateActionState(enabled).catch(() => {});
});


/* Google layout safety: a tab whose layout was disabled after a failure gets a badge. */

const SAFETY_BADGE_COLOR = "#b45309";
const SAFETY_KEY_PREFIX = "adapterSafety:";
const safetyBadgedTabs = new Set<number>();
let safetyTabsHydrated: Promise<void> | null = null;

function hydrateSafetyTabs(): Promise<void> {
  if (safetyTabsHydrated) return safetyTabsHydrated;
  if (typeof chrome.storage.session?.get !== "function") {
    return Promise.resolve();
  }
  safetyTabsHydrated = chrome.storage.session.get(null).then((items) => {
    for (const key of Object.keys(items ?? {})) {
      if (!key.startsWith(SAFETY_KEY_PREFIX)) continue;
      const tabId = Number(key.slice(SAFETY_KEY_PREFIX.length));
      if (Number.isInteger(tabId)) safetyBadgedTabs.add(tabId);
    }
  }).catch(() => {
    safetyTabsHydrated = null;
  });
  return safetyTabsHydrated;
}

async function showAdapterSafety(tabId: number, state: string, reason: string | null): Promise<void> {
  safetyBadgedTabs.add(tabId);
  // State name and reason code only: nothing about the page is stored.
  await chrome.storage.session?.set({ [adapterSafetyKey(tabId)]: { state, reason } });
  if (!safetyBadgedTabs.has(tabId)) return;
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
  if (typeof chrome.storage.session?.get === "function") {
    await hydrateSafetyTabs();
    if (!safetyBadgedTabs.has(tabId)) return;
  }
  safetyBadgedTabs.delete(tabId);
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
