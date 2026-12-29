export type EdgeAffinity = "right" | "left" | "center";

export type PanelMode = "panel" | "compact" | "hidden";
export type ContentType =
  | "calendar"
  | "reminder"
  | "image"
  | "reddit"
  | "google_news"
  | "x_news"
  | "joke"
  | "quote";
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

export interface DominantCardSize {
  width: number;
  height: number;
  count: number;
  aspectRatio: number;
  /** Viewport rects of the cards that formed the dominant size, used to align to the page grid. */
  members?: Rect[];
}

/** The shared look of repeated box-like elements (cards) on the page. */
export interface CardStyle {
  radius: number;
  borderWidth: number;
  borderStyle: string;
  borderColor: string;
  boxShadow: string;
  background: string | null;
  /** Background of the surface the cards sit on. */
  surface: string | null;
  paddingX: number;
  paddingY: number;
  count: number;
}

export interface PageTypography {
  fontFamily: string;
  fontSize: number;
  color: string;
  textAlign: "start" | "center";
}

export interface PageStyleProfile {
  card: CardStyle | null;
  /** 0..1 confidence that `card` is the page's consistent box style. */
  cardConfidence: number;
  typography: PageTypography | null;
  /** 0..1 evidence that the page's dominant text style is known well enough to copy. */
  typographyConfidence: number;
}

/** Why a placement was (or was not) judged a confident, non-intrusive fit. */
export interface PlacementFit {
  ok: boolean;
  /** Weakest-link confidence across clearance, surface, and style match (0..1). */
  confidence: number;
  clearancePx: number;
  requiredClearancePx: number;
  surfaceUniformity: number;
  surfaceColor: string | null;
  styleMatch: number;
  reason: "ok" | "unverified" | "overlap" | "clearance" | "surface" | "style";
}

export interface FocalLandmark {
  id?: string;
  rect: Rect;
  aspectRatio: number;
  borderRadius?: number;
  type: "video" | "article" | "media" | "canvas";
  selector?: string;
}

export interface ViewportSnapshot {
  timestamp: string;
  viewportWidth: number;
  viewportHeight: number;
  whitespaceRatio: number;
  candidateRects: WhitespaceCandidate[];
  dominantCard?: DominantCardSize | null;
  focalLandmark?: FocalLandmark | null;
  pageStyle?: PageStyleProfile | null;
}

export interface DetectionResult {
  snapshot: ViewportSnapshot;
  candidates: WhitespaceCandidate[];
  dominantCard?: DominantCardSize | null;
  focalLandmark?: FocalLandmark | null;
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
  fit?: PlacementFit;
  strategyId?: string;
  shapeMatched?: boolean;
}

export interface PanelPlacement {
  id: string;
  mode: Exclude<PanelMode, "hidden">;
  panelX: number;
  panelY: number;
  panelWidth: number;
  panelHeight: number;
  userMoved?: boolean;
}

export interface PageContext {
  urlClass: "search" | "shopping" | "docs" | "news" | "social" | "other";
  domain: string;
  titleTokens: string[];
  queryTokens: string[];
  language: string;
}

export interface PlacementEnvelope {
  mode: Exclude<PanelMode, "hidden">;
  width: number;
  height: number;
}

export interface AssistContentCard {
  id: string;
  type: ContentType;
  source: "local";
  title: string;
  body: string;
  sourceLabel?: string;
  generatedAt: string;
}

export interface DomainPlacementPreset {
  hostnamePattern: string;
  pathPrefix?: string;
  panelXPercent: number;
  panelYPercent: number;
  panelWidthPercent: number;
  panelHeightPercent: number;
  enabled: boolean;
}

export interface PagePanelOverride {
  pageKey: string;
  width: number;
  height: number;
  updatedAt: string;
}

export interface ContentRequestPreferences {
  fallbackMode: FallbackMode;
  selectedContentType: ContentType;
  enabledContentTypes: ContentType[];
}

export interface ContentRequestPayload {
  requestId: string;
  pageContext: PageContext;
  placement: PlacementEnvelope;
  preferences: ContentRequestPreferences;
}

export type FallbackMode =
  | "calendar"
  | "reminder"
  | "image"
  | "reddit"
  | "google_news"
  | "x_news"
  | "joke"
  | "quote"
  | "none";

export interface DomainSettings {
  alternateViewEnabled?: boolean;
  contentBoxesEnabled?: boolean;
  contentBoxUrlPatterns?: string[];
}

