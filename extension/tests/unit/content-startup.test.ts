import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

// Importing the content script into a loading document leaves its bootstrap waiting for
// DOMContentLoaded. Each test dispatches that event, which starts every runtime an earlier
// import left waiting, so this file keeps to tests that dispatch it.

type StorageListener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;

function installChrome(): void {
  const get = (_keys: unknown, cb?: (res: Record<string, unknown>) => void) => (cb ? cb({}) : Promise.resolve({}));
  const set = (_val: unknown, cb?: () => void) => (cb ? cb() : Promise.resolve());
  vi.stubGlobal("chrome", {
    runtime: {
      sendMessage: vi.fn().mockResolvedValue({ ok: true }),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    storage: {
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      sync: { get: vi.fn(get), set: vi.fn(set) },
      local: { get: vi.fn(get), set: vi.fn(set) },
    },
  } as unknown as typeof chrome);
}

const listeners = (): StorageListener[] =>
  (chrome.storage.onChanged.addListener as Mock).mock.calls.map((call) => call[0] as StorageListener);
const reads = (): number => (chrome.storage.sync.get as Mock).mock.calls.length;

beforeEach(() => {
  vi.resetModules();
  Object.defineProperty(document, "readyState", { configurable: true, value: "loading" });
  installChrome();
});

afterEach(() => {
  // Discards the runtime the bootstrap started.
  window.dispatchEvent(new Event("pagehide"));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("content script startup", () => {
  it("reads settings while the page parses and starts with that read at DOMContentLoaded", async () => {
    await import("../../src/content/index");
    expect(reads()).toBe(1);
    expect(listeners()).toHaveLength(1);

    document.dispatchEvent(new Event("DOMContentLoaded"));
    // The runtime adds its own storage listener once it has the settings.
    await vi.waitFor(() => expect(listeners()).toHaveLength(2));
    expect(reads()).toBe(1);
    expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledWith(listeners()[0]);
  });

  it("reads settings again at DOMContentLoaded when one was saved while the page parsed", async () => {
    await import("../../src/content/index");
    listeners()[0]!({ myspace_user_preferences: { newValue: { enabled: false } } }, "sync");

    document.dispatchEvent(new Event("DOMContentLoaded"));
    await vi.waitFor(() => expect(listeners()).toHaveLength(2));
    expect(reads()).toBe(2);
  });
});
