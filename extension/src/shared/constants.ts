import type { DomainPlacementPreset, UserPreferences } from "./types";

export const PANEL_HOST_ID = "myspace-assist-host";
export const PANEL_ROOT_CLASS = "myspace-assist-root";

export const SAFE_VIEWPORT_MARGIN = 10;
export const PANEL_INNER_MARGIN = 8;
export const CONTENT_SIDE_BREATHING_SPACE_PX = 48;
export const PANEL_USAGE_MIN_PERCENT = 40;
export const PANEL_USAGE_MAX_PERCENT = 88;
export const PANEL_PADDING_MIN_PERCENT = 0;
export const PANEL_PADDING_MAX_PERCENT = 20;
export const PRECONFIGURED_AD_PROVIDER_PROFILES = [
  {
    id: "google_ad_manager",
    label: "Google Ad Manager",
    feedUrl: "YOUR_GOOGLE_AD_MANAGER_FEED_URL",
    publisherKey: "YOUR_GOOGLE_AD_MANAGER_NETWORK_CODE",
  },
  {
    id: "media_net",
    label: "Media.net",
    feedUrl: "YOUR_MEDIA_NET_FEED_URL",
    publisherKey: "YOUR_MEDIA_NET_ACCOUNT_ID",
  },
  {
    id: "carbon_ads",
    label: "Carbon Ads",
    feedUrl: "YOUR_CARBON_ADS_FEED_URL",
    publisherKey: "YOUR_CARBON_ADS_PLACEMENT",
  },
] as const;

export const SYSTEM_DOMAIN_PLACEMENT_PRESETS: DomainPlacementPreset[] = [
  {
    hostnamePattern: "www.reddit.com",
    panelXPercent: 82,
    panelYPercent: 72,
    panelWidthPercent: 16,
    panelHeightPercent: 20,
    enabled: true,
  },
];

export const CANDIDATE_MIN_HEIGHT_FOR_COMPACT = 120;
export const COMPACT_WIDTH = 240;
export const COMPACT_HEIGHT = 76;
export const FLEX_MIN_PANEL_WIDTH = 180;
export const FLEX_MIN_PANEL_HEIGHT = 160;

/** Session-storage key under which the service worker records a tab's Google layout safety state. */
export function adapterSafetyKey(tabId: number): string {
  return `adapterSafety:${tabId}`;
}

/** Minimum real gap (px) between a newly placed box and any page content. */
export const MIN_CONTENT_CLEARANCE_PX = 16;
/**
 * A box already on the page stays while it keeps this gap. The difference from
 * MIN_CONTENT_CLEARANCE_PX is hysteresis, so small layout shifts do not make it flicker.
 */
export const HELD_PLACEMENT_MIN_CLEARANCE_PX = 8;
/** Share of surface samples under a box that must agree for it to blend in. */
export const SURFACE_UNIFORMITY_MIN = 0.8;
/** Evidence needed that the box can copy the page's card style or typography. */
export const STYLE_MATCH_MIN = 0.5;
/** A card style below this confidence is not copied onto the box. */
export const CARD_STYLE_MIN_CONFIDENCE = 0.5;
/** Elements and text nodes the content map may visit before it gives up proving anything clear. */
export const CONTENT_MAP_NODE_BUDGET = 8000;

export const DETECTION_DEBOUNCE_MS = 100;
export const SCROLL_REDETECT_STEP_PX = 64;

export const DEFAULT_PREFERENCES: UserPreferences = {
  enabled: true,
  domainSettings: {},
  blockedDomains: [],
  allowedDomains: [],
  allowedUrlPatterns: [],
  preferDomainPlacementPresets: true,
  domainPlacementPresets: [],
  panelWidthPx: 320,
  panelHeightPx: 140,
  minWhitespaceWidthPx: 380,
  minWhitespaceHeightPx: 180,
  panelOccupancyPercent: 50,
  whitespacePaddingPercent: 5,
  maxAssistBoxes: 1,
  panelSidePreference: "right",
  enabledContentTypes: ["calendar", "reminder", "image", "google_news"],
  fallbackMode: "calendar",
  contentSource: "local",
  remoteEndpoint: "",
  apiAccounts: {
    weatherLocation: "New York",
    openWeatherApiKey: "YOUR_OPENWEATHER_KEY",
    newsApiKey: "YOUR_NEWSAPI_KEY",
    newsCountryCode: "us",
    apiNinjasApiKey: "YOUR_API_NINJAS_KEY",
    nasaApiKey: "DEMO_KEY",
    marketAssetId: "bitcoin",
    marketCurrency: "usd",
  },
  panelTheme: "matched",
  providerRecommendationsEnabled: true,
  debugShowAllWhitespace: false,
  siteRestructuringEnabled: true,
  googleSearchAiOverviewSide: "right",
  googleSearchExtraSections: "side",
  googleSearchHideAiSourceCards: true,
  googleSearchResultDensity: "compact",
  googleSearchMaximizeContentSpace: false,
  siteViewsExcludedDomains: [],
  disabledSiteAdapters: [],
  heroCompanionPlacementEnabled: true,
  myContentEnabled: false,
};

