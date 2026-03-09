export type EdgeAffinity = "right" | "left" | "center";

export type PanelMode = "panel" | "compact" | "hidden";
export type ContentSourceMode = "local" | "remote" | "hybrid";
export type ContentType =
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
  | "remote";
export type PanelTheme =
  | "matched"
  | "integrated"
  | "mist"
  | "warm"
  | "sage"
  | "cloud";
export type PanelSidePreference = "right" | "left";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WhitespaceCandidate extends Rect {
  id: string;
  area: number;
  edgeAffinity: EdgeAffinity;
  overlapRiskScore: number;
  stabilityScore: number;
  finalScore: number;
}

export interface ViewportSnapshot {
  timestamp: string;
  viewportWidth: number;
  viewportHeight: number;
  whitespaceRatio: number;
  candidateRects: WhitespaceCandidate[];
}

export interface DetectionResult {
  snapshot: ViewportSnapshot;
  candidates: WhitespaceCandidate[];
}

export interface PlacementDecision {
  mode: PanelMode;
  selectedCandidateId: string | null;
  panelX: number | null;
  panelY: number | null;
  panelWidth: number | null;
  panelHeight: number | null;
  reasonCode:
    | "NO_SPACE"
    | "LOW_CONFIDENCE"
    | "BLOCKED_SITE"
    | "SUCCESS"
    | "PERMISSION_DISABLED";
}

export interface PanelPlacement {
  id: string;
  mode: Exclude<PanelMode, "hidden">;
  panelX: number;
  panelY: number;
  panelWidth: number;
  panelHeight: number;
}

export interface AssistContentCard {
  id: string;
  title: string;
  body: string;
  source: "local" | "remote" | "api";
  sourceLabel?: string;
  generatedAt: string;
}

export interface ApiAccountSettings {
  weatherLocation: string;
  openWeatherApiKey: string;
  newsApiKey: string;
  newsCountryCode: string;
  apiNinjasApiKey: string;
  nasaApiKey: string;
  marketAssetId: string;
  marketCurrency: string;
}

export interface DomainPlacementPreset {
  hostnamePattern: string;
  pathPrefix?: string;
  panelXPercent: number;
  panelYPercent: number;
  panelWidthPercent: number;
  panelHeightPercent: number;
  enabled: boolean;
  floatOnScroll?: boolean;
}

export interface PagePanelOverride {
  pageKey: string;
  width: number;
  height: number;
  updatedAt: string;
}

export type HorizontalAnchor = "left" | "right";
export type VerticalAnchor = "top" | "bottom";

export interface PagePanelLayout {
  pageKey: string;
  width: number;
  height: number;
  panelXPercent: number;
  panelYPercent: number;
  horizontalAnchor: HorizontalAnchor;
  verticalAnchor: VerticalAnchor;
  floatEnabled: boolean;
  updatedAt: string;
}

export interface DomainRememberedLayout {
  hostname: string;
  width: number;
  height: number;
  panelXPercent: number;
  panelYPercent: number;
  horizontalAnchor: HorizontalAnchor;
  verticalAnchor: VerticalAnchor;
  floatEnabled: boolean;
  updatedAt: string;
}

export interface PageCloseSnooze {
  pageKey: string;
  hiddenUntil: string;
  updatedAt: string;
}

export interface ContentRequestPayload {
  url: string;
  title: string;
  hostname: string;
  query: string;
  /** Privacy-safe sanitized context for provider payloads (FR-011 / FR-012). */
  sanitizedContext?: Record<string, unknown>;
  preferences: {
    fallbackMode: FallbackMode;
    selectedContentType: ContentType;
    contentSource: ContentSourceMode;
    remoteEndpoint: string;
    apiAccounts: ApiAccountSettings;
  };
}

export interface ContentResponsePayload {
  card: AssistContentCard;
  sourceUsed: "local" | "remote" | "api";
  queueDepth: number;
}

export type FallbackMode =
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
  | "none";

export interface UserPreferences {
  enabled: boolean;
  blockedDomains: string[];
  allowedDomains: string[];
  preferDomainPlacementPresets: boolean;
  domainPlacementPresets: DomainPlacementPreset[];
  panelWidthPx: number;
  panelHeightPx: number;
  minWhitespaceWidthPx: number;
  minWhitespaceHeightPx: number;
  panelUsageWidthPercent: number;
  panelUsageHeightPercent: number;
  whitespacePaddingPercent: number;
  maxAssistBoxes: 1 | 2 | 3 | 4 | 5;
  panelSidePreference: PanelSidePreference;
  enabledContentTypes: ContentType[];
  fallbackMode: FallbackMode;
  contentSource: ContentSourceMode;
  remoteEndpoint: string;
  apiAccounts: ApiAccountSettings;
  panelTheme: PanelTheme;
  providerRecommendationsEnabled: boolean;
  showSourceBadge: boolean;
  debugShowAllWhitespace: boolean;
  adEndpoint: string;
  adCarouselIntervalMs: number;
  useMockAds: boolean;
  reorganizerEnabled: boolean;
  closeSnoozeMinutes: number;
}

// --- Google Search Results Reorganizer Types ---

export type DetectionStrategyType =
  | "attribute"
  | "text"
  | "pattern"
  | "structural";

export type ReorganizerSectionType = "ai-overview" | "people-also-ask";

export interface DetectedSection {
  element: HTMLElement;
  sectionType: ReorganizerSectionType;
  detectedBy: DetectionStrategyType[];
  confidence: number;
  parentContainer: HTMLElement;
}

export interface RelocationRecord {
  id: string;
  original: HTMLElement;
  clone: HTMLElement;
  originalParent: HTMLElement;
  originalNextSibling: Node | null;
  sectionType: ReorganizerSectionType;
}

export interface SidePanelState {
  visible: boolean;
  width: number;
  relocations: RelocationRecord[];
  scrollTop: number;
}

export interface ReorganizerState {
  enabled: boolean;
  itemsMovedTotal: number;
  sessionCount: number;
  lastActiveAt: string;
}

export interface DetectionResult_Reorg {
  sections: DetectedSection[];
  strategyResults: Map<DetectionStrategyType, HTMLElement[]>;
  elapsedMs: number;
}
