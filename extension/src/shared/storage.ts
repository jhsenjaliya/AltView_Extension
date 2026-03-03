import { DEFAULT_PREFERENCES } from "./constants";
import { normalizeDomainPlacementPreset } from "./domain-placement-presets";
import type { PagePanelOverride, UserPreferences } from "./types";

const STORAGE_KEY = "myspace_user_preferences";
const LOCAL_PAGE_PANEL_OVERRIDES_KEY = "myspace_page_panel_overrides";
const ALLOWED_THEMES = new Set([
  "matched",
  "integrated",
  "mist",
  "warm",
  "sage",
  "cloud",
]);
const ALLOWED_CONTENT_TYPES = new Set([
  "calendar",
  "reminder",
  "image",
  "reddit",
  "google_news",
  "x_news",
  "weather",
  "latest_news",
  "joke",
  "quote",
  "photo_day",
  "market",
  "history",
  "ads",
  "remote",
]);
const ALLOWED_SIDE_PREFERENCES = new Set(["right", "left"]);
const PANEL_WIDTH_MIN = 220;
const PANEL_WIDTH_MAX = 560;
const PANEL_HEIGHT_MIN = 96;
const PANEL_HEIGHT_MAX = 560;
const WHITESPACE_WIDTH_MAX = 820;
const WHITESPACE_HEIGHT_MAX = 980;
const WHITESPACE_PADDING_MIN = 12;
const PANEL_USAGE_MIN_PERCENT = 40;
const PANEL_USAGE_MAX_PERCENT = 88;
const PANEL_PADDING_MIN_PERCENT = 0;
const PANEL_PADDING_MAX_PERCENT = 20;

function clampBoxCount(value: unknown): 1 | 2 | 3 | 4 | 5 {
  const n = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(n)) {
    return DEFAULT_PREFERENCES.maxAssistBoxes;
  }
  const rounded = Math.round(n);
  if (rounded <= 1) {
    return 1;
  }
  if (rounded >= 5) {
    return 5;
  }
  return rounded as 2 | 3 | 4;
}

function clampNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(n)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, n));
}

function clampPercent(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(n)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.round(n)));
}

function hasChromeStorage(): boolean {
  return (
    typeof chrome !== "undefined" &&
    typeof chrome.storage !== "undefined" &&
    typeof chrome.storage.sync !== "undefined"
  );
}

function hasChromeLocalStorage(): boolean {
  return (
    typeof chrome !== "undefined" &&
    typeof chrome.storage !== "undefined" &&
    typeof chrome.storage.local !== "undefined"
  );
}

function storageGet(
  area: chrome.storage.StorageArea,
  key: string,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    area.get(key, (result) => {
      const message = chrome.runtime?.lastError?.message;
      if (message) {
        reject(new Error(message));
        return;
      }

      resolve((result ?? {}) as Record<string, unknown>);
    });
  });
}

function storageSet(
  area: chrome.storage.StorageArea,
  value: Record<string, unknown>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    area.set(value, () => {
      const message = chrome.runtime?.lastError?.message;
      if (message) {
        reject(new Error(message));
        return;
      }

      resolve();
    });
  });
}

