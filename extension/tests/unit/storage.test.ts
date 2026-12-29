import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getUserPreferences,
  saveUserPreferences,
} from "../../src/shared/storage";

interface StorageState {
  myspace_user_preferences?: Record<string, unknown>;
}

function installStorage(initial: Record<string, unknown>): StorageState {
  const state: StorageState = {
    myspace_user_preferences: initial,
  };
  const get = vi.fn((key: string, callback: (value: StorageState) => void) => {
    callback({ [key]: state[key as keyof StorageState] });
  });
  const set = vi.fn((value: StorageState, callback: () => void) => {
    Object.assign(state, value);
    callback();
  });
  vi.stubGlobal("chrome", {
    runtime: {},
    storage: {
      sync: { get, set },
      local: { get, set },
    },
  } as unknown as typeof chrome);
  return state;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("preference storage migration", () => {
  it.each([
    [undefined, "side"], ["side", "side"], ["edge", "edge"], ["results", "results"], ["invalid", "side"], [null, "side"],
  ])("validates and round-trips the extra sections setting %s", async (stored, expected) => {
    installStorage({ googleSearchExtraSections: stored });
    expect((await getUserPreferences()).googleSearchExtraSections).toBe(expected);
    await saveUserPreferences({ googleSearchExtraSections: "results" });
    expect((await getUserPreferences()).googleSearchExtraSections).toBe("results");
  });

  it.each([
    [{ googleSearchVideosPlacement: "results", googleSearchPeopleAlsoAskPlacement: "results", googleSearchRelatedSearchesPlacement: "results" }, "results"],
    [{ googleSearchVideosPlacement: "edge", googleSearchPeopleAlsoAskPlacement: "edge", googleSearchRelatedSearchesPlacement: "edge" }, "side"],
    [{ googleSearchVideosPlacement: "results", googleSearchPeopleAlsoAskPlacement: "edge", googleSearchRelatedSearchesPlacement: "right-when-available" }, "side"],
  ])("migrates the earlier per-section placements %j", async (legacy, expected) => {
    installStorage(legacy);
    expect((await getUserPreferences()).googleSearchExtraSections).toBe(expected);
  });

  it("validates the other Google layout preferences", async () => {
    installStorage({
      googleSearchRelatedSearchesPopup: "false",
      googleSearchTimeFilter: "no",
      googleSearchAutoExpandAiOverview: 0,
      googleSearchResultDensity: "tiny",
      googleSearchMaximizeContentSpace: "yes",
    });
    expect(await getUserPreferences()).toMatchObject({
      googleSearchRelatedSearchesPopup: true,
      googleSearchTimeFilter: true,
      googleSearchAutoExpandAiOverview: true,
      googleSearchResultDensity: "native",
      googleSearchMaximizeContentSpace: false,
    });
    await saveUserPreferences({
      googleSearchRelatedSearchesPopup: false,
      googleSearchTimeFilter: false,
      googleSearchAutoExpandAiOverview: false,
      googleSearchResultDensity: "native",
      googleSearchMaximizeContentSpace: true,
      googleSearchAiOverviewWidthPct: 34.7222,
    });
    expect(await getUserPreferences()).toMatchObject({
      googleSearchRelatedSearchesPopup: false,
      googleSearchTimeFilter: false,
      googleSearchAutoExpandAiOverview: false,
      googleSearchResultDensity: "native",
      googleSearchMaximizeContentSpace: true,
      googleSearchAiOverviewWidthPct: 34.72,
    });

    installStorage({ googleSearchAiOverviewWidthPct: 2 });
    expect((await getUserPreferences()).googleSearchAiOverviewWidthPct).toBe(10);
    installStorage({ googleSearchAiOverviewWidthPct: 250 });
    expect((await getUserPreferences()).googleSearchAiOverviewWidthPct).toBe(100);
    installStorage({ googleSearchAiOverviewWidthPct: "wide" });
    expect((await getUserPreferences()).googleSearchAiOverviewWidthPct).toBeNull();
  });

  it.each([undefined, "left", "right", "invalid", null])("validates the Google AI side setting %s", async (side) => {
    installStorage({ googleSearchAiOverviewSide: side, preferencesVersion: 2 });
    expect((await getUserPreferences()).googleSearchAiOverviewSide).toBe(side === "left" ? "left" : "right");
    await saveUserPreferences({ googleSearchAiOverviewSide: "left" });
    expect((await getUserPreferences()).googleSearchAiOverviewSide).toBe("left");
  });
  it("moves preferences saved before version 2 off the old left default once", async () => {
    installStorage({ googleSearchAiOverviewSide: "left", enabled: false });
    expect(await getUserPreferences()).toMatchObject({ googleSearchAiOverviewSide: "right", enabled: false });
    await saveUserPreferences({ googleSearchAiOverviewSide: "left" });
    expect((await getUserPreferences()).googleSearchAiOverviewSide).toBe("left");
  });

  it("reads my content as off when it was never saved, and keeps an explicit choice", async () => {
    installStorage({ domainSettings: { "example.com": { contentBoxesEnabled: true } }, preferencesVersion: 2 });
    expect((await getUserPreferences()).myContentEnabled).toBe(false);
    await saveUserPreferences({ myContentEnabled: true });
    expect((await getUserPreferences()).myContentEnabled).toBe(true);
  });

  it("applies quick successive saves in order without losing either", async () => {
    installStorage({});
    await Promise.all([
      saveUserPreferences({ panelTheme: "mist" }),
      saveUserPreferences({ maxAssistBoxes: 3 }),
    ]);
    expect(await getUserPreferences()).toMatchObject({ panelTheme: "mist", maxAssistBoxes: 3 });
  });

  it("normalizes partial domain overrides without granting a neighboring permission", async () => {
    installStorage({
      allowedDomains: ["google.com"],
      domainSettings: {
        " WWW.Google.COM. ": { alternateViewEnabled: false },
        "bad..domain": { contentBoxesEnabled: true },
        "example.com": { contentBoxesEnabled: "true", alternateViewEnabled: null },
      },
    });
    expect((await getUserPreferences()).domainSettings).toEqual({
      "google.com": { alternateViewEnabled: false }, "example.com": {},
    });
  });

  it("fails closed when imported URL limits are malformed instead of granting the entire domain", async () => {
    installStorage({ domainSettings: {
      "example.com": { contentBoxesEnabled: true, contentBoxUrlPatterns: ["["] },
      "other.test": { contentBoxesEnabled: true, contentBoxUrlPatterns: ["/guides/", 12] },
    } });
    expect((await getUserPreferences()).domainSettings).toEqual({
      "example.com": { contentBoxesEnabled: false }, "other.test": { contentBoxesEnabled: false },
    });
  });

  it("defaults old settings to no URL grants or Site View exclusions, preserving saved preferences", async () => {
    installStorage({
      siteRestructuringEnabled: false,
      disabledSiteAdapters: ["google-search-ai-overview:www.google.com"],
      allowedDomains: ["example.com"],
      blockedDomains: ["private.example.com"],
      contentSource: "hybrid",
      enabledContentTypes: ["remote", "calendar"],
      remoteEndpoint: "https://provider.example/cards",
      providerRecommendationsEnabled: false,
    });
    expect(await getUserPreferences()).toMatchObject({
      allowedUrlPatterns: [],
      siteViewsExcludedDomains: [],
      siteRestructuringEnabled: false,
      allowedDomains: ["example.com"],
      blockedDomains: ["private.example.com"],
      disabledSiteAdapters: ["google-search-ai-overview:www.google.com"],
      enabledContentTypes: ["calendar"],
    });
  });

  it("rejects malformed imported rules and round-trips new settings", async () => {
    const storage = installStorage({
      allowedUrlPatterns: ["[", "", 12, "^https://docs[.]example/"],
      siteViewsExcludedDomains: ["google.com", false, " "],
    });
    expect(await getUserPreferences()).toMatchObject({
      allowedUrlPatterns: ["^https://docs[.]example/"],
      siteViewsExcludedDomains: ["google.com"],
    });
    await saveUserPreferences({
      allowedUrlPatterns: ["(", "^https://example[.]com/"],
      siteViewsExcludedDomains: ["google.co.uk"],
    });
    expect(storage.myspace_user_preferences).toMatchObject({
      allowedUrlPatterns: ["^https://example[.]com/"],
      siteViewsExcludedDomains: ["google.co.uk"],
    });
  });

  it("normalizes mirrored legacy usage fields to one rounded occupancy value", async () => {
    installStorage({
      panelUsageWidthPercent: 42,
      panelUsageHeightPercent: 77,
    });

    const preferences = await getUserPreferences();

    expect(preferences.panelOccupancyPercent).toBe(60);
    expect(preferences).not.toHaveProperty("panelUsageWidthPercent");
    expect(preferences).not.toHaveProperty("panelUsageHeightPercent");
  });

  it("writes only the canonical occupancy field on the next save", async () => {
    const storage = installStorage({
      panelUsageWidthPercent: 42,
      panelUsageHeightPercent: 78,
      showSourceBadge: false,
    });

    await saveUserPreferences({ panelTheme: "mist" });

    const written = storage.myspace_user_preferences;
    expect(written?.panelOccupancyPercent).toBe(60);
    expect(written).not.toHaveProperty("panelUsageWidthPercent");
    expect(written).not.toHaveProperty("panelUsageHeightPercent");
    expect(written).not.toHaveProperty("showSourceBadge");
  });

  it("drops parked provider settings and content types from old settings on the next save", async () => {
    const storage = installStorage({
      contentSource: "remote",
      enabledContentTypes: ["remote", "weather", "ads"],
      fallbackMode: "weather",
      remoteEndpoint: "https://provider.example/cards",
      providerRecommendationsEnabled: true,
      apiAccounts: { openWeatherApiKey: "stored-key" },
    });

    expect(await getUserPreferences()).toMatchObject({
      enabledContentTypes: ["calendar"],
      fallbackMode: "calendar",
    });

    await saveUserPreferences({ panelTheme: "mist" });

    const written = storage.myspace_user_preferences;
    for (const parked of ["contentSource", "remoteEndpoint", "providerRecommendationsEnabled", "apiAccounts"]) {
      expect(written).not.toHaveProperty(parked);
    }
    expect(written?.enabledContentTypes).toEqual(["calendar"]);
  });

  it("gives a fresh install the default padding, not one derived from default sizes", async () => {
    installStorage({});

    expect((await getUserPreferences()).whitespacePaddingPercent).toBe(5);
  });

  it("still derives padding from sizes saved before the padding setting existed", async () => {
    installStorage({ panelWidthPx: 300, minWhitespaceWidthPx: 400 });

    expect((await getUserPreferences()).whitespacePaddingPercent).toBe(13);
  });
});

