import { DEFAULT_PREFERENCES } from "./constants";
import { validateUrlPatterns } from "./domain-rules";
import { normalizeSiteDomain } from "./domain-settings";
import { normalizeDomainPlacementPreset } from "./domain-placement-presets";
import type {
  ContentSourceMode,
  ContentType,
  FallbackMode,
  PagePanelOverride,
  PanelSidePreference,
  PanelTheme,
  UserPreferences,
  DomainSettings,
} from "./types";

const STORAGE_KEY = "myspace_user_preferences";
const LOCAL_PAGE_PANEL_OVERRIDES_KEY = "myspace_page_panel_overrides";
const ALLOWED_THEMES: Record<PanelTheme, true> = {
  matched: true,
  integrated: true,
  mist: true,
  warm: true,
  sage: true,
  cloud: true,
};
const ALLOWED_CONTENT_TYPES: Record<ContentType, true> = {
  calendar: true,
  reminder: true,
  image: true,
  reddit: true,
  google_news: true,
  x_news: true,
  weather: true,
  latest_news: true,
  joke: true,
  quote: true,
  photo_day: true,
  market: true,
  history: true,
  ads: true,
  remote: true,
};
const ALLOWED_FALLBACK_MODES: Record<FallbackMode, true> = {
  calendar: true,
  reminder: true,
  image: true,
  reddit: true,
  google_news: true,
  x_news: true,
  weather: true,
  latest_news: true,
  joke: true,
  quote: true,
  photo_day: true,
  market: true,
  history: true,
  ads: true,
  none: true,
};
const ALLOWED_CONTENT_SOURCES: Record<ContentSourceMode, true> = {
  local: true,
  remote: true,
  hybrid: true,
};
const ALLOWED_SIDE_PREFERENCES: Record<PanelSidePreference, true> = {
  right: true,
  left: true,
};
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

type StoredUserPreferences = Partial<UserPreferences> & {
  panelUsageWidthPercent?: unknown;
  panelUsageHeightPercent?: unknown;
  preferencesVersion?: unknown;
};

export function isValidRemoteEndpoint(value: string): boolean {
  const normalized = value.trim();
  if (!normalized) {
    return true;
  }

  try {
    return new URL(normalized).protocol === "https:";
  } catch {
    return false;
  }
}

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
  if (!normalizedKey || !input) {
    return null;
  }

  if (typeof input.width !== "number" && typeof input.height !== "number") {
    return null;
  }

  return {
    pageKey: normalizedKey,
    width: clampPageOverrideDimension(input.width, DEFAULT_PREFERENCES.panelWidthPx),
    height: clampPageOverrideDimension(input.height, DEFAULT_PREFERENCES.panelHeightPx),
    updatedAt:
      typeof input.updatedAt === "string" && input.updatedAt.trim()
        ? input.updatedAt
        : new Date().toISOString(),
  };
}


// Earlier versions stored one placement per section. Keeping every section in the results is
// the only old choice the single setting can honour; the old Tools-row default becomes "side".
function normalizeExtraSections(input: Record<string, unknown>): UserPreferences["googleSearchExtraSections"] {
  const value = input.googleSearchExtraSections;
  if (value === "side" || value === "edge" || value === "results") return value;
  const legacy = [input.googleSearchVideosPlacement, input.googleSearchPeopleAlsoAskPlacement, input.googleSearchRelatedSearchesPlacement];
  return legacy.every((placement) => placement === "results") ? "results" : DEFAULT_PREFERENCES.googleSearchExtraSections;
}

