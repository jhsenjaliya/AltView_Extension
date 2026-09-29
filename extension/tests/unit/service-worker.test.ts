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

  it("configures the side panel to open on action click", async () => {
    const harness = installWorkerChrome(false);
    await import("../../src/background/service-worker");

    expect(harness.setPanelBehavior).toHaveBeenCalledWith({
      openPanelOnActionClick: true,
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
