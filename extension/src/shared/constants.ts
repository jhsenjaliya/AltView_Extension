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
  // --- Search engines ---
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
    hostnamePattern: "www.bing.com",
    pathPrefix: "/search",
    panelXPercent: 74,
    panelYPercent: 16,
    panelWidthPercent: 22,
    panelHeightPercent: 55,
    enabled: true,
  },
  {
    hostnamePattern: "duckduckgo.com",
    panelXPercent: 74,
    panelYPercent: 14,
    panelWidthPercent: 22,
    panelHeightPercent: 50,
    enabled: true,
  },
  // --- Social / Feed ---
  {
    hostnamePattern: "www.reddit.com",
    panelXPercent: 78,
    panelYPercent: 12,
    panelWidthPercent: 20,
    panelHeightPercent: 50,
    enabled: true,
  },
  {
    hostnamePattern: "x.com",
    panelXPercent: 78,
    panelYPercent: 10,
    panelWidthPercent: 18,
    panelHeightPercent: 40,
    enabled: true,
  },
  {
    hostnamePattern: "twitter.com",
    panelXPercent: 78,
    panelYPercent: 10,
    panelWidthPercent: 18,
    panelHeightPercent: 40,
    enabled: true,
  },
  {
    hostnamePattern: "www.linkedin.com",
    pathPrefix: "/feed",
    panelXPercent: 76,
    panelYPercent: 14,
    panelWidthPercent: 20,
    panelHeightPercent: 45,
    enabled: true,
  },
  // --- Video ---
  {
    hostnamePattern: "www.youtube.com",
    pathPrefix: "/watch",
    panelXPercent: 72,
    panelYPercent: 62,
    panelWidthPercent: 24,
    panelHeightPercent: 32,
    enabled: true,
  },
  {
    hostnamePattern: "www.youtube.com",
    panelXPercent: 80,
    panelYPercent: 16,
    panelWidthPercent: 16,
    panelHeightPercent: 40,
    enabled: true,
  },
  {
    hostnamePattern: "www.twitch.tv",
    panelXPercent: 74,
    panelYPercent: 60,
    panelWidthPercent: 22,
    panelHeightPercent: 30,
    enabled: true,
  },
  // --- Dev / Docs ---
  {
    hostnamePattern: "github.com",
    panelXPercent: 78,
    panelYPercent: 16,
    panelWidthPercent: 18,
    panelHeightPercent: 50,
    enabled: true,
  },
  {
    hostnamePattern: "gitlab.com",
    panelXPercent: 78,
    panelYPercent: 16,
    panelWidthPercent: 18,
    panelHeightPercent: 50,
    enabled: true,
  },
  {
    hostnamePattern: "stackoverflow.com",
    panelXPercent: 76,
    panelYPercent: 14,
    panelWidthPercent: 20,
    panelHeightPercent: 50,
    enabled: true,
  },
  {
    hostnamePattern: "news.ycombinator.com",
    panelXPercent: 74,
    panelYPercent: 12,
    panelWidthPercent: 22,
    panelHeightPercent: 55,
    enabled: true,
  },
  {
    hostnamePattern: "dev.to",
    panelXPercent: 76,
    panelYPercent: 14,
    panelWidthPercent: 20,
    panelHeightPercent: 50,
    enabled: true,
  },
  // --- Articles / Wiki ---
  {
    hostnamePattern: "wikipedia.org",
    panelXPercent: 78,
    panelYPercent: 14,
    panelWidthPercent: 18,
    panelHeightPercent: 50,
    enabled: true,
  },
  {
    hostnamePattern: "medium.com",
    panelXPercent: 78,
    panelYPercent: 16,
    panelWidthPercent: 18,
    panelHeightPercent: 45,
    enabled: true,
  },
  // --- E-commerce ---
  {
    hostnamePattern: "www.amazon.com",
    panelXPercent: 80,
    panelYPercent: 60,
    panelWidthPercent: 16,
    panelHeightPercent: 28,
    enabled: true,
  },
  {
    hostnamePattern: "www.ebay.com",
    panelXPercent: 78,
    panelYPercent: 58,
    panelWidthPercent: 18,
    panelHeightPercent: 30,
    enabled: true,
  },
  // --- Email / Productivity ---
  {
    hostnamePattern: "mail.google.com",
    panelXPercent: 82,
    panelYPercent: 68,
    panelWidthPercent: 14,
    panelHeightPercent: 24,
    enabled: true,
  },
  {
    hostnamePattern: "outlook.live.com",
    panelXPercent: 82,
    panelYPercent: 68,
    panelWidthPercent: 14,
    panelHeightPercent: 24,
    enabled: true,
  },
  {
    hostnamePattern: "docs.google.com",
    panelXPercent: 82,
    panelYPercent: 70,
    panelWidthPercent: 14,
    panelHeightPercent: 22,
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

// --- Google Search Results Reorganizer Constants ---
export const REORGANIZER_PANEL_MIN_WIDTH = 300;
export const REORGANIZER_PANEL_MAX_WIDTH = 500;
export const REORGANIZER_PANEL_HEADER_HEIGHT = 48;
export const REORGANIZER_VIEWPORT_THRESHOLD = 1200;
export const REORGANIZER_DEBOUNCE_MS = 500;
export const REORGANIZER_MAX_PARENT_TRAVERSAL = 10;
export const REORGANIZER_DETECTION_TIMEOUT_MS = 50;
export const REORGANIZER_RESTORATION_TIMEOUT_MS = 100;
export const REORGANIZER_HIDDEN_CLASS = "reorganizer-hidden";
export const REORGANIZER_PANEL_ID = "xspace-reorganizer-panel";
export const REORGANIZER_GOOGLE_SEARCH_PATH = "/search";

// --- Manual Panel Controls Constants ---
export const STORAGE_KEY_PAGE_LAYOUTS = "myspace_page_panel_layouts";
export const STORAGE_KEY_DOMAIN_LAYOUTS = "myspace_domain_layouts";
export const STORAGE_KEY_CLOSE_SNOOZES = "myspace_close_snoozes";
export const DEFAULT_CLOSE_SNOOZE_MINUTES = 10;
export const DRAG_THRESHOLD_PX = 5;
export const MIN_VISIBLE_EDGE_PX = 50;
export const LAYOUT_SHRINK_TOLERANCE = 0.2;
export const LOAD_QUIET_PERIOD_MS = 300;
export const SPA_QUIET_PERIOD_MS = 500;
export const SPA_HARD_CAP_MS = 2000;
export const PAGE_LAYOUT_MAX_ENTRIES = 120;
export const DOMAIN_LAYOUT_MAX_ENTRIES = 60;
export const CLOSE_SNOOZE_MAX_ENTRIES = 60;
export const LAYOUT_MIN_WIDTH = 200;
export const LAYOUT_MIN_HEIGHT = 150;
export const LAYOUT_MAX_DIMENSION = 1400;
export const AUTO_LEARN_QUIET_PERIOD_MS = 45_000;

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
  reorganizerEnabled: true,
  closeSnoozeMinutes: DEFAULT_CLOSE_SNOOZE_MINUTES,
};
