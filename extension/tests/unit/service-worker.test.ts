import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

interface WorkerHarness {
  installed?: () => void;
  storageChanged?: (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => void;
  setBadgeText: Mock;
  setBadgeBackgroundColor: Mock;
  setTitle: Mock;
  setPanelBehavior: Mock;
}

function installWorkerChrome(enabled: boolean): WorkerHarness {
  const harness: WorkerHarness = {
    setBadgeText: vi.fn().mockResolvedValue(undefined),
    setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
    setTitle: vi.fn().mockResolvedValue(undefined),
    setPanelBehavior: vi.fn().mockResolvedValue(undefined),
  };
  const sync = {
    get: vi.fn((key: string, callback: (value: Record<string, unknown>) => void) => {
      callback({ [key]: { enabled } });
    }),
    set: vi.fn((_value: Record<string, unknown>, callback: () => void) => callback()),
  };

  vi.stubGlobal("chrome", {
    action: {
      setBadgeText: harness.setBadgeText,
      setBadgeBackgroundColor: harness.setBadgeBackgroundColor,
      setTitle: harness.setTitle,
      onClicked: { addListener: vi.fn() },
    },
    sidePanel: {
      setPanelBehavior: harness.setPanelBehavior,
    },
    runtime: {
      onInstalled: {
        addListener: (listener: () => void) => {
          harness.installed = listener;
        },
      },
      onStartup: { addListener: vi.fn() },
      onMessage: { addListener: vi.fn() },
    },
    tabs: {
      onActivated: { addListener: vi.fn() },
    },
    storage: {
      sync,
      local: sync,
      onChanged: {
        addListener: (
          listener: (
            changes: Record<string, chrome.storage.StorageChange>,
            areaName: string,
          ) => void,
        ) => {
          harness.storageChanged = listener;
        },
      },
    },
  } as unknown as typeof chrome);
  return harness;
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("service worker action state", () => {
  it("synchronizes the OFF badge and title from saved preferences", async () => {
    // Dynamic import is required so this side-effect module registers against the fresh Chrome stub.
    const harness = installWorkerChrome(false);
    await import("../../src/background/service-worker");

    harness.installed?.();

    await vi.waitFor(() => {
      expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "OFF" });
      expect(harness.setTitle).toHaveBeenCalledWith({
        title: "AltView is disabled. Click to open side panel.",
      });
    });
  });

  it("opens the side panel from the click itself, so Chrome grants access to the tab", async () => {
    const harness = installWorkerChrome(false);
    await import("../../src/background/service-worker");

    expect(harness.setPanelBehavior).toHaveBeenCalledWith({
      openPanelOnActionClick: false,
    });
  });

  it("updates the badge when synchronized preferences change", async () => {
    const harness = installWorkerChrome(false);
    // Dynamic import is required so this side-effect module registers against the fresh Chrome stub.
    await import("../../src/background/service-worker");

    harness.storageChanged?.(
      {
        myspace_user_preferences: {
          newValue: { enabled: true },
        },
      },
      "sync",
    );

    await vi.waitFor(() => {
      expect(harness.setBadgeText).toHaveBeenCalledWith({ text: "ON" });
      expect(harness.setTitle).toHaveBeenCalledWith({
        title: "AltView is enabled. Click to open side panel.",
      });
    });
  });
});

