import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

let mockStorage: Record<string, unknown> = {};

vi.stubGlobal("chrome", {
  storage: {
    sync: {
      get: vi.fn(
        (key: string, cb: (items: Record<string, unknown>) => void) => {
          const result: Record<string, unknown> = {};
          if (key in mockStorage) {
            result[key] = mockStorage[key];
          }
          cb(result);
        },
      ),
      set: vi.fn(
        (items: Record<string, unknown>, cb?: () => void) => {
          Object.assign(mockStorage, items);
          cb?.();
        },
      ),
    },
    local: {
      get: vi.fn(
        (_key: string, cb: (items: Record<string, unknown>) => void) => {
          cb({});
        },
      ),
      set: vi.fn(
        (_items: Record<string, unknown>, cb?: () => void) => {
          cb?.();
        },
      ),
    },
  },
});

// Import after mocking chrome global
import {
  getUserPreferences,
  saveUserPreferences,
  STORAGE_KEYS,
} from "../../src/shared/storage";

describe("Preference propagation (T028)", () => {
  beforeEach(() => {
    mockStorage = {};
    vi.clearAllMocks();
  });

  it("loadPreferences returns valid preferences with correct defaults when storage is empty", async () => {
    const prefs = await getUserPreferences();

    // Core fields should match DEFAULT_PREFERENCES
    expect(prefs.enabled).toBe(DEFAULT_PREFERENCES.enabled);
    expect(prefs.panelWidthPx).toBe(DEFAULT_PREFERENCES.panelWidthPx);
    expect(prefs.panelHeightPx).toBe(DEFAULT_PREFERENCES.panelHeightPx);
    expect(prefs.panelTheme).toBe(DEFAULT_PREFERENCES.panelTheme);
    expect(prefs.maxAssistBoxes).toBe(DEFAULT_PREFERENCES.maxAssistBoxes);
    expect(prefs.panelSidePreference).toBe(DEFAULT_PREFERENCES.panelSidePreference);
    expect(prefs.blockedDomains).toEqual(DEFAULT_PREFERENCES.blockedDomains);
    // Usage/padding percents are derived from panel/whitespace dimensions
    // so they may differ from raw DEFAULT_PREFERENCES values
    expect(prefs.panelUsageWidthPercent).toBeGreaterThanOrEqual(40);
    expect(prefs.panelUsageWidthPercent).toBeLessThanOrEqual(88);
    expect(prefs.whitespacePaddingPercent).toBeGreaterThanOrEqual(0);
    expect(prefs.whitespacePaddingPercent).toBeLessThanOrEqual(20);
  });

  it("savePreferences with partial updates preserves other fields", async () => {
    // First save defaults so storage has a baseline
    await saveUserPreferences({});

    // Now update only panelTheme
    await saveUserPreferences({ panelTheme: "warm" });

    const saved = mockStorage[STORAGE_KEYS.USER_PREFERENCES] as Record<
      string,
      unknown
    >;
    expect(saved.panelTheme).toBe("warm");
    // Other fields should remain at defaults
    expect(saved.enabled).toBe(DEFAULT_PREFERENCES.enabled);
    expect(saved.panelWidthPx).toBe(DEFAULT_PREFERENCES.panelWidthPx);
    expect(saved.maxAssistBoxes).toBe(DEFAULT_PREFERENCES.maxAssistBoxes);
    expect(saved.panelSidePreference).toBe(
      DEFAULT_PREFERENCES.panelSidePreference,
    );
  });

  it("panelWidthPx is clamped to valid range (220-560)", async () => {
    // Below minimum
    await saveUserPreferences({ panelWidthPx: 100 });
    let saved = mockStorage[STORAGE_KEYS.USER_PREFERENCES] as Record<
      string,
      unknown
    >;
    expect(saved.panelWidthPx).toBe(220);

    mockStorage = {};

    // Above maximum
    await saveUserPreferences({ panelWidthPx: 1000 });
    saved = mockStorage[STORAGE_KEYS.USER_PREFERENCES] as Record<
      string,
      unknown
    >;
    expect(saved.panelWidthPx).toBe(560);

    mockStorage = {};

    // Within range
    await saveUserPreferences({ panelWidthPx: 400 });
    saved = mockStorage[STORAGE_KEYS.USER_PREFERENCES] as Record<
      string,
      unknown
    >;
    expect(saved.panelWidthPx).toBe(400);
  });

  it("maxAssistBoxes is clamped to 1-5", async () => {
    // Below minimum
    await saveUserPreferences({ maxAssistBoxes: 0 as 1 });
    let saved = mockStorage[STORAGE_KEYS.USER_PREFERENCES] as Record<
      string,
      unknown
    >;
    expect(saved.maxAssistBoxes).toBe(1);

    mockStorage = {};

    // Above maximum
    await saveUserPreferences({ maxAssistBoxes: 10 as 5 });
    saved = mockStorage[STORAGE_KEYS.USER_PREFERENCES] as Record<
      string,
      unknown
    >;
    expect(saved.maxAssistBoxes).toBe(5);

    mockStorage = {};

    // Within range
    await saveUserPreferences({ maxAssistBoxes: 3 });
    saved = mockStorage[STORAGE_KEYS.USER_PREFERENCES] as Record<
      string,
      unknown
    >;
    expect(saved.maxAssistBoxes).toBe(3);
  });

  it("blockedDomains changes propagate correctly", async () => {
    const domains = ["example.com", "blocked-site.org"];
    await saveUserPreferences({ blockedDomains: domains });

    const prefs = await getUserPreferences();
    expect(prefs.blockedDomains).toEqual(domains);

    // Update with a different list
    const updatedDomains = ["new-block.io"];
    await saveUserPreferences({ blockedDomains: updatedDomains });

    const updatedPrefs = await getUserPreferences();
    expect(updatedPrefs.blockedDomains).toEqual(updatedDomains);
    // Previous domains should be gone
    expect(updatedPrefs.blockedDomains).not.toContain("example.com");
  });
});
