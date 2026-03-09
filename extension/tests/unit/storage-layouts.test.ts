import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getPagePanelLayout,
  savePagePanelLayout,
  getDomainRememberedLayout,
  saveDomainRememberedLayout,
  getPageCloseSnooze,
  savePageCloseSnooze,
  migratePagePanelOverrides,
} from "../../src/shared/storage";

function createMockStorage() {
  const store: Record<string, unknown> = {};
  return {
    get: vi.fn((key: string, cb: (result: Record<string, unknown>) => void) => {
      cb({ [key]: store[key] });
    }),
    set: vi.fn((items: Record<string, unknown>, cb: () => void) => {
      Object.assign(store, items);
      cb();
    }),
    remove: vi.fn((_key: string, cb: () => void) => {
      cb();
    }),
    _store: store,
  };
}

let mockLocal: ReturnType<typeof createMockStorage>;

beforeEach(() => {
  mockLocal = createMockStorage();
  vi.stubGlobal("chrome", {
    storage: {
      local: mockLocal,
      sync: createMockStorage(),
    },
    runtime: { lastError: null },
  });
});

// --- PagePanelLayout Tests ---

describe("savePagePanelLayout / getPagePanelLayout", () => {
  it("saves and retrieves a layout by page key", async () => {
    await savePagePanelLayout("https://example.com/page?q=1", {
      width: 400,
      height: 300,
      panelXPercent: 70,
      panelYPercent: 20,
      horizontalAnchor: "right",
      verticalAnchor: "top",
      floatEnabled: false,
    });

    // Key should be normalized (no query)
    const layout = await getPagePanelLayout("https://example.com/page");
    expect(layout).not.toBeNull();
    expect(layout!.width).toBe(400);
    expect(layout!.height).toBe(300);
    expect(layout!.panelXPercent).toBe(70);
    expect(layout!.horizontalAnchor).toBe("right");
    expect(layout!.floatEnabled).toBe(false);
  });

  it("returns null for unknown page key", async () => {
    const layout = await getPagePanelLayout("https://unknown.com/page");
    expect(layout).toBeNull();
  });

  it("clamps width and height to valid range", async () => {
    await savePagePanelLayout("https://example.com/page", {
      width: 50,
      height: 50,
      panelXPercent: 50,
      panelYPercent: 50,
      horizontalAnchor: "right",
      verticalAnchor: "top",
      floatEnabled: false,
    });

    const layout = await getPagePanelLayout("https://example.com/page");
    expect(layout!.width).toBe(200); // LAYOUT_MIN_WIDTH
    expect(layout!.height).toBe(150); // LAYOUT_MIN_HEIGHT
  });

  it("evicts oldest entries when over 120 capacity", async () => {
    // Fill with 120 entries
    for (let i = 0; i < 121; i++) {
      await savePagePanelLayout(`https://example.com/page${i}`, {
        width: 300,
        height: 200,
        panelXPercent: 50,
        panelYPercent: 50,
        horizontalAnchor: "right",
        verticalAnchor: "top",
        floatEnabled: false,
      });
    }

    const stored = mockLocal._store["myspace_page_panel_layouts"] as Record<string, unknown>;
    expect(Object.keys(stored).length).toBeLessThanOrEqual(120);
  });
});

// --- DomainRememberedLayout Tests ---

describe("saveDomainRememberedLayout / getDomainRememberedLayout", () => {
  it("saves and retrieves a domain layout", async () => {
    await saveDomainRememberedLayout("example.com", {
      width: 350,
      height: 250,
      panelXPercent: 80,
      panelYPercent: 15,
      horizontalAnchor: "right",
      verticalAnchor: "top",
      floatEnabled: true,
    });

    const layout = await getDomainRememberedLayout("example.com");
    expect(layout).not.toBeNull();
    expect(layout!.width).toBe(350);
    expect(layout!.floatEnabled).toBe(true);
    expect(layout!.hostname).toBe("example.com");
  });

  it("returns null for unknown hostname", async () => {
    const layout = await getDomainRememberedLayout("unknown.com");
    expect(layout).toBeNull();
  });

  it("evicts oldest entries when over 60 capacity", async () => {
    for (let i = 0; i < 61; i++) {
      await saveDomainRememberedLayout(`host${i}.com`, {
        width: 300,
        height: 200,
        panelXPercent: 50,
        panelYPercent: 50,
        horizontalAnchor: "right",
        verticalAnchor: "top",
        floatEnabled: false,
      });
    }

    const stored = mockLocal._store["myspace_domain_layouts"] as Record<string, unknown>;
    expect(Object.keys(stored).length).toBeLessThanOrEqual(60);
  });
});