describe("service worker Google layout safety badge", () => {
  type MessageListener = (message: unknown, sender: { tab?: { id?: number } }) => unknown;

  function installSafetyChrome() {
    const messageListeners: MessageListener[] = [];
    const harness = {
      setBadgeText: vi.fn().mockResolvedValue(undefined),
      setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
      setTitle: vi.fn().mockResolvedValue(undefined),
      sessionSet: vi.fn().mockResolvedValue(undefined),
      sessionRemove: vi.fn().mockResolvedValue(undefined),
      updated: undefined as ((tabId: number, changeInfo: { status?: string }) => void) | undefined,
      removed: undefined as ((tabId: number) => void) | undefined,
      send: (message: unknown, tabId?: number) =>
        messageListeners.map((listener) => listener(message, { tab: tabId === undefined ? undefined : { id: tabId } })),
    };
    const sync = {
      get: vi.fn((key: string, callback: (value: Record<string, unknown>) => void) => callback({ [key]: { enabled: true } })),
      set: vi.fn((_value: Record<string, unknown>, callback: () => void) => callback()),
    };
    vi.stubGlobal("chrome", {
      action: {
        setBadgeText: harness.setBadgeText,
        setBadgeBackgroundColor: harness.setBadgeBackgroundColor,
        setTitle: harness.setTitle,
        onClicked: { addListener: vi.fn() },
      },
      sidePanel: { setPanelBehavior: vi.fn().mockResolvedValue(undefined) },
      runtime: {
        onInstalled: { addListener: vi.fn() },
        onStartup: { addListener: vi.fn() },
        onMessage: { addListener: (listener: MessageListener) => messageListeners.push(listener) },
      },
      tabs: {
        onActivated: { addListener: vi.fn() },
        onUpdated: { addListener: (listener: typeof harness.updated) => { harness.updated = listener; } },
        onRemoved: { addListener: (listener: typeof harness.removed) => { harness.removed = listener; } },
      },
      storage: {
        sync,
        local: sync,
        session: { set: harness.sessionSet, remove: harness.sessionRemove },
        onChanged: { addListener: vi.fn() },
      },
    } as unknown as typeof chrome);
    return harness;
  }

  it("badges only the tab whose layout was disabled and stores the state name and reason code", async () => {
    const harness = installSafetyChrome();
    await import("../../src/background/service-worker");

    harness.send({ type: "MYSPACE_ASSIST_ADAPTER_SAFETY", state: "disabled", reason: "POST_APPLY_OVERLAP" }, 7);

    await vi.waitFor(() => {
      expect(harness.sessionSet).toHaveBeenCalledWith({ "adapterSafety:7": { state: "disabled", reason: "POST_APPLY_OVERLAP" } });
      expect(harness.setBadgeText).toHaveBeenCalledWith({ tabId: 7, text: "!" });
      expect(harness.setTitle).toHaveBeenCalledWith(expect.objectContaining({ tabId: 7, title: expect.stringContaining("Reload") }));
    });
  });

  it("ignores states that are not terminal and messages without a tab", async () => {
    const harness = installSafetyChrome();
    await import("../../src/background/service-worker");

    harness.send({ type: "MYSPACE_ASSIST_ADAPTER_SAFETY", state: "declined", reason: "AMBIGUOUS_AI_COMPONENT" }, 7);
    harness.send({ type: "MYSPACE_ASSIST_ADAPTER_SAFETY", state: "disabled", reason: "POST_APPLY_OVERLAP" });
    await Promise.resolve();

    expect(harness.sessionSet).not.toHaveBeenCalled();
    expect(harness.setBadgeText).not.toHaveBeenCalledWith(expect.objectContaining({ text: "!" }));
  });

  it("clears the tab's badge when it loads a new document or closes", async () => {
    const harness = installSafetyChrome();
    await import("../../src/background/service-worker");

    harness.updated?.(7, { status: "complete" });
    expect(harness.sessionRemove).not.toHaveBeenCalled();
    harness.updated?.(7, { status: "loading" });
    await vi.waitFor(() => {
      expect(harness.sessionRemove).toHaveBeenCalledWith("adapterSafety:7");
      expect(harness.setBadgeText).toHaveBeenCalledWith({ tabId: 7, text: null });
    });
    harness.removed?.(8);
    await vi.waitFor(() => expect(harness.sessionRemove).toHaveBeenCalledWith("adapterSafety:8"));
    expect(harness.setBadgeText).not.toHaveBeenCalledWith({ tabId: 8, text: null });
  });
});
