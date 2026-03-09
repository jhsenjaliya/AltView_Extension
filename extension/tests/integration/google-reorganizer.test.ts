import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// ---------------------------------------------------------------------------
// Chrome API stubs — must be registered before importing modules that
// reference `chrome.*` at the top level or during construction.
// ---------------------------------------------------------------------------

// jsdom does not provide ResizeObserver — provide a minimal stub.
vi.stubGlobal("ResizeObserver", class {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
});

vi.stubGlobal("chrome", {
  storage: {
    sync: { get: vi.fn((_key, cb) => cb({})), set: vi.fn((_val, cb) => cb()) },
    local: { get: vi.fn((_key, cb) => cb({})), set: vi.fn((_val, cb) => cb()) },
    onChanged: { addListener: vi.fn() },
  },
  runtime: {
    lastError: null,
    onMessage: { addListener: vi.fn() },
    sendMessage: vi.fn(),
  },
  tabs: { query: vi.fn(), sendMessage: vi.fn() },
});

// ---------------------------------------------------------------------------
// Mock heavy dependencies so the reorganizer can be tested in isolation.
// ---------------------------------------------------------------------------

// google-detector — avoid real DOM traversal
vi.mock("../../src/content/google-detector", () => ({
  detectGoogleSearchSections: vi.fn(() => ({ sections: [], stats: {} })),
}));

// google-relocator — avoid real DOM manipulation
vi.mock("../../src/content/google-relocator", () => ({
  relocateSections: vi.fn(),
  restoreAllSections: vi.fn(),
  getRelocationCount: vi.fn(() => 0),
  clearRelocations: vi.fn(),
}));

// google-side-panel — lightweight stubs
vi.mock("../../src/content/google-side-panel", () => ({
  createSidePanel: vi.fn(() => document.createElement("div")),
  removeSidePanel: vi.fn(),
  getSidePanel: vi.fn(() => null),
  updatePanelWidth: vi.fn(),
  showPanel: vi.fn(),
  hidePanel: vi.fn(),
}));

// storage — return defaults
vi.mock("../../src/shared/storage", () => ({
  getUserPreferences: vi.fn(async () => ({ reorganizerEnabled: true })),
  getReorganizerState: vi.fn(async () => ({
    enabled: true,
    sessionCount: 0,
    itemsMovedTotal: 0,
    lastActiveAt: "",
  })),
  saveReorganizerState: vi.fn(async () => {}),
}));

// Now import the class under test (after all mocks are in place)
import { GoogleReorganizer } from "../../src/content/google-reorganizer";

// ---------------------------------------------------------------------------
// Environment helpers
// ---------------------------------------------------------------------------

function stubMatchMedia(): void {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

/**
 * Set `window.location` to a given URL.
 * jsdom allows overriding via `Object.defineProperty` on the `window` object.
 */
function setLocation(url: string): void {
  const parsed = new URL(url);
  Object.defineProperty(window, "location", {
    writable: true,
    configurable: true,
    value: {
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
      href: parsed.href,
      origin: parsed.origin,
      protocol: parsed.protocol,
      host: parsed.host,
      port: parsed.port,
    },
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GoogleReorganizer — integration", () => {
  beforeEach(() => {
    stubMatchMedia();
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  // 1.
  it("does not activate on non-Google pages", async () => {
    setLocation("https://www.example.com/search?q=test");

    const reorg = new GoogleReorganizer();
    await reorg.start();

    const status = reorg.getStatus();
    // active should remain false because the page is not a Google search page
    expect(status.active).toBe(false);

    reorg.destroy();
  });

  // 2.
  it("getStatus() returns enabled:true by default", () => {
    const reorg = new GoogleReorganizer();
    const status = reorg.getStatus();

    expect(status.enabled).toBe(true);

    reorg.destroy();
  });

  // 3.
  it("destroy() cleans up without errors", async () => {
    setLocation("https://www.google.com/search?q=vitest");

    const reorg = new GoogleReorganizer();
    await reorg.start();

    // destroy should not throw
    expect(() => reorg.destroy()).not.toThrow();

    // After destruction, calling destroy again should also be safe (idempotent)
    expect(() => reorg.destroy()).not.toThrow();
  });
});