// --- PageCloseSnooze Tests ---

describe("savePageCloseSnooze / getPageCloseSnooze", () => {
  it("saves and retrieves a snooze record", async () => {
    const futureTime = new Date(Date.now() + 600_000).toISOString();
    await savePageCloseSnooze("https://example.com/page", {
      hiddenUntil: futureTime,
    });

    const snooze = await getPageCloseSnooze("https://example.com/page");
    expect(snooze).not.toBeNull();
    expect(snooze!.hiddenUntil).toBe(futureTime);
    expect(snooze!.pageKey).toBe("https://example.com/page");
  });

  it("returns null for unknown page key", async () => {
    const snooze = await getPageCloseSnooze("https://unknown.com/page");
    expect(snooze).toBeNull();
  });

  it("prunes expired entries on save", async () => {
    const pastTime = new Date(Date.now() - 60_000).toISOString();
    const futureTime = new Date(Date.now() + 600_000).toISOString();

    // Save an expired entry
    await savePageCloseSnooze("https://example.com/old", {
      hiddenUntil: pastTime,
    });

    // Save a valid entry — should prune the expired one
    await savePageCloseSnooze("https://example.com/new", {
      hiddenUntil: futureTime,
    });

    const stored = mockLocal._store["myspace_close_snoozes"] as Record<string, unknown>;
    expect(stored).not.toHaveProperty("https://example.com/old");
    expect(stored).toHaveProperty("https://example.com/new");
  });

  it("enforces 60-entry capacity", async () => {
    const futureTime = new Date(Date.now() + 600_000).toISOString();
    for (let i = 0; i < 61; i++) {
      await savePageCloseSnooze(`https://example.com/page${i}`, {
        hiddenUntil: futureTime,
      });
    }

    const stored = mockLocal._store["myspace_close_snoozes"] as Record<string, unknown>;
    expect(Object.keys(stored).length).toBeLessThanOrEqual(60);
  });
});

// --- Migration Tests ---

describe("migratePagePanelOverrides", () => {
  it("migrates old overrides to new layout format", async () => {
    mockLocal._store["myspace_page_panel_overrides"] = {
      "https://example.com/page?q=test": {
        pageKey: "https://example.com/page?q=test",
        width: 400,
        height: 300,
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    };

    // Reset module-level flag by importing fresh — we call it directly
    await migratePagePanelOverrides();

    const layouts = mockLocal._store["myspace_page_panel_layouts"] as Record<string, unknown>;
    // Key should be normalized (no query)
    expect(layouts).toHaveProperty("https://example.com/page");
    const layout = (layouts as Record<string, { width: number; height: number; horizontalAnchor: string }>)["https://example.com/page"];
    expect(layout.width).toBe(400);
    expect(layout.height).toBe(300);
    expect(layout.horizontalAnchor).toBe("right");
  });

  it("handles key collisions by keeping most recent", async () => {
    mockLocal._store["myspace_page_panel_overrides"] = {
      "https://example.com/page?q=old": {
        pageKey: "https://example.com/page?q=old",
        width: 300,
        height: 200,
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      "https://example.com/page?q=new": {
        pageKey: "https://example.com/page?q=new",
        width: 500,
        height: 400,
        updatedAt: "2026-02-01T00:00:00.000Z",
      },
    };

    await migratePagePanelOverrides();

    const layouts = mockLocal._store["myspace_page_panel_layouts"] as Record<string, { width: number }>;
    const layout = layouts["https://example.com/page"];
    expect(layout.width).toBe(500); // newer entry wins
  });

  it("does nothing when old overrides are empty", async () => {
    mockLocal._store["myspace_page_panel_overrides"] = {};

    await migratePagePanelOverrides();

    expect(mockLocal._store["myspace_page_panel_layouts"]).toBeUndefined();
  });

  it("skips entries below minimum dimensions", async () => {
    mockLocal._store["myspace_page_panel_overrides"] = {
      "https://example.com/tiny": {
        pageKey: "https://example.com/tiny",
        width: 100,
        height: 100,
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    };

    await migratePagePanelOverrides();

    const layouts = mockLocal._store["myspace_page_panel_layouts"] as Record<string, unknown> | undefined;
    if (layouts) {
      expect(layouts).not.toHaveProperty("https://example.com/tiny");
    }
  });
});
