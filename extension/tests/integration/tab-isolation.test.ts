import { beforeEach, describe, expect, it } from "vitest";

/**
 * TabContextStore: a minimal per-tab state tracker used to verify
 * Constitution Principle III — each browser tab must be isolated.
 */
class TabContextStore {
  private contexts = new Map<
    number,
    { domain: string; errorState: string | null; placementDecided: boolean }
  >();

  register(tabId: number, domain: string): void {
    this.contexts.set(tabId, {
      domain,
      errorState: null,
      placementDecided: false,
    });
  }

  setError(tabId: number, error: string): void {
    const ctx = this.contexts.get(tabId);
    if (ctx) {
      ctx.errorState = error;
    }
  }

  clearError(tabId: number): void {
    const ctx = this.contexts.get(tabId);
    if (ctx) {
      ctx.errorState = null;
    }
  }

  setPlacementDecided(tabId: number, decided: boolean): void {
    const ctx = this.contexts.get(tabId);
    if (ctx) {
      ctx.placementDecided = decided;
    }
  }

  getError(tabId: number): string | null {
    return this.contexts.get(tabId)?.errorState ?? null;
  }

  getDomain(tabId: number): string | undefined {
    return this.contexts.get(tabId)?.domain;
  }

  isPlacementDecided(tabId: number): boolean {
    return this.contexts.get(tabId)?.placementDecided ?? false;
  }

  hasTab(tabId: number): boolean {
    return this.contexts.has(tabId);
  }

  cleanup(tabId: number): void {
    this.contexts.delete(tabId);
  }

  get size(): number {
    return this.contexts.size;
  }
}

describe("Tab isolation — Constitution Principle III (T038)", () => {
  let store: TabContextStore;

  beforeEach(() => {
    store = new TabContextStore();
  });

  it("error state tracking per tab does not leak across tabs", () => {
    store.register(1, "example.com");
    store.register(2, "another.com");

    store.setError(1, "DETECTION_FAILED");

    expect(store.getError(1)).toBe("DETECTION_FAILED");
    expect(store.getError(2)).toBeNull();
  });

  it("each tab context is independent", () => {
    store.register(10, "site-a.com");
    store.register(20, "site-b.com");

    expect(store.getDomain(10)).toBe("site-a.com");
    expect(store.getDomain(20)).toBe("site-b.com");

    store.setError(10, "PLACEMENT_OVERFLOW");
    store.setPlacementDecided(20, true);

    // Tab 10 has error but no placement decision
    expect(store.getError(10)).toBe("PLACEMENT_OVERFLOW");
    expect(store.isPlacementDecided(10)).toBe(false);

    // Tab 20 has placement decision but no error
    expect(store.getError(20)).toBeNull();
    expect(store.isPlacementDecided(20)).toBe(true);
  });

  it("two tabs with different domains get independent placement decisions", () => {
    const tab1 = 100;
    const tab2 = 200;

    store.register(tab1, "google.com");
    store.register(tab2, "github.com");

    // Simulate: tab1 gets a successful placement
    store.setPlacementDecided(tab1, true);

    // Simulate: tab2 encounters an error
    store.setError(tab2, "NO_WHITESPACE");

    // Verify independence
    expect(store.isPlacementDecided(tab1)).toBe(true);
    expect(store.getError(tab1)).toBeNull();

    expect(store.isPlacementDecided(tab2)).toBe(false);
    expect(store.getError(tab2)).toBe("NO_WHITESPACE");
  });

  it("tab cleanup removes only the target tab's state", () => {
    store.register(1, "keep-me.com");
    store.register(2, "remove-me.com");
    store.register(3, "also-keep.com");

    store.setError(1, "SOME_ERROR");
    store.setPlacementDecided(3, true);

    expect(store.size).toBe(3);

    store.cleanup(2);

    expect(store.size).toBe(2);
    expect(store.hasTab(1)).toBe(true);
    expect(store.hasTab(2)).toBe(false);
    expect(store.hasTab(3)).toBe(true);

    // Remaining tabs are unaffected
    expect(store.getError(1)).toBe("SOME_ERROR");
    expect(store.isPlacementDecided(3)).toBe(true);
  });

  it("accessing a cleaned-up tab returns safe defaults", () => {
    store.register(42, "transient.com");
    store.setError(42, "TIMEOUT");
    store.cleanup(42);

    expect(store.getError(42)).toBeNull();
    expect(store.getDomain(42)).toBeUndefined();
    expect(store.isPlacementDecided(42)).toBe(false);
    expect(store.hasTab(42)).toBe(false);
  });
});
