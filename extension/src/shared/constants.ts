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
    hostnamePattern: "www.google.com",
    pathPrefix: "/search",
    panelXPercent: 72,
    panelYPercent: 18,
    panelWidthPercent: 24,
    panelHeightPercent: 60,
    enabled: true,
  },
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
export const SECOND_PANEL_WHITESPACE_RATIO_THRESHOLD = 0.7;

export const DETECTION_DEBOUNCE_MS = 180;
export const SCROLL_REDETECT_STEP_PX = 64;
export const MAX_ALLOWED_OVERLAP_RISK = 0.45;

export const AD_CAROUSEL_DEFAULT_INTERVAL_MS = 10000;
export const AD_CAROUSEL_MIN_INTERVAL_MS = 5000;
export const AD_CAROUSEL_MAX_INTERVAL_MS = 20000;
export const AD_CAROUSEL_RESUME_DELAY_MS = 15000;
export const AD_CAROUSEL_TRANSITION_MS = 300;
export const AD_CAROUSEL_MAX_ADS = 5;
export const AD_FETCH_TIMEOUT_MS = 2500;
export const AI_CONTEXT_TIMEOUT_MS = 3000;
export const AD_HEADLINE_MAX_LENGTH = 90;
export const AD_BODY_MAX_LENGTH = 180;
export const AD_IMAGE_MIN_PANEL_AREA = 40000;

export const DEFAULT_PREFERENCES: UserPreferences = {
  enabled: true,
  blockedDomains: [],
  allowedDomains: [],
  preferDomainPlacementPresets: true,
  domainPlacementPresets: [],
  panelWidthPx: 320,
  panelHeightPx: 140,
  minWhitespaceWidthPx: 380,
  minWhitespaceHeightPx: 180,
  panelUsageWidthPercent: 50,
  panelUsageHeightPercent: 50,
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
  showSourceBadge: true,
  debugShowAllWhitespace: false,
  adEndpoint: "",
  adCarouselIntervalMs: 10000,
  useMockAds: true,
};