function sanitizePreferences(input: StoredUserPreferences): UserPreferences {
  const domainSettings: Record<string, DomainSettings> = {};
  if (input.domainSettings && typeof input.domainSettings === "object" && !Array.isArray(input.domainSettings)) {
    for (const [key, raw] of Object.entries(input.domainSettings)) {
      const domain = normalizeSiteDomain(key);
      if (!domain || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const settings: DomainSettings = {};
      if (typeof raw.alternateViewEnabled === "boolean") settings.alternateViewEnabled = raw.alternateViewEnabled;
      if (typeof raw.contentBoxesEnabled === "boolean") settings.contentBoxesEnabled = raw.contentBoxesEnabled;
      if (Array.isArray(raw.contentBoxUrlPatterns)) {
        const patterns = raw.contentBoxUrlPatterns.filter((value): value is string => typeof value === "string");
        // Dropping every invalid limit would turn a restricted grant into a domain-wide grant.
        if (patterns.length !== raw.contentBoxUrlPatterns.length || validateUrlPatterns(patterns)) settings.contentBoxesEnabled = false;
        else settings.contentBoxUrlPatterns = patterns;
      } else if (raw.contentBoxUrlPatterns !== undefined) settings.contentBoxesEnabled = false;
      domainSettings[domain] = settings;
    }
  }
  const fallbackMode =
    typeof input.fallbackMode === "string" &&
    ALLOWED_FALLBACK_MODES[input.fallbackMode as FallbackMode] === true
      ? (input.fallbackMode as FallbackMode)
      : DEFAULT_PREFERENCES.fallbackMode;
  const legacyHasRemote =
    input.contentSource === "remote" || input.contentSource === "hybrid";

  const contentTypes: ContentType[] = Array.isArray(input.enabledContentTypes)
    ? input.enabledContentTypes.filter(
        (value): value is ContentType =>
          typeof value === "string" &&
          ALLOWED_CONTENT_TYPES[value as ContentType] === true,
      )
    : [
        fallbackMode === "none" ? "calendar" : fallbackMode,
        ...(legacyHasRemote ? (["remote"] as const) : []),
      ];

  const normalizedContentTypes: ContentType[] =
    contentTypes.length > 0 ? Array.from(new Set(contentTypes)) : ["calendar"];

  const domainPlacementPresets = Array.isArray(input.domainPlacementPresets)
    ? input.domainPlacementPresets
        .map((preset) => normalizeDomainPlacementPreset(preset))
        .filter((preset): preset is NonNullable<typeof preset> => Boolean(preset))
        .filter((preset) => !preset.hostnamePattern.includes("google."))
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

  const legacyUsageValues = [
    input.panelUsageWidthPercent,
    input.panelUsageHeightPercent,
  ].filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  const legacyOccupancy =
    legacyUsageValues.length > 0
      ? Math.round(
          legacyUsageValues.reduce((sum, value) => sum + value, 0) /
            legacyUsageValues.length,
        )
      : DEFAULT_PREFERENCES.panelOccupancyPercent;
  const panelOccupancyPercent = clampPercent(
    input.panelOccupancyPercent,
    clampPercent(
      legacyOccupancy,
      DEFAULT_PREFERENCES.panelOccupancyPercent,
      PANEL_USAGE_MIN_PERCENT,
      PANEL_USAGE_MAX_PERCENT,
    ),
    PANEL_USAGE_MIN_PERCENT,
    PANEL_USAGE_MAX_PERCENT,
  );
  // Only settings saved before the padding slider existed carry the pixel sizes this derives
  // from; a fresh install must get the real default, not 8% derived from default sizes.
  const hasLegacyGeometry =
    typeof input.minWhitespaceWidthPx === "number" && typeof input.panelWidthPx === "number";
  const legacyPadding =
    hasLegacyGeometry && minWhitespaceWidthPx > 0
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
  const remoteEndpointInput =
    typeof input.remoteEndpoint === "string"
      ? input.remoteEndpoint.trim()
      : DEFAULT_PREFERENCES.remoteEndpoint;
  const remoteEndpoint = isValidRemoteEndpoint(remoteEndpointInput)
    ? remoteEndpointInput
    : DEFAULT_PREFERENCES.remoteEndpoint;

  return {
    domainSettings,
    enabled:
      typeof input.enabled === "boolean"
        ? input.enabled
        : DEFAULT_PREFERENCES.enabled,
    blockedDomains: Array.isArray(input.blockedDomains)
      ? input.blockedDomains.filter(
          (value): value is string => typeof value === "string" && Boolean(value.trim()),
        )
      : DEFAULT_PREFERENCES.blockedDomains,
    allowedDomains: Array.isArray(input.allowedDomains)
      ? input.allowedDomains.filter(
          (value): value is string => typeof value === "string" && Boolean(value.trim()),
        )
      : DEFAULT_PREFERENCES.allowedDomains,
    allowedUrlPatterns: Array.isArray(input.allowedUrlPatterns)
      ? input.allowedUrlPatterns.filter(
          (value): value is string =>
            typeof value === "string" && validateUrlPatterns([value]) === null,
        )
      : DEFAULT_PREFERENCES.allowedUrlPatterns,
    preferDomainPlacementPresets: input.preferDomainPlacementPresets !== false,
    domainPlacementPresets,
    panelWidthPx,
    panelHeightPx,
    minWhitespaceWidthPx,
    minWhitespaceHeightPx,
    panelOccupancyPercent,
    whitespacePaddingPercent,
    maxAssistBoxes: clampBoxCount(input.maxAssistBoxes),
    panelSidePreference:
      typeof input.panelSidePreference === "string" &&
      ALLOWED_SIDE_PREFERENCES[input.panelSidePreference as PanelSidePreference] === true
        ? (input.panelSidePreference as PanelSidePreference)
        : DEFAULT_PREFERENCES.panelSidePreference,
    enabledContentTypes: normalizedContentTypes,
    fallbackMode,
    contentSource:
      typeof input.contentSource === "string" &&
      ALLOWED_CONTENT_SOURCES[input.contentSource as ContentSourceMode] === true
        ? (input.contentSource as ContentSourceMode)
        : DEFAULT_PREFERENCES.contentSource,
    remoteEndpoint,
    apiAccounts: {
      ...DEFAULT_PREFERENCES.apiAccounts,
      ...(input.apiAccounts ?? {}),
      weatherLocation:
        typeof input.apiAccounts?.weatherLocation === "string"
          ? input.apiAccounts.weatherLocation.trim() ||
            DEFAULT_PREFERENCES.apiAccounts.weatherLocation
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
          ? input.apiAccounts.newsCountryCode.trim().toLowerCase() ||
            DEFAULT_PREFERENCES.apiAccounts.newsCountryCode
          : DEFAULT_PREFERENCES.apiAccounts.newsCountryCode,
      apiNinjasApiKey:
        typeof input.apiAccounts?.apiNinjasApiKey === "string"
          ? input.apiAccounts.apiNinjasApiKey.trim()
          : DEFAULT_PREFERENCES.apiAccounts.apiNinjasApiKey,
      nasaApiKey:
        typeof input.apiAccounts?.nasaApiKey === "string"
          ? input.apiAccounts.nasaApiKey.trim() ||
            DEFAULT_PREFERENCES.apiAccounts.nasaApiKey
          : DEFAULT_PREFERENCES.apiAccounts.nasaApiKey,
      marketAssetId:
        typeof input.apiAccounts?.marketAssetId === "string"
          ? input.apiAccounts.marketAssetId.trim().toLowerCase() ||
            DEFAULT_PREFERENCES.apiAccounts.marketAssetId
          : DEFAULT_PREFERENCES.apiAccounts.marketAssetId,
      marketCurrency:
        typeof input.apiAccounts?.marketCurrency === "string"
          ? input.apiAccounts.marketCurrency.trim().toLowerCase() ||
            DEFAULT_PREFERENCES.apiAccounts.marketCurrency
          : DEFAULT_PREFERENCES.apiAccounts.marketCurrency,
    },
    panelTheme:
      typeof input.panelTheme === "string" &&
      ALLOWED_THEMES[input.panelTheme as PanelTheme] === true
        ? (input.panelTheme as PanelTheme)
        : DEFAULT_PREFERENCES.panelTheme,
    providerRecommendationsEnabled:
      typeof input.providerRecommendationsEnabled === "boolean"
        ? input.providerRecommendationsEnabled
        : DEFAULT_PREFERENCES.providerRecommendationsEnabled,
    debugShowAllWhitespace:
      typeof input.debugShowAllWhitespace === "boolean"
        ? input.debugShowAllWhitespace
        : DEFAULT_PREFERENCES.debugShowAllWhitespace,
    siteRestructuringEnabled:
      typeof input.siteRestructuringEnabled === "boolean"
        ? input.siteRestructuringEnabled
        : DEFAULT_PREFERENCES.siteRestructuringEnabled,
    googleSearchAiOverviewSide: input.googleSearchAiOverviewSide === "left" ? "left" : "right",
    googleSearchExtraSections: normalizeExtraSections(input),
    googleSearchHideAiSourceCards: typeof input.googleSearchHideAiSourceCards === "boolean" ? input.googleSearchHideAiSourceCards : DEFAULT_PREFERENCES.googleSearchHideAiSourceCards,
    googleSearchResultDensity: input.googleSearchResultDensity === "native" ? "native" : "compact",
    googleSearchMaximizeContentSpace:
      typeof input.googleSearchMaximizeContentSpace === "boolean"
        ? input.googleSearchMaximizeContentSpace
        : DEFAULT_PREFERENCES.googleSearchMaximizeContentSpace,
    disabledSiteAdapters: Array.isArray(input.disabledSiteAdapters)
      ? input.disabledSiteAdapters.filter(
          (value): value is string => typeof value === "string" && Boolean(value.trim()),
        )
      : DEFAULT_PREFERENCES.disabledSiteAdapters,
    siteViewsExcludedDomains: Array.isArray(input.siteViewsExcludedDomains)
      ? input.siteViewsExcludedDomains.filter(
          (value): value is string => typeof value === "string" && Boolean(value.trim()),
        )
      : DEFAULT_PREFERENCES.siteViewsExcludedDomains,
    heroCompanionPlacementEnabled:
      typeof input.heroCompanionPlacementEnabled === "boolean"
        ? input.heroCompanionPlacementEnabled
        : DEFAULT_PREFERENCES.heroCompanionPlacementEnabled,
    myContentEnabled:
      typeof input.myContentEnabled === "boolean"
        ? input.myContentEnabled
        : DEFAULT_PREFERENCES.myContentEnabled,
  };
}

/**
 * Saved preferences hold every field, so a changed default never reached existing installs.
 * Version 2 moved the Google AI Overview default from left to right: a stored "left" from before
 * then is the old default, not a choice, and is dropped once.
 */
const PREFERENCES_VERSION = 2;

function migrateStoredPreferences(raw: StoredUserPreferences): StoredUserPreferences {
  const version = typeof raw.preferencesVersion === "number" ? raw.preferencesVersion : 1;
  if (version >= PREFERENCES_VERSION) return raw;
  const migrated: StoredUserPreferences = { ...raw };
  if (version < 2) delete migrated.googleSearchAiOverviewSide;
  return migrated;
}

async function readStoredPreferences(): Promise<StoredUserPreferences | undefined> {
  const result = await storageGet(chrome.storage.sync, STORAGE_KEY);
  const raw = result[STORAGE_KEY] as StoredUserPreferences | undefined;
  return raw ? migrateStoredPreferences(raw) : undefined;
}

export async function getUserPreferences(): Promise<UserPreferences> {
  if (!hasChromeStorage()) {
    return DEFAULT_PREFERENCES;
  }

  return sanitizePreferences((await readStoredPreferences()) ?? {});
}

/**
 * The preferences a stored value describes, read the same way as `getUserPreferences`. A storage
 * change already carries the new value, so applying it needs no second round trip to storage.
 */
export function preferencesFromStoredValue(raw: unknown): UserPreferences {
  const stored = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as StoredUserPreferences) : null;
  return sanitizePreferences(stored ? migrateStoredPreferences(stored) : {});
}

// Saves are read-modify-write of one object, so they run one at a time in this context;
// otherwise two quick saves both read the old object and the later write drops the earlier change.
let saveQueue: Promise<unknown> = Promise.resolve();

export function saveUserPreferences(prefs: Partial<UserPreferences>): Promise<void> {
  if (!hasChromeStorage()) {
    return Promise.resolve();
  }

  const run = saveQueue.then(async () => {
    const current = sanitizePreferences((await readStoredPreferences()) ?? {});
    const merged = sanitizePreferences({ ...current, ...prefs });
    await storageSet(chrome.storage.sync, {
      [STORAGE_KEY]: { ...merged, preferencesVersion: PREFERENCES_VERSION },
    });
  });
  saveQueue = run.catch(() => undefined);
  return run;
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