function normalizePageKey(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname || "/"}${parsed.search}`;
  } catch {
    return url.trim();
  }
}

function clampPageOverrideDimension(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(n)) {
    return fallback;
  }
  return Math.max(80, Math.min(1400, Math.round(n)));
}

function sanitizePagePanelOverride(
  pageKey: string,
  input: Partial<PagePanelOverride> | null | undefined,
): PagePanelOverride | null {
  const normalizedKey = normalizePageKey(pageKey);
  if (!normalizedKey) {
    return null;
  }

  return {
    pageKey: normalizedKey,
    width: clampPageOverrideDimension(input?.width, DEFAULT_PREFERENCES.panelWidthPx),
    height: clampPageOverrideDimension(input?.height, DEFAULT_PREFERENCES.panelHeightPx),
    updatedAt:
      typeof input?.updatedAt === "string" && input.updatedAt.trim()
        ? input.updatedAt
        : new Date().toISOString(),
  };
}

function sanitizePreferences(input: Partial<UserPreferences>): UserPreferences {
  const legacyFallbackMode =
    input.fallbackMode === "calendar" ||
    input.fallbackMode === "reminder" ||
    input.fallbackMode === "image" ||
    input.fallbackMode === "reddit" ||
    input.fallbackMode === "google_news" ||
    input.fallbackMode === "x_news"
      ? input.fallbackMode
      : null;
  const legacyHasRemote =
    input.contentSource === "remote" || input.contentSource === "hybrid";

  const contentTypes: (
    | "calendar"
    | "reminder"
    | "image"
    | "reddit"
    | "google_news"
    | "x_news"
    | "weather"
    | "latest_news"
    | "joke"
    | "quote"
    | "photo_day"
    | "market"
    | "history"
    | "ads"
    | "remote"
  )[] =
    Array.isArray(input.enabledContentTypes)
    ? input.enabledContentTypes.filter(
        (
          value,
        ): value is
          | "calendar"
          | "reminder"
          | "image"
          | "reddit"
          | "google_news"
          | "x_news"
          | "weather"
          | "latest_news"
          | "joke"
          | "quote"
          | "photo_day"
          | "market"
          | "history"
          | "ads"
          | "remote" =>
          typeof value === "string" && ALLOWED_CONTENT_TYPES.has(value),
      )
    : [
        ...(legacyFallbackMode
          ? [legacyFallbackMode]
          : DEFAULT_PREFERENCES.enabledContentTypes),
        ...(legacyHasRemote ? (["remote"] as const) : []),
      ];

  const normalizedContentTypes: (
    | "calendar"
    | "reminder"
    | "image"
    | "reddit"
    | "google_news"
    | "x_news"
    | "weather"
    | "latest_news"
    | "joke"
    | "quote"
    | "photo_day"
    | "market"
    | "history"
    | "ads"
    | "remote"
  )[] =
    contentTypes.length > 0 ? Array.from(new Set(contentTypes)) : ["calendar"];

  const domainPlacementPresets = Array.isArray(input.domainPlacementPresets)
    ? input.domainPlacementPresets
        .map((preset) => normalizeDomainPlacementPreset(preset))
        .filter((preset): preset is NonNullable<typeof preset> => Boolean(preset))
        .slice(0, 24)
    : DEFAULT_PREFERENCES.domainPlacementPresets;

  const panelWidthPx = clampNumber(
    input.panelWidthPx,
    DEFAULT_PREFERENCES.panelWidthPx,
    PANEL_WIDTH_MIN,
    PANEL_WIDTH_MAX,
  );
  const panelHeightPx = clampNumber(
    input.panelHeightPx,
    DEFAULT_PREFERENCES.panelHeightPx,
    PANEL_HEIGHT_MIN,
    PANEL_HEIGHT_MAX,
  );
  const minWhitespaceWidthPx = clampNumber(
    input.minWhitespaceWidthPx,
    DEFAULT_PREFERENCES.minWhitespaceWidthPx,
    panelWidthPx + WHITESPACE_PADDING_MIN * 2,
    WHITESPACE_WIDTH_MAX,
  );
  const minWhitespaceHeightPx = clampNumber(
    input.minWhitespaceHeightPx,
    DEFAULT_PREFERENCES.minWhitespaceHeightPx,
    panelHeightPx + WHITESPACE_PADDING_MIN * 2,
    WHITESPACE_HEIGHT_MAX,
  );

  const legacyUsageWidth =
    minWhitespaceWidthPx > 0
      ? Math.round((panelWidthPx / minWhitespaceWidthPx) * 100)
      : DEFAULT_PREFERENCES.panelUsageWidthPercent;
  const legacyUsageHeight =
    minWhitespaceHeightPx > 0
      ? Math.round((panelHeightPx / minWhitespaceHeightPx) * 100)
      : DEFAULT_PREFERENCES.panelUsageHeightPercent;
  const legacyPadding =
    minWhitespaceWidthPx > 0
      ? Math.round(
          ((minWhitespaceWidthPx - panelWidthPx) / 2 / minWhitespaceWidthPx) * 100,
        )
      : DEFAULT_PREFERENCES.whitespacePaddingPercent;

  const whitespacePaddingPercent = clampPercent(
    input.whitespacePaddingPercent,
    legacyPadding,
    PANEL_PADDING_MIN_PERCENT,
    PANEL_PADDING_MAX_PERCENT,
  );
  const panelUsageWidthPercent = clampPercent(
    input.panelUsageWidthPercent,
    legacyUsageWidth,
    PANEL_USAGE_MIN_PERCENT,
    PANEL_USAGE_MAX_PERCENT,
  );
  const panelUsageHeightPercent = clampPercent(
    input.panelUsageHeightPercent,
    legacyUsageHeight,
    PANEL_USAGE_MIN_PERCENT,
    PANEL_USAGE_MAX_PERCENT,
  );

  return {
    ...DEFAULT_PREFERENCES,
    ...input,
    preferDomainPlacementPresets: input.preferDomainPlacementPresets !== false,
    domainPlacementPresets,
    panelWidthPx,
    panelHeightPx,
    minWhitespaceWidthPx,
    minWhitespaceHeightPx,
    panelUsageWidthPercent,
    panelUsageHeightPercent,
    whitespacePaddingPercent,
    blockedDomains: Array.isArray(input.blockedDomains)
      ? input.blockedDomains.filter(Boolean)
      : DEFAULT_PREFERENCES.blockedDomains,
    allowedDomains: Array.isArray(input.allowedDomains)
      ? input.allowedDomains.filter(Boolean)
      : DEFAULT_PREFERENCES.allowedDomains,
    remoteEndpoint:
      typeof input.remoteEndpoint === "string"
        ? input.remoteEndpoint.trim()
        : DEFAULT_PREFERENCES.remoteEndpoint,
    apiAccounts: {
      ...DEFAULT_PREFERENCES.apiAccounts,
      ...(input.apiAccounts ?? {}),
      weatherLocation:
        typeof input.apiAccounts?.weatherLocation === "string"
          ? input.apiAccounts.weatherLocation.trim() || DEFAULT_PREFERENCES.apiAccounts.weatherLocation
          : DEFAULT_PREFERENCES.apiAccounts.weatherLocation,
      openWeatherApiKey:
        typeof input.apiAccounts?.openWeatherApiKey === "string"
          ? input.apiAccounts.openWeatherApiKey.trim()
          : DEFAULT_PREFERENCES.apiAccounts.openWeatherApiKey,
      newsApiKey:
        typeof input.apiAccounts?.newsApiKey === "string"
          ? input.apiAccounts.newsApiKey.trim()
          : DEFAULT_PREFERENCES.apiAccounts.newsApiKey,
      newsCountryCode:
        typeof input.apiAccounts?.newsCountryCode === "string"
          ? input.apiAccounts.newsCountryCode.trim().toLowerCase() || DEFAULT_PREFERENCES.apiAccounts.newsCountryCode
          : DEFAULT_PREFERENCES.apiAccounts.newsCountryCode,
      apiNinjasApiKey:
        typeof input.apiAccounts?.apiNinjasApiKey === "string"
          ? input.apiAccounts.apiNinjasApiKey.trim()
          : DEFAULT_PREFERENCES.apiAccounts.apiNinjasApiKey,
      nasaApiKey:
        typeof input.apiAccounts?.nasaApiKey === "string"
          ? input.apiAccounts.nasaApiKey.trim() || DEFAULT_PREFERENCES.apiAccounts.nasaApiKey
          : DEFAULT_PREFERENCES.apiAccounts.nasaApiKey,
      marketAssetId:
        typeof input.apiAccounts?.marketAssetId === "string"
          ? input.apiAccounts.marketAssetId.trim().toLowerCase() || DEFAULT_PREFERENCES.apiAccounts.marketAssetId
          : DEFAULT_PREFERENCES.apiAccounts.marketAssetId,
      marketCurrency:
        typeof input.apiAccounts?.marketCurrency === "string"
          ? input.apiAccounts.marketCurrency.trim().toLowerCase() || DEFAULT_PREFERENCES.apiAccounts.marketCurrency
          : DEFAULT_PREFERENCES.apiAccounts.marketCurrency,
    },
    maxAssistBoxes: clampBoxCount(input.maxAssistBoxes),
    panelSidePreference:
      typeof input.panelSidePreference === "string" &&
      ALLOWED_SIDE_PREFERENCES.has(input.panelSidePreference)
        ? input.panelSidePreference
        : DEFAULT_PREFERENCES.panelSidePreference,
    enabledContentTypes: normalizedContentTypes,
    panelTheme:
      typeof input.panelTheme === "string" &&
      ALLOWED_THEMES.has(input.panelTheme)
        ? input.panelTheme
        : DEFAULT_PREFERENCES.panelTheme,
    adEndpoint:
      typeof input.adEndpoint === "string"
        ? input.adEndpoint.trim()
        : DEFAULT_PREFERENCES.adEndpoint,
    adCarouselIntervalMs: clampNumber(
      input.adCarouselIntervalMs,
      DEFAULT_PREFERENCES.adCarouselIntervalMs,
      5000,
      20000,
    ),
    useMockAds:
      typeof input.useMockAds === "boolean"
        ? input.useMockAds
        : DEFAULT_PREFERENCES.useMockAds,
  };
}

export async function getUserPreferences(): Promise<UserPreferences> {
  if (!hasChromeStorage()) {
    return DEFAULT_PREFERENCES;
  }

  const result = await storageGet(chrome.storage.sync, STORAGE_KEY);
  const raw = result[STORAGE_KEY] as Partial<UserPreferences> | undefined;
  return sanitizePreferences(raw ?? {});
}

export async function saveUserPreferences(prefs: Partial<UserPreferences>): Promise<void> {
  if (!hasChromeStorage()) {
    return;
  }

  const current = await getUserPreferences();
  const merged = sanitizePreferences({ ...current, ...prefs });
  await storageSet(chrome.storage.sync, { [STORAGE_KEY]: merged });
}

export async function getPagePanelOverride(url: string): Promise<PagePanelOverride | null> {
  if (!hasChromeLocalStorage()) {
    return null;
  }

  const pageKey = normalizePageKey(url);
  if (!pageKey) {
    return null;
  }

  const result = await storageGet(chrome.storage.local, LOCAL_PAGE_PANEL_OVERRIDES_KEY);
  const raw =
    result[LOCAL_PAGE_PANEL_OVERRIDES_KEY] as
      | Record<string, Partial<PagePanelOverride>>
      | undefined;

  return sanitizePagePanelOverride(pageKey, raw?.[pageKey] ?? null);
}

export async function savePagePanelOverride(
  url: string,
  override: Pick<PagePanelOverride, "width" | "height">,
): Promise<void> {
  if (!hasChromeLocalStorage()) {
    return;
  }

  const pageKey = normalizePageKey(url);
  if (!pageKey) {
    return;
  }

  const result = await storageGet(chrome.storage.local, LOCAL_PAGE_PANEL_OVERRIDES_KEY);
  const raw =
    result[LOCAL_PAGE_PANEL_OVERRIDES_KEY] as
      | Record<string, Partial<PagePanelOverride>>
      | undefined;
  const existing = raw ?? {};
  const nextOverride = sanitizePagePanelOverride(pageKey, {
    ...existing[pageKey],
    ...override,
    updatedAt: new Date().toISOString(),
  });

  if (!nextOverride) {
    return;
  }

  const nextEntries = {
    ...existing,
    [pageKey]: nextOverride,
  };
  const entries = Object.entries(nextEntries)
    .sort((a, b) => {
      const aUpdated = new Date(a[1]?.updatedAt ?? 0).getTime();
      const bUpdated = new Date(b[1]?.updatedAt ?? 0).getTime();
      return bUpdated - aUpdated;
    })
    .slice(0, 120);

  await storageSet(chrome.storage.local, {
    [LOCAL_PAGE_PANEL_OVERRIDES_KEY]: Object.fromEntries(entries),
  });
}

export const STORAGE_KEYS = {
  USER_PREFERENCES: STORAGE_KEY,
  PAGE_PANEL_OVERRIDES: LOCAL_PAGE_PANEL_OVERRIDES_KEY,
};