export interface UserPreferences {
  enabled: boolean;
  domainSettings: Record<string, DomainSettings>;
  blockedDomains: string[];
  allowedDomains: string[];
  allowedUrlPatterns: string[];
  preferDomainPlacementPresets: boolean;
  domainPlacementPresets: DomainPlacementPreset[];
  panelWidthPx: number;
  panelHeightPx: number;
  minWhitespaceWidthPx: number;
  minWhitespaceHeightPx: number;
  panelOccupancyPercent: number;
  whitespacePaddingPercent: number;
  maxAssistBoxes: 1 | 2 | 3 | 4 | 5;
  panelSidePreference: PanelSidePreference;
  enabledContentTypes: ContentType[];
  fallbackMode: FallbackMode;
  panelTheme: PanelTheme;
  debugShowAllWhitespace: boolean;
  siteRestructuringEnabled: boolean;
  googleSearchAiOverviewSide: "left" | "right";
  /**
   * Where Google's extra result sections go when there is no AI Overview:
   * "side" = the free column to the right of results,
   * "edge" = Tools row dropdowns, "results" = left where Google put them.
   */
  googleSearchExtraSections: "side" | "edge" | "results";
  /** When true, moves "People also search for" / "Related searches" into a hover menu before "Any time". */
  googleSearchRelatedSearchesPopup: boolean;
  /** When true, shows the quick "Any time" filter dropdown in the top bar. */
  googleSearchTimeFilter: boolean;
  /** When true, automatically clicks "Show more" on collapsed AI Overviews. */
  googleSearchAutoExpandAiOverview: boolean;
  googleSearchResultDensity: "native" | "compact";
  /** When true, shifts Google Search page grids left to widen the side column and center the layout. */
  googleSearchMaximizeContentSpace: boolean;
  /** When true, shows an on-device Local AI Overview when Google's native AI Overview is absent. */
  googleSearchLocalAiOverview: boolean;
  /** How Local AI keeps the on-device model session warm across searches. */
  googleSearchLocalAiKeepWarmMode: "off" | "interval" | "always";
  /** Minutes to keep the on-device model session warm when mode is "interval". */
  googleSearchLocalAiKeepWarmMinutes: number;
  /** Minutes to cache Local AI Overview results for the same normalized query (0 disables caching). */
  googleSearchLocalAiCacheTtlMinutes: number;
  /** How Local AI Overview behaves when a Google Knowledge Panel occupies #rhs. */
  googleSearchKnowledgePanelMode: "above" | "keep-only";
  /** User-adjusted width in pixels for the Google / Local AI Overview pane, or null for auto. */
  /** Percentage of the window width; null uses the default. */
  googleSearchAiOverviewWidthPct: number | null;
  /** Horizontal shift of the on-device overview card, from dragging its edges. */
  googleSearchAiOverviewOffsetPx: number;
  siteViewsExcludedDomains: string[];
  disabledSiteAdapters: string[];
  heroCompanionPlacementEnabled: boolean;
  /**
   * Master switch for my content boxes: whitespace detection and box placement run only when it
   * is on, and per-site content settings apply only then. Off by default while the feature is
   * beta and its settings are hidden.
   */
  myContentEnabled: boolean;
  /**
   * Reveals advanced layout-editing controls (for example selecting a parent element). Off by
   * default; there is no settings UI for it yet.
   */
  advancedEditing: boolean;
  /**
   * Sends anonymous error/incompatibility reports and daily usage counts to PostHog. On by
   * default; can be turned off in Configuration Center.
   */
  telemetryEnabled: boolean;
}

export type AdapterDecisionReason =
  | "transformed"
  | "disabled"
  | "route-mismatch"
  | "target-missing"
  | "target-ambiguous"
  | "destination-unsafe"
  | "target-invalidated"
  | "restored"
  | "apply-failed";

export type AdapterProbeStatus = "eligible" | "ineligible" | "ambiguous";

export interface AdapterProbeResult {
  status: AdapterProbeStatus;
  reason: AdapterDecisionReason;
  target?: HTMLElement;
  /** When set, every node to relocate (in page order, `target` first) instead of `target` alone. */
  targets?: HTMLElement[];
}

export interface SiteAdapter {
  id: string;
  version: number;
  configure?(prefs: UserPreferences): void;
  matches(url: URL): boolean;
  probe(doc: Document): AdapterProbeResult;
  apply(doc: Document, probeResult: AdapterProbeResult): boolean;
  restore(): void;
  isTransformed(): boolean;
  /** Adds optional modules that arrived after the layout was applied. */
  amend?(doc: Document): void;
  /** Lets the adapter ask the runtime for another cycle. */
  setInvalidationHandler?(handler: (() => void) | null): void;
  safetyStatus?(): AdapterSafetyStatus;
}

/** The adapter's lifecycle state for the current document and its stable reason code. */
export interface AdapterSafetyStatus {
  state: string;
  reason: string | null;
}

