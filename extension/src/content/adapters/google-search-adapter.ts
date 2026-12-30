import type { AdapterProbeResult, AdapterSafetyStatus, SiteAdapter, UserPreferences } from "../../shared/types";
import {
  AI_OVERVIEW_DEFAULT_WIDTH_PCT,
  AI_OVERVIEW_RESIZE_MAX_PX,
  AI_OVERVIEW_RESIZE_MIN_PX,
} from "../../shared/constants";
import { saveUserPreferences } from "../../shared/storage";

declare const __ALTVIEW_TEST_BUILD__: boolean;
import { TransactionLedger, type RestoreOutcome } from "./transaction-ledger";
import { GoogleEdgePanel, HOVER_CLOSE_DELAY_MS } from "./google-edge-panel";
import { AiOverviewExpander, GOOGLE_AI_ANSWER_EXPANDER } from "./google-ai-expansion";
import { AiOverviewPin, PINNED_ATTRIBUTE } from "./google-ai-pin";
import { GoogleAiResizeHandles, type ResizeEdge } from "./google-ai-resize";
import { GoogleLocalAiController, type CachedLocalAiOverview } from "./google-local-ai";
import { OnDeviceModelPreparer } from "./local-ai-preparer";
import { LocalAiStatusIndicator } from "./local-ai-status-indicator";
import { extractSearchQuery } from "../local-ai-query";
import { attachResultClickTracker, extractSerpEvidence } from "../local-ai-serp";
import {
  detectGoogleSearchTab,
  resolveGoogleSearchTabFromUrl,
  type GoogleSearchTab,
} from "../../shared/google-search-tab";
import { buildQueryCacheKey } from "../../shared/local-ai-cache";
import { recordResultClick, recordSearchQuery } from "../../shared/local-search-log";
import { findSideSections, hasRenderedContent } from "./google-sections";
import { checkBaseline, roleElement, type GoogleRole } from "./google-roles";
import type { GoogleHeal, GoogleHealHost } from "./google-heal";
import { LEGACY_COLUMN_PLAN, LEGACY_MIN_TRACKS, nativeStartLine, planColumns, type ColumnPlan } from "./google-grid-plan";
import {
  attachGoogleToolbarControl,
  canPlaceGoogleToolbar,
  clearOpenGoogleToolbarPopup,
  GOOGLE_TOOLBAR_ARROW_HTML,
  googleToolbarBoxes,
  googleToolbarTabStyle,
  registerOpenGoogleToolbarPopup,
} from "./google-search-toolbar";
import {
  AI_OVERVIEW_TITLE,
  GEOMETRY_THRESHOLDS,
  SafetyLifecycle,
  assessIdentity,
  checkGeometry,
  inheritedTerminalState,
  interactionBlocksMove,
  isRendered,
  qualifiesAsAiOverview,
  toBox,
  writeDocumentMarker,
  type ClipObservation,
  type GeometryObservation,
  type SafetyReason,
} from "./google-search-safety";

// Shortest gap between two target-state validation passes while the layout is active.
const VERIFY_MIN_INTERVAL_MS = 250;

// Validation passes after application, so layout that settles late is still checked.
const VERIFY_SETTLE_DELAYS_MS = [0, 300, 1200];

/** What the page looked like immediately before the transaction wrote to it. */
interface BaseState {
  horizontalOverflow: number;
  clips: Map<Element, ClipObservation>;
  results: HTMLElement | null;
  resultChildren: Element[];
  active: Element | null;
  fields: Map<HTMLInputElement | HTMLTextAreaElement, string>;
}

// Identity of the search roots, so a declined page is evaluated again when Google replaces one.
const rootIdentities = new WeakMap<Element, number>();
let nextRootIdentity = 1;

const GOOGLE_WEB_RESULT = ".tF2Cxc, [data-snc]";
// One organic result: the markup Google serves now (.tF2Cxc inside a .MjjYud module) and, as a fallback
// for pages that predate it, the older .g. Used to find results, never to decide that a page has none.
const GOOGLE_RESULT_ITEM = ".MjjYud, .tF2Cxc, [data-snc]";
const GOOGLE_LEGACY_RESULT_ITEM = ".g";
// Google's ads modules. They ride in the same grid unit as the AI Overview on the 2026-12 markup but
// belong with the results, not in the overview's rail.
const GOOGLE_ADS = "#tads, #tadsb, #tvcap";
const GOOGLE_AI_CONTENT = '#Odp5De, #ai-overview-block, .ai-overview-container, .hdzaWe, [data-attrid="AIOverview"], [data-component="uni-ai-generated-summary"]';
// Google's live AI roots. Their native ancestor chain must survive every layout (see apply).
const GOOGLE_AI_ROOTS = "#eKIzJc, #Odp5De, [data-lf-root]";
const TWO_COLUMN_MIN_VIEWPORT = 1100;

// Whitespace padding separating left content pane and right rail content from the dividing line
const PANE_WHITESPACE_PADDING = "40px";

// Maximum gap between the native results box and the right rail's divider edge before pulling the rail closer
const RIGHT_RAIL_MAX_GAP_PX = 24;

// Whitespace padding on the right edge so right rail content leaves white space before the browser border
const RIGHT_EDGE_WHITESPACE_PADDING = "40px";

// Google lays out the header, tab bar, results (#rcnt) and footer on one shared page grid class,
// as are full-width blocks above the results such as a stock chart (q=broadcom+stock). The
// relocated overview carries inner copies of it, which must not move. Verified live on
// q=cloudflare+vs+github+pages.
const GOOGLE_PAGE_GRID = ".YNk70c";

// Google's header logo; on wide screens it hangs in the left gutter, left of the search box.
const GOOGLE_HEADER_LOGO = "#logo";

// Narrowest gap left between the viewport edge and the Google logo when the page shifts left.
const MIN_EDGE_MARGIN_PX = 24;

// Fraction of available left whitespace to reclaim when Maximize space is enabled.
const MAXIMIZE_LEFT_SHIFT_RATIO = 0.35;

// Scale applied to the left results column width (~15% narrower) when Maximize space is enabled.
const MAXIMIZE_RESULTS_WIDTH_SCALE = 0.85;

const RAIL_MAX_TEXT_WIDTH_PX = 760;
const RAIL_MIN_TEXT_WIDTH_PX = 320;
const MAX_EXTRA_PANE_GAP_PX = 30;
const EXTRA_PANE_GAP_START_PX = 1150;
const EXTRA_PANE_GAP_END_PX = 1630;

// Maximum width for the AI Overview pane on the left, increased to provide a spacious reading layout
const AI_OVERVIEW_MAX_TEXT_WIDTH_PX = 720;

// Widest the side column of extra sections grows; Google designs those sections for 652px.
const SIDE_COLUMN_MAX_WIDTH_PX = 600;
// The smallest gap a widened on-device card leaves to the viewport edge or the column divider.
const LOCAL_AI_CARD_EDGE_MARGIN_PX = 24;
const SIDE_COLUMN_INNER_PADDING_PX = 56;
const SIDE_COLUMN_EDGE_PADDING_PX = 32;
const SIDE_COLUMN_DIVIDER_INSET_PX = 16;
const SIDE_COLUMN_MIN_WIDTH_PX = 360;

export interface TimeFilterOption {
  label: string;
  param: string;
}

export const GOOGLE_TIME_FILTER_OPTIONS: TimeFilterOption[] = [
  { label: "Any time", param: "" },
  { label: "Past hour", param: "qdr:h" },
  { label: "Past 24 hours", param: "qdr:d" },
  { label: "Past week", param: "qdr:w" },
  { label: "Past month", param: "qdr:m" },
  { label: "Past year", param: "qdr:y" },
  { label: "Custom range...", param: "custom" },
];

// Pixel widths of a resolved grid-template-columns value ("260px 36px … 300px"), or null when the
// value is unresolved: hidden grids report "minmax(0px, 260px) repeat(20, 36px) …".
function parsePxTracks(template: string): number[] | null {
  const parts = template.trim().split(/\s+/);
  if (!parts.every((part) => /^-?\d*\.?\d+px$/.test(part))) {
    return null;
  }
  return parts.map((part) => Number.parseFloat(part));
}

// Number of columns an unresolved grid-template-columns value defines, expanding repeat(<n>, …).
function countGridColumns(template: string): number {
  const expanded = template
    .replace(/repeat\(\s*(\d+)\s*,((?:[^()]|\([^()]*\))*)\)/g, (_match, count: string, tracks: string) =>
      ` ${tracks} `.repeat(Number(count)),
    )
    .replace(/\[[^\]]*\]/g, " ");
  return expanded.match(/[a-z-]+\([^()]*\)|[^\s()]+/g)?.length ?? 0;
}

/** Pane style properties that differ between the overview on the left and on the right. */
const SIDE_STYLE_PROPERTIES = [
  "grid-column", "background-image", "background-repeat", "background-position", "background-size",
  "margin-left", "padding-left", "padding-right", "min-width", "width", "flex", "max-width", "order",
] as const;

/** Inline declarations of SIDE_STYLE_PROPERTIES; null for a property the pane did not declare. */
type SideStyles = Map<HTMLElement, Map<string, { value: string; priority: string } | null>>;

function captureSideStyles(panes: HTMLElement[]): SideStyles {
  const captured: SideStyles = new Map();
  for (const pane of panes) {
    const declared = new Map<string, { value: string; priority: string } | null>();
    for (const property of SIDE_STYLE_PROPERTIES) {
      const value = pane.style.getPropertyValue(property);
      declared.set(property, value ? { value, priority: pane.style.getPropertyPriority(property) } : null);
    }
    captured.set(pane, declared);
  }
  return captured;
}

export class GoogleSearchAdapter implements SiteAdapter {
  readonly id = "google-search-ai-overview";
  readonly version = 1;
  private readonly ledger = new TransactionLedger();
  private transformed = false;
  /** Grid lines for the panes, resolved from the page's own tracks before the first write. */
  private columnPlan: ColumnPlan | null = null;
  private currentTarget: HTMLElement | null = null;
  /** The grid unit moved to the rail as a whole (its ads wrapper held nothing then); null when the overview is pinned. */
  private movedUnit: HTMLElement | null = null;
  // Expands Google's collapsed AI Overview once the layout is active (google-ai-expansion.ts).
  private readonly expander = new AiOverviewExpander();
  // What the right rail currently holds: the AI Overview, or Google's custom answer blocks
  private mode: "ai-overview" | "custom-answers" | null = null;
  // Page grids shifted to center the layout, with their own inline grid-template-columns
  private centeredGrids = new Map<HTMLElement, { value: string; priority: string }>();
  // Non-grid header/navigation elements shifted via margin-left or padding-left to match #rcnt.
  private centeredOffsets = new Map<HTMLElement, { property: "margin-left" | "padding-left"; value: string; priority: string }>();
  // Removes the resize listener that recenters the page: Google's grid depends on the viewport width
  private detachRecenterListener: (() => void) | null = null;
  private questionEdgePanel: GoogleEdgePanel | null = null;
  private readonly questionModules = new Set<HTMLElement>();
  private relatedEdgePanel: GoogleEdgePanel | null = null;
  private readonly relatedModules = new Set<HTMLElement>();
  private timeFilterHost: HTMLElement | null = null;
  private resultModulesObserver: MutationObserver | null = null;
  private detachResultModulesWatcher: (() => void) | null = null;
  private videoEdgePanel: GoogleEdgePanel | null = null;
  private readonly videoModules = new Set<HTMLElement>();
  private sectionsPlacement: UserPreferences["googleSearchExtraSections"] = "side";
  // Whether this layout puts extra sections in a side column instead of Tools row dropdowns.
  private sideActive = false;
  // Resolved target for non-related sections during the active transformation ("side" or "edge" dropdowns).
  private sectionTarget: "side" | "edge" | null = null;
  // Where extra sections are stacked: below the overview, Google's side panel, or our column.
  private sideHost: HTMLElement | null = null;
  // Sections moved into sideHost, with their priority (google-sections.ts).
  private readonly sideSections = new Map<HTMLElement, number>();
  private relatedSearchesPopup = true;
  private timeFilterEnabled = true;
  private autoExpandAiOverview = true;
  private resultDensity: "native" | "compact" = "compact";
  private maximizeContentSpace = false;
  private localAiOverviewEnabled = true;
  private localAiCacheTtlMinutes = 60;
  private knowledgePanelMode: UserPreferences["googleSearchKnowledgePanelMode"] = "above";
  private localAiController: GoogleLocalAiController | null = null;
  private readonly modelPreparer = new OnDeviceModelPreparer();
  private preparingIndicator: LocalAiStatusIndicator | null = null;
  private localAiSettleMs: number | undefined;
  private localAiDismissedHref: string | null = null;
  private localAiCache = new Map<string, { href: string; entry: CachedLocalAiOverview; cachedAt: number }>();
  private aiOverviewWidthPct: number | null = null;
  // The drag preview and a not-yet-stored commit are kept apart from the saved width: every runtime cycle
  // re-reads preferences, and a difference there is treated as a settings change that rebuilds the layout.
  private previewWidthPx: number | null = null;
  /** How far the on-device card's left edge sits from the pane's content edge. */
  private cardOffsetPx = 0;
  private previewOffsetPx: number | null = null;
  private pendingWidth: {
    from: number | null;
    fromOffsetPx: number;
    to: number | null;
    offsetPx: number;
  } | null = null;
  /** The on-device card's width as first laid out; it keeps that size when the window grows. */
  private resizeHandles: GoogleAiResizeHandles | null = null;
  private lastAppliedViewportWidth = 0;
  private detachNativeClickTracker: (() => void) | null = null;
  private detachTimeFilterListener: (() => void) | null = null;
  private detachAuxiliaryLayout: (() => void) | null = null;
  private detachAiModeGuard: (() => void) | null = null;
  // The AI Overview shown in the rail while it stays in its native parent (see google-ai-pin.ts).
  private pin: AiOverviewPin | null = null;

  private readonly lifecycle = new SafetyLifecycle();
  private doc: Document | null = null;
  private lastHref = "";
  private lastTab: GoogleSearchTab | null = null;
  private appliedTab: GoogleSearchTab | null = null;
  private appliedQuery: string | null = null;
  private lastDecline: AdapterProbeResult | null = null;
  private invalidate: (() => void) | null = null;
  // The two side-by-side panes of the applied layout, when it has them.
  private panes: { results: HTMLElement; overview: HTMLElement } | null = null;
  /** The overview pane while it is placed left of the results; the results then fill the right column. */
  private leftOverviewPane: HTMLElement | null = null;
  /**
   * How the applied panes sit in #rcnt, with their side styles as they were before the overview
   * was placed on a side. A side change re-places the panes from this in place.
   */
  private paneFrame: { rcnt: HTMLElement; isGrid: boolean; isFlex: boolean; unsided: SideStyles } | null = null;
  // Re-runs Maximize content space centering for the current side, while it is active.
  private recenterLayout: (() => void) | null = null;
  private baseState: BaseState | null = null;
  private abortReason: SafetyReason = "UNSAFE_MOVEMENT_BOUNDARY";
  private stopMonitoring: (() => void) | null = null;
  private requestVerification: (() => void) | null = null;
  private detachInteractionWait: (() => void) | null = null;

  /** Self-healing of the roles below; null when the page's storage is not available (tests, other frames). */
  private heal: GoogleHeal | null = null;
  /** The role elements the last probe found on Google's own layout, used while the layout is applied. */
  private roleElements: Partial<Record<GoogleRole, HTMLElement>> = {};
  /** The page those elements were found on: a same-document navigation makes them stale. */
  private roleElementsHref = "";
  /** Whether the probe that found them ran with the learned locators already read. */
  private roleElementsLearned = false;

  constructor(private aiOverviewSide: "left" | "right" = "right") {}

  /** Gives the adapter its learned locators and lets it record drift (content startup). */
  useHeal(heal: GoogleHeal | null): void {
    this.heal = heal;
  }

  /**
   * A role's element: the one the last probe found while it is still in the page, else the role resolved now
   * (a learned locator, or the primary selector). The adapter's own #rhs, created when Google has none, is
   * found the second way.
   */
  private roleElement(doc: Document, role: GoogleRole): HTMLElement | null {
    const found = this.roleElements[role];
    if (found?.isConnected && found.ownerDocument === doc && this.roleElementsHref === (doc.location?.href ?? "")) return found;
    return roleElement(doc, role, this.heal?.learned()[role]);
  }

  private healHost(doc: Document): GoogleHealHost {
    const href = doc.location?.href ?? "";
    return {
      doc,
      current: () => this.doc === doc && (doc.location?.href ?? "") === href,
      active: () => this.transformed && this.lifecycle.state === "active",
      clean: () => !this.transformed && !this.ledger.isActive() && this.lifecycle.state !== "applying",
      failed: () => this.lifecycle.terminal,
      invalidate: () => this.invalidate?.(),
      element: (role) => this.roleElements[role] ?? null,
      appliedWithLearned: () => this.roleElementsLearned,
      waitRemaining: () => this.lifecycle.waitRemaining,
    };
  }

  /** Overrides the settle delay before Local AI Overview connects (used by unit/integration tests). */
  setLocalAiSettleMs(ms: number | undefined): void {
    this.localAiSettleMs = ms;
  }

  configure(prefs: UserPreferences): void {
    const side = prefs.googleSearchAiOverviewSide === "left" ? "left" : "right";
    const sections = prefs.googleSearchExtraSections === "edge" || prefs.googleSearchExtraSections === "results" ? prefs.googleSearchExtraSections : "side";
    const relatedPopup = prefs.googleSearchRelatedSearchesPopup !== false;
    const timeFilter = prefs.googleSearchTimeFilter !== false;
    const autoExpand = prefs.googleSearchAutoExpandAiOverview !== false;
    const density = prefs.googleSearchResultDensity === "compact" ? "compact" : "native";
    const maximizeContentSpace = prefs.googleSearchMaximizeContentSpace === true;
    const localAiOverview = prefs.googleSearchLocalAiOverview !== false;
    const localAiCacheTtlMinutes =
      typeof prefs.googleSearchLocalAiCacheTtlMinutes === "number" &&
      Number.isFinite(prefs.googleSearchLocalAiCacheTtlMinutes)
        ? Math.max(0, Math.min(1440, Math.round(prefs.googleSearchLocalAiCacheTtlMinutes)))
        : 60;
    this.localAiCacheTtlMinutes = localAiCacheTtlMinutes;
    const knowledgePanelMode = prefs.googleSearchKnowledgePanelMode === "keep-only" ? "keep-only" : "above";
    let overviewWidthPct =
      typeof prefs.googleSearchAiOverviewWidthPct === "number" && Number.isFinite(prefs.googleSearchAiOverviewWidthPct)
        ? prefs.googleSearchAiOverviewWidthPct
        : null;
    let cardOffsetPx = prefs.googleSearchAiOverviewOffsetPx || 0;
    if (this.pendingWidth) {
      // Preferences read before our own save landed still hold the old size.
      if (overviewWidthPct === this.pendingWidth.from && cardOffsetPx === this.pendingWidth.fromOffsetPx) {
        overviewWidthPct = this.pendingWidth.to;
        cardOffsetPx = this.pendingWidth.offsetPx;
      } else this.pendingWidth = null;
    }
    const offsetChanged = cardOffsetPx !== this.cardOffsetPx;
    this.cardOffsetPx = cardOffsetPx;
    const othersUnchanged = sections === this.sectionsPlacement &&
      relatedPopup === this.relatedSearchesPopup &&
      timeFilter === this.timeFilterEnabled &&
      autoExpand === this.autoExpandAiOverview &&
      density === this.resultDensity && maximizeContentSpace === this.maximizeContentSpace &&
      localAiOverview === this.localAiOverviewEnabled &&
      knowledgePanelMode === this.knowledgePanelMode;
    if ((overviewWidthPct !== this.aiOverviewWidthPct || offsetChanged) && side === this.aiOverviewSide && othersUnchanged) {
      this.aiOverviewWidthPct = overviewWidthPct;
      if (this.transformed && this.doc && this.panes?.overview?.isConnected) {
        if (overviewWidthPct !== null || this.localAiCard()) {
          this.applyOverviewWidth(this.doc);
        } else {
          this.restore();
          this.invalidate?.();
        }
      }
      return;
    }
    if (side !== this.aiOverviewSide && othersUnchanged && overviewWidthPct === this.aiOverviewWidthPct && this.switchSideInPlace(side)) {
      return;
    }
    if (side !== this.aiOverviewSide || sections !== this.sectionsPlacement ||
      relatedPopup !== this.relatedSearchesPopup || timeFilter !== this.timeFilterEnabled ||
      autoExpand !== this.autoExpandAiOverview || density !== this.resultDensity ||
      maximizeContentSpace !== this.maximizeContentSpace ||
      localAiOverview !== this.localAiOverviewEnabled ||
      knowledgePanelMode !== this.knowledgePanelMode ||
      overviewWidthPct !== this.aiOverviewWidthPct) {
      this.restore();
      this.aiOverviewSide = side;
      this.sectionsPlacement = sections;
      this.relatedSearchesPopup = relatedPopup;
      this.timeFilterEnabled = timeFilter;
      this.autoExpandAiOverview = autoExpand;
      this.resultDensity = density;
      this.maximizeContentSpace = maximizeContentSpace;
      this.localAiOverviewEnabled = localAiOverview;
      this.knowledgePanelMode = knowledgePanelMode;
      this.aiOverviewWidthPct = overviewWidthPct;
      this.localAiDismissedHref = null;
      if (!localAiOverview) this.stopModelPreparation();
    }
  }

  matches(url: URL): boolean {
    const host = url.hostname.toLowerCase();
    const isGoogle =
      host === "www.google.com" ||
      host === "google.com" ||
      host.endsWith(".google.com") ||
      /(^|\.)google\.[a-z.]+$/.test(host);
    const isSearchPath =
      url.pathname === "/search" ||
      url.pathname.startsWith("/search/") ||
      url.pathname === "/";

    // Test builds also recognise the local fixture server; the shipped build compiles this out.
    const isFixture =
      __ALTVIEW_TEST_BUILD__ &&
      (host === "127.0.0.1" || host === "localhost") &&
      url.pathname.includes("google-search");

    // Specialist tabs (Images, Videos, Web, AI Mode, etc.) keep their native layouts;
    // All, News, Forums, and Shopping are supported.
    if (resolveGoogleSearchTabFromUrl(url) === null) {
      return false;
    }

    return (isGoogle && isSearchPath) || isFixture;
  }

  setInvalidationHandler(handler: (() => void) | null): void {
    this.invalidate = handler;
  }

  safetyStatus(): AdapterSafetyStatus {
    return { state: this.lifecycle.state, reason: this.lifecycle.reason };
  }

  /**
   * Read-only evaluation of the page. It decides whether a plan is justified and never writes
   * to the document; `apply` and `amend` are the only methods that do.
   */
  probe(doc: Document): AdapterProbeResult {
    this.enterDocument(doc);
    if (this.lifecycle.terminal) {
      return { status: "ineligible", reason: "disabled" };
    }

    const unsupported = this.unsupportedSurface(doc);
    if (this.transformed && this.currentTarget) {
      if (!unsupported && this.planStillHolds(doc)) {
        return { status: "eligible", reason: "transformed", target: this.currentTarget };
      }
      // The runtime answers with a planned restore; the next evaluation builds a new plan.
      if (!unsupported) this.lifecycle.countReplan();
      return unsupported ?? { status: "ineligible", reason: "target-invalidated" };
    }

    const key = this.evaluationKey(doc);
    if (!this.lifecycle.mayEvaluate(key)) {
      return this.lastDecline ?? { status: "ineligible", reason: "target-missing" };
    }
    if (unsupported) {
      return this.decline(key, unsupported.reason === "route-mismatch" ? "UNSUPPORTED_SURFACE" : "INSUFFICIENT_LAYOUT_SPACE", unsupported);
    }
    if (this.lifecycle.replansExhausted) {
      return this.decline(key, "REPLAN_LIMIT", { status: "ineligible", reason: "target-invalidated" });
    }
    if (!this.lifecycle.beginEvaluation()) {
      return this.decline(key, "EVALUATION_LIMIT", { status: "ineligible", reason: "destination-unsafe" });
    }

    const tab = detectGoogleSearchTab(doc);
    if (tab !== "all") {
      return this.probeTabLocalAi(doc, key, tab!);
    }

    // What the adapter relies on must still be there. Drift is judged on the settled page only (see GoogleHeal):
    // until then a page that does not hold waits, untouched, as it would for a component that is still loading.
    const baseline = checkBaseline(doc, this.heal?.learned() ?? {});
    this.heal?.watch(this.healHost(doc), baseline.ok);
    if (!baseline.ok) {
      this.roleElements = {};
      const declined: AdapterProbeResult = { status: "ineligible", reason: "destination-unsafe" };
      if (this.heal?.drifted || !this.lifecycle.wait("COMPONENT_LOADING")) return this.decline(key, "BASELINE_DRIFT", declined);
      return { status: "ineligible", reason: "target-missing" };
    }
    this.roleElements = baseline.elements;
    this.roleElementsHref = doc.location?.href ?? "";
    this.roleElementsLearned = this.heal?.loaded ?? false;

    const candidates = this.findAiOverviewContainers(doc);
    if (candidates.length && !this.hasAiTwoColumnSpace(doc)) {
      return this.decline(key, "INSUFFICIENT_LAYOUT_SPACE", { status: "ineligible", reason: "destination-unsafe" });
    }
    // Uniqueness is mandatory: no marker breaks a tie between plausible components.
    if (candidates.length > 1) {
      return this.decline(key, "AMBIGUOUS_AI_COMPONENT", { status: "ambiguous", reason: "target-ambiguous" });
    }

    // Without AI, extract only supported modules. Unknown content keeps its native position.
    let target = candidates[0];
    let targets: HTMLElement[] | undefined;
    if (!target) {
      const wantSideColumn = this.sectionsPlacement === "side" && this.canUseSideColumn(doc);
      const customAnswers = wantSideColumn
        ? findSideSections(doc).map((section) => section.block)
        : this.findFallbackModules(doc);
      const results = this.roleElement(doc, "resultsList");
      if (!customAnswers.length && results && !wantSideColumn && this.shouldExtractVideos(doc)) {
        customAnswers.push(...this.findVideoBlocks(results));
      }
      if (customAnswers.length === 0 && this.canUseLocalAiOverview(doc)) {
        const localAnchor =
          this.nativeSidePanel(doc) ??
          this.roleElement(doc, "centerColumn") ??
          this.roleElement(doc, "resultsList") ??
          doc.getElementById("search");
        if (localAnchor) {
          customAnswers.push(localAnchor);
        }
      }
      if (customAnswers.length === 0) {
        // The answer or its modules may still be streaming in.
        return this.waitOrDecline(key, "NO_SUPPORTED_COMPONENT", { status: "ineligible", reason: "target-missing" });
      }
      target = customAnswers[0]!;
      targets = customAnswers;
    }

    // Ordinary search results or main layout containers must exist.
    const hasSearchResults = Boolean(
      doc.getElementById("search") ||
        this.roleElement(doc, "resultsList") ||
        doc.querySelector(`${GOOGLE_RESULT_ITEM}, ${GOOGLE_LEGACY_RESULT_ITEM}`) ||
        this.roleElement(doc, "centerColumn") ||
        this.roleElement(doc, "resultsGrid"),
    );
    if (!hasSearchResults) {
      return this.waitOrDecline(key, "NO_SUPPORTED_COMPONENT", { status: "ineligible", reason: "destination-unsafe" });
    }

    return { status: "eligible", reason: "transformed", target, targets };
  }

  /** Applies the plan `probe` justified, then verifies the resulting structure and geometry. */
  apply(doc: Document, probeResult: AdapterProbeResult): boolean {
    this.enterDocument(doc);
    const target = probeResult.target;
    if (this.lifecycle.terminal || this.transformed || !target || !target.parentElement) {
      return false;
    }
    // Explicitly recognized fallback modules: related searches in the rail, Questions at the edge.
    const customAnswers = probeResult.targets?.length ? probeResult.targets : null;

    // Recheck the plan immediately before writing: the page may have changed since the probe.
    if (!target.isConnected || target.ownerDocument !== doc || (!customAnswers && !this.isValidAiOverview(target))) {
      return false;
    }
    const key = this.evaluationKey(doc);
    if (!customAnswers && interactionBlocksMove(doc, [target])) {
      if (this.lifecycle.wait("ACTIVE_INTERACTION")) this.awaitInteractionEnd(doc);
      else this.decline(key, "WAIT_EXPIRED", { status: "ineligible", reason: "destination-unsafe" });
      return false;
    }

    const win = doc.defaultView;
    const anchor = !customAnswers && !this.maximizeContentSpace && this.aiOverviewSide === "right" && win && win.scrollY > 0
      ? this.scrollAnchor(doc, target, win)
      : undefined;
    const anchorTop = anchor?.getBoundingClientRect().top;
    const base = this.captureBaseState(doc, target);
    this.lifecycle.beginApplying();
    // Google's AI Mode handoff depends on the native ancestors of its AI root: no layout write
    // may ever move the root or anything that contains it.
    if (!customAnswers) this.ledger.protect(target);
    for (const root of Array.from(doc.querySelectorAll<HTMLElement>(GOOGLE_AI_ROOTS))) this.ledger.protect(root);
    this.abortReason = "UNSAFE_MOVEMENT_BOUNDARY";
    let applied: boolean;
    try {
      applied = customAnswers ? this.applyFallback(doc, customAnswers) : this.applyOverview(doc, target);
    } catch {
      this.fail("APPLY_EXCEPTION");
      return false;
    }
    if (!applied) {
      // A contract turned out not to hold: undo any writes and leave the page native.
      const outcome = this.teardown();
      if (outcome.status !== "complete") {
        this.latch(this.abortReason, outcome);
      } else {
        this.lifecycle.plannedRestore();
        this.decline(key, this.abortReason, { status: "ineligible", reason: "destination-unsafe" });
      }
      return false;
    }

    this.baseState = base;
    this.appliedTab = detectGoogleSearchTab(doc);
    this.appliedQuery = extractSearchQuery(doc);
    const violation = this.structureViolation(doc, base) ?? this.geometryViolation(doc);
    if (violation) {
      this.fail(violation);
      return false;
    }
    if (anchor?.isConnected && anchorTop !== undefined && doc.scrollingElement) {
      const displacement = anchor.getBoundingClientRect().top - anchorTop;
      if (Math.abs(displacement) > 1) doc.scrollingElement.scrollTop += displacement;
    }
    this.lifecycle.activate();
    this.lastAppliedViewportWidth = win?.innerWidth ?? 0;
    writeDocumentMarker(doc, "transformed");
    this.startMonitoring(doc);
    this.installAiModeGuard(doc);
    this.startExpansion();
    if (!customAnswers && this.localAiOverviewEnabled) {
      this.startNativeSearchLogging(doc);
    }
    return true;
  }

  /**
   * The first organic result in view, which the page is scrolled to keep in place. Organic results
   * come before bare .MjjYud modules, and nothing that holds or sits inside an AI root qualifies:
   * the overview's own wrapper moves when the overview is pinned, and would drag the page with it.
   */
  private scrollAnchor(doc: Document, target: HTMLElement, win: Window): HTMLElement | undefined {
    const aiRoots = [target, ...Array.from(doc.querySelectorAll<HTMLElement>(GOOGLE_AI_ROOTS))];
    const inView = (result: HTMLElement) => {
      if (aiRoots.some((root) => result.contains(root) || root.contains(result))) return false;
      const box = result.getBoundingClientRect();
      return box.bottom > 0 && box.top < win.innerHeight;
    };
    for (const selector of [GOOGLE_WEB_RESULT, ".MjjYud", GOOGLE_LEGACY_RESULT_ITEM]) {
      const found = Array.from(doc.querySelectorAll<HTMLElement>(`#rso :is(${selector})`)).find(inView);
      if (found) return found;
    }
    return undefined;
  }

  /** Expands the collapsed overview, now or when Google finishes rendering it. */
  private startExpansion(): void {
    if (!this.autoExpandAiOverview) return;
    const answer = this.currentTarget;
    if (this.mode !== "ai-overview" || !answer) return;
    const generation = this.lifecycle.generation;
    this.expander.start(this.pin?.target ?? this.panes?.overview ?? answer, answer, {
      mayAct: () =>
        this.transformed && this.lifecycle.state === "active" && generation === this.lifecycle.generation,
      onExpanded: () => this.requestVerification?.(),
    });
  }

  /**
   * Adds optional modules that arrived after the layout was applied. A module that does not
   * qualify stays native; one that does joins the same transaction and is verified with it.
   */
  amend(doc: Document): void {
    if (!this.transformed || this.lifecycle.state !== "active") return;
    if (this.mode === "custom-answers") {
      this.movePeopleAlsoAsk(doc);
      this.placeSideSections(doc);
    }
    this.moveRelatedSearches(doc);
    this.attachTimeFilter(doc);
    const railHost = this.panes?.overview ?? this.currentTarget;
    if (railHost) for (const root of this.overviewRoots(railHost)) this.formatFollowUpBars(root);
    this.pin?.sync();
    this.startExpansion();
    this.requestVerification?.();
  }

  private styleResultsPane(
    centerCol: HTMLElement,
    opts: {
      keepNativeResults: boolean;
      isGrid: boolean;
      isFlex: boolean;
      resultsColumn: string;
      paneRow: string;
      includePositionClear: boolean;
    },
  ): void {
    if (opts.keepNativeResults && opts.isGrid) {
      this.ledger.setStyle(centerCol, "grid-row", opts.paneRow, "important");
      return;
    }
    if (opts.keepNativeResults) return;
    const resultsMaxWidthPx = this.maximizeContentSpace ? Math.round(652 * MAXIMIZE_RESULTS_WIDTH_SCALE) : 652;
    this.ledger.setAttribute(centerCol, "data-myspace-managed", "true");
    this.ledger.setStyle(centerCol, "display", "block", "important");
    this.ledger.setStyle(centerCol, "visibility", "visible", "important");
    this.ledger.setStyle(centerCol, "opacity", "1", "important");
    this.ledger.setStyle(centerCol, "grid-column", opts.resultsColumn, "important");
    this.ledger.setStyle(centerCol, "grid-row", opts.paneRow, "important");
    this.ledger.setStyle(centerCol, "align-self", "start", "important");
    this.ledger.setStyle(centerCol, "float", "left", "important");
    this.ledger.setStyle(centerCol, "width", opts.isGrid ? "100%" : `${resultsMaxWidthPx}px`, "important");
    this.ledger.setStyle(centerCol, "max-width", `${resultsMaxWidthPx}px`, "important");
    if (opts.isFlex) {
      this.ledger.setStyle(centerCol, "flex", `0 0 ${resultsMaxWidthPx}px`, "important");
    }
    this.ledger.setStyle(centerCol, "padding-right", PANE_WHITESPACE_PADDING, "important");
    this.ledger.setStyle(centerCol, "box-sizing", "border-box", "important");
    if (opts.includePositionClear) {
      this.ledger.setStyle(centerCol, "position", "relative", "important");
      this.ledger.setStyle(centerCol, "clear", "none", "important");
    }
    if (this.maximizeContentSpace) {
      this.clampInternalGrids(centerCol);
    }
  }

  private styleRailPane(
    rail: HTMLElement,
    opts: {
      isGrid: boolean;
      isFlex: boolean;
      railColumn: string;
      paneRow: string;
      nonGridMarginLeft: string;
      importantPlacement: boolean;
      dividerColor: string;
      sepHeight: number;
    },
  ): void {
    const placementPriority = opts.importantPlacement ? "important" : undefined;
    this.ledger.setAttribute(rail, "data-myspace-managed", "true");
    this.ledger.setStyle(rail, "display", "block", "important");
    this.ledger.setStyle(rail, "visibility", "visible", "important");
    this.ledger.setStyle(rail, "opacity", "1", "important");
    this.ledger.setStyle(rail, "grid-column", opts.railColumn, "important");
    this.ledger.setStyle(rail, "grid-row", opts.paneRow, placementPriority);
    this.ledger.setStyle(rail, "align-self", "start", placementPriority);
    this.ledger.setStyle(rail, "float", "left", placementPriority);
    this.ledger.setStyle(rail, "margin-left", opts.isGrid ? "0px" : opts.nonGridMarginLeft, placementPriority);
    if (opts.isFlex) {
      this.ledger.setStyle(rail, "flex", "1 1 auto", "important");
      this.ledger.setStyle(rail, "min-width", "360px", "important");
      this.ledger.setStyle(rail, "width", "auto", "important");
    } else if (opts.isGrid) {
      this.ledger.setStyle(rail, "width", "100%", "important");
    } else {
      this.ledger.setStyle(rail, "width", "calc(100% - 688px)", "important");
      this.ledger.setStyle(rail, "min-width", "360px", "important");
    }
    this.ledger.removeStyle(rail, "max-width");
    this.ledger.setStyle(rail, "max-width", "none", "important");
    this.ledger.setStyle(rail, "border-left", "none", "important");
    this.ledger.setStyle(
      rail,
      "background-image",
      `linear-gradient(to bottom, transparent, ${opts.dividerColor} 8%, ${opts.dividerColor} 92%, transparent)`,
      "important",
    );
    this.ledger.setStyle(rail, "background-repeat", "no-repeat", "important");
    this.ledger.setStyle(rail, "background-position", "0px 16px", "important");
    this.ledger.setStyle(rail, "background-size", `1px ${opts.sepHeight}px`, "important");
    this.ledger.setStyle(rail, "padding-left", PANE_WHITESPACE_PADDING, "important");
    this.ledger.setStyle(rail, "padding-right", RIGHT_EDGE_WHITESPACE_PADDING, "important");
    this.ledger.setStyle(rail, "box-sizing", "border-box", "important");
    this.ledger.setStyle(rail, "position", "relative", placementPriority);
    this.ledger.setStyle(rail, "clear", "none", placementPriority);
  }

  private applyOverview(doc: Document, target: HTMLElement): boolean {
    // 1. Find main container (#rcnt) and center column (#center_col)
    const centerCol = this.roleElement(doc, "centerColumn") ?? target.closest("#center_col");
    const rcnt =
      this.roleElement(doc, "resultsGrid") ??
      centerCol?.parentElement ??
      target.closest("#rcnt") ??
      doc.body;
    // Read before any write, while the page's current layout is still valid (see placeOverviewOnLeft).
    const nativeResultsBox = this.maximizeContentSpace ? undefined : centerCol?.getBoundingClientRect();
    const keepNativeResults = Boolean(nativeResultsBox?.width);
    const leftFrameWidth = this.aiOverviewSide === "left" && !keepNativeResults ? this.predictedFrameWidth(rcnt) : null;

    const win = doc.defaultView ?? (typeof window !== "undefined" ? window : null);
    const computedDisplay =
      win && typeof win.getComputedStyle === "function"
        ? win.getComputedStyle(rcnt)?.display
        : "";
    const isGrid = computedDisplay === "grid";
    const isFlex = computedDisplay === "flex" || computedDisplay === "inline-flex";
    // Read from the page's own tracks before any write below changes them.
    const plan = isGrid ? this.resolveColumnPlan(rcnt, centerCol) : LEGACY_COLUMN_PLAN;
    if (!plan) {
      this.abortReason = "INSUFFICIENT_LAYOUT_SPACE";
      return false;
    }
    this.columnPlan = plan;

    // Allow main results container to leverage available viewport width
    if (!keepNativeResults && rcnt !== doc.body) {
      this.ledger.setAttribute(rcnt, "data-myspace-managed", "true");
      this.ledger.setStyle(rcnt, "width", "100%", "important");
      this.ledger.setStyle(rcnt, "max-width", "100%", "important");
      this.ledger.setStyle(rcnt, "box-sizing", "border-box", "important");
    }

    // 1. Determine if target (or an ancestor holding SafeSearch + AI Overview) is a direct child of rcnt
    let aiUnit: HTMLElement = target;
    let curr: HTMLElement | null = target;
    while (curr && curr.parentElement && this.layoutParent(curr) !== rcnt && curr.parentElement !== doc.body) {
      curr = curr.parentElement;
    }
    let mixedUnit: HTMLElement | null = null;
    if (curr && (this.layoutParent(curr) === rcnt || curr.parentElement === doc.body)) {
      if (curr !== centerCol && curr.id !== "rhs" && !curr.contains(centerCol)) {
        if (this.containsOtherResults(curr, target)) mixedUnit = curr;
        else {
          aiUnit = curr;
        }
      }
    }

    const isDirectRcntChild =
      this.layoutParent(aiUnit) === rcnt &&
      aiUnit !== centerCol &&
      aiUnit.id !== "rhs";

    // Hide conflicting right-side divs (Knowledge Panels, ads) in #rhs.
    const existingRhs = this.roleElement(doc, "rightRail");
    if (existingRhs) {
      const children = Array.from(existingRhs.children) as HTMLElement[];
      for (const child of children) {
        const imageModule = Array.from(child.querySelectorAll('h2, [role="heading"]')).some((heading) => /^images$/i.test((heading.textContent || "").trim()));
        if (centerCol && imageModule && !child.contains(target) && !aiUnit.contains(child)) {
          this.ledger.relocate(child, centerCol);
          continue;
        }
        if (!child.classList.contains("myspace-ai-rail") &&
          child !== target && !child.contains(target) && !aiUnit.contains(child)) {
          this.ledger.hide(child);
        }
      }
    }

    const bodyBg =
      win && typeof win.getComputedStyle === "function"
        ? win.getComputedStyle(doc.body).backgroundColor
        : "";
    const isDark =
      doc.documentElement.getAttribute("data-darkmode") === "true" ||
      doc.body.getAttribute("data-darkmode") === "true" ||
      bodyBg.includes("32, 33, 36") ||
      bodyBg.includes("20, 21, 24") ||
      (bodyBg === "" && Boolean(win?.matchMedia?.("(prefers-color-scheme: dark)")?.matches));
    const dividerColor = isDark ? "#3c4043" : "#dadce0";

    const targetHeight = (isDirectRcntChild ? aiUnit : target)?.offsetHeight ?? 360;
    const sepHeight = Math.min(Math.max(targetHeight - 40, 240), 480);

    // Relocate search suggestions ("These are results for...", "Search instead for...")
    // that might be wrapped inside aiUnit, target, or as direct children of rcnt, so they
    // strictly remain on the left side in #center_col.
    const rcntDirectSuggestions = Array.from(rcnt.children).filter(
      (child): child is HTMLElement =>
        child !== centerCol &&
        child !== (isDirectRcntChild ? aiUnit : target) &&
        child.id !== "rhs" &&
        this.isSearchSuggestion(child as HTMLElement),
    );
    const suggestionsToRelocate = [
      ...rcntDirectSuggestions,
      ...this.findSearchSuggestionElements(isDirectRcntChild ? aiUnit : target),
    ];

    if (centerCol && suggestionsToRelocate.length > 0) {
      const insertionPoint: Node | null = centerCol.firstChild;
      for (const suggestion of suggestionsToRelocate) {
        this.ledger.setAttribute(suggestion, "data-myspace-managed", "true");
        this.ledger.setStyle(suggestion, "width", "100%", "important");
        this.ledger.setStyle(suggestion, "box-sizing", "border-box", "important");
        this.ledger.setStyle(suggestion, "display", "block", "important");
        this.ledger.setStyle(suggestion, "margin-bottom", "16px", "important");
        for (const sub of suggestion.querySelectorAll<HTMLElement>(".X8u6Oc")) {
          this.ledger.setAttribute(sub, "data-myspace-managed", "true");
          this.ledger.setStyle(sub, "display", "block", "important");
          this.ledger.setStyle(sub, "margin-top", "4px", "important");
        }
        this.clampInternalGrids(suggestion);
        this.ledger.relocate(suggestion, centerCol, insertionPoint);
      }
    }

    if (isDirectRcntChild) {
      // Case A: Modern Google Search (aiUnit is a direct child of #rcnt, e.g. .bzXtMb holding SafeSearch + AI Overview)
      const paneRow = String(this.paneRow(rcnt, centerCol, aiUnit));
      if (centerCol) {
        this.styleResultsPane(centerCol, {
          keepNativeResults,
          isGrid,
          isFlex,
          resultsColumn: plan.results,
          paneRow,
          includePositionClear: true,
        });
      }
      this.styleRailPane(aiUnit, {
        isGrid,
        isFlex,
        railColumn: plan.rail,
        paneRow,
        nonGridMarginLeft: "20px",
        importantPlacement: true,
        dividerColor,
        sepHeight,
      });
      this.movedUnit = aiUnit;
      // Whatever else rides in the unit moves with it, so a module sized for the results column (the
      // 708px wrapper Google keeps its ads in, even when empty) must shrink to the rail, not overflow it.
      for (const sibling of Array.from(aiUnit.children) as HTMLElement[]) {
        if (sibling.contains(target) || sibling.matches("script, style, link")) continue;
        this.ledger.setAttribute(sibling, "data-myspace-managed", "true");
        this.ledger.setStyle(sibling, "max-width", "100%", "important");
      }
    } else {
      // Case B: Fixture / Inside #center_col Layout
      // AI Overview is inside centerCol. We relocate AI Overview to #rhs on the right and keep organic search results on the left.
      let rhs = this.roleElement(doc, "rightRail");
      if (!rhs) {
        rhs = doc.createElement("div");
        rhs.id = "rhs";
        rhs.className = "myspace-ai-rail";
        this.ledger.recordCreatedElement(rhs);
        if (centerCol && centerCol.nextSibling) {
          centerCol.parentElement?.insertBefore(rhs, centerCol.nextSibling);
        } else if (rcnt) {
          rcnt.appendChild(rhs);
        }
      }

      const paneRow = String(this.paneRow(rcnt, centerCol, rhs));
      if (centerCol) {
        this.styleResultsPane(centerCol, {
          keepNativeResults,
          isGrid,
          isFlex,
          resultsColumn: plan.results,
          paneRow,
          includePositionClear: false,
        });
      }
      this.styleRailPane(rhs, {
        isGrid,
        isFlex,
        railColumn: plan.rail,
        paneRow,
        nonGridMarginLeft: "36px",
        importantPlacement: false,
        dividerColor,
        sepHeight,
      });
    }

    // Restrict internal sub-grid widths so that Google's 20-column grid does not overflow horizontally.
    const railHost = isDirectRcntChild ? aiUnit : (this.roleElement(doc, "rightRail") ?? target);
    if (mixedUnit && centerCol && !mixedUnit.contains(centerCol)) {
      // Keep independent native modules with results, not inside the AI pane. A unit that holds
      // the AI root keeps its native place (moving it would move the root); the grid aligns it.
      this.ledger.setStyle(mixedUnit, "width", "100%", "important");
      this.ledger.setStyle(mixedUnit, "max-width", "100%", "important");
      this.clampInternalGrids(mixedUnit);
      if (mixedUnit.contains(target)) {
        // The unit holds the AI root, so it keeps its native place. Its independent modules
        // join the results instead, in page order.
        const before = Boolean(mixedUnit.compareDocumentPosition(centerCol) & 4);
        const anchor = before ? centerCol.firstChild : null;
        for (const child of Array.from(mixedUnit.children) as HTMLElement[]) {
          if (child.contains(target) || child.matches("script, style, link")) continue;
          this.ledger.relocate(child, centerCol, anchor);
        }
      } else {
        const before = Boolean(mixedUnit.compareDocumentPosition(centerCol) & 4);
        this.ledger.relocate(mixedUnit, centerCol, before ? centerCol.firstChild : null);
      }
    }
    // Result typography reflows every result. Installed with the other pane writes, it is part of
    // the one layout the pin and the checks below measure, rather than invalidating it after them.
    this.installResultStyles(doc);
    if (keepNativeResults && isGrid && nativeResultsBox) {
      // Google's results can start on a later track and extend into the rail track, or end well
      // before the rail track starts (e.g. a 652px column inside a wider track). Shift only the
      // rail horizontally, leaving the native results box untouched.
      const railBox = railHost.getBoundingClientRect();
      const overlap = Math.ceil(nativeResultsBox.right - railBox.left);
      if (overlap > 0) {
        this.ledger.setStyle(railHost, "margin-left", `${overlap}px`, "important");
        this.ledger.setStyle(railHost, "width", `calc(100% - ${overlap}px)`, "important");
      } else if (railBox.width > 0 && railBox.left - nativeResultsBox.right > RIGHT_RAIL_MAX_GAP_PX) {
        const pull = Math.floor(railBox.left - nativeResultsBox.right - RIGHT_RAIL_MAX_GAP_PX);
        if (pull > 0) {
          this.ledger.setStyle(railHost, "margin-left", `${-pull}px`, "important");
          this.ledger.setStyle(railHost, "width", `calc(100% + ${pull}px)`, "important");
        }
      }
    }
    this.leftOverviewPane = null;
    this.paneFrame = centerCol
      ? { rcnt, isGrid, isFlex, unsided: captureSideStyles([centerCol, railHost]) }
      : null;
    if (this.paneFrame && centerCol) this.placePaneSides(this.paneFrame, centerCol, railHost, leftFrameWidth);
    if (!isDirectRcntChild && railHost !== target) {
      this.pin = AiOverviewPin.create(this.ledger, doc, target, railHost);
    }
    for (const root of this.overviewRoots(railHost)) {
      this.clampInternalGrids(root);
      this.formatFollowUpBars(root);
    }

    this.mode = "ai-overview";

    // Recompute the extra spacing as the available width changes.
    if (this.maximizeContentSpace && centerCol && this.layoutParent(centerCol) === rcnt && this.layoutParent(railHost) === rcnt && win) {
      this.startCentering(win, () => {
        const left = this.leftOverviewPane === railHost;
        this.centerLayout(doc, rcnt, left ? railHost : centerCol, left ? centerCol : railHost);
        this.applyOverviewWidth(doc);
      });
    }

    // Never leave an empty column while reporting a successful AI layout.
    if (!this.isValidAiOverview(target)) {
      this.abortReason = "UNSAFE_MOVEMENT_BOUNDARY";
      return false;
    }
    this.transformed = true;
    this.currentTarget = target;
    this.panes = centerCol ? { results: centerCol as HTMLElement, overview: railHost } : null;
    this.attachOverviewResizeHandles(doc, railHost);
    // The rail is laid out now: land the pin on its slot before the layout is verified.
    this.pin?.sync();
    if (keepNativeResults && this.aiOverviewSide === "right" && nativeResultsBox && centerCol && win) {
      const resultsBox = centerCol.getBoundingClientRect();
      if (Math.abs(resultsBox.left - nativeResultsBox.left) > 1 ||
        Math.abs(resultsBox.width - nativeResultsBox.width) > 1 ||
        !this.hasReadableRightRail(railHost, win)) {
        this.abortReason = "INSUFFICIENT_LAYOUT_SPACE";
        return false;
      }
    }
    this.moveRelatedSearches(doc);
    this.attachTimeFilter(doc);
    this.startResultModulesWatcher(doc, railHost, this.roleElement(doc, "resultsList"));
    // The sources column is hidden by now when it is going to be: measure what the answer is left.
    if (!this.hasReadableAnswer(target)) {
      this.abortReason = "INSUFFICIENT_LAYOUT_SPACE";
      return false;
    }
    return true;
  }

  /**
   * Whether the overview's answer text still has room to read. The 2026-12 overview lays out its own
   * answer and sources columns for 1212px; in a 654px rail the sources column leaves the answer a
   * sliver unless it is hidden, and the pane checks only see the pane around it. Blocks that have
   * no measured width (no layout yet) say nothing, and a page without answer blocks is not judged.
   */
  /** Ads that rendered after the unit moved to the rail: they belong with the results, so the plan is stale. */
  private adsJoinedMovedUnit(): boolean {
    const unit = this.movedUnit;
    const target = this.currentTarget;
    if (!unit?.isConnected || !target) return false;
    return Array.from(unit.querySelectorAll<HTMLElement>(GOOGLE_ADS)).some((ads) =>
      !target.contains(ads) && !ads.contains(target) && this.isVisible(ads) && hasRenderedContent(ads));
  }

  private hasReadableAnswer(overview: HTMLElement): boolean {
    let widest = 0;
    for (const block of overview.querySelectorAll<HTMLElement>(".hdzaWe")) {
      if (this.isVisible(block)) widest = Math.max(widest, block.getBoundingClientRect().width);
    }
    return widest === 0 || widest >= RAIL_MIN_TEXT_WIDTH_PX;
  }

  /**
   * Hands the page back to Google when it enters AI Mode in place ("Ask anything" follow-ups, the
   * AI Mode tab, history). Google marks the AI root and its ancestors with Dylz0d / OEFRze /
   * data-lf-root; this observer restores the layout in the microtask after Google's handler,
   * before paint. (body.I4P0zd is also set on regular SRP pages, so it is not an AI Mode signal.)
   *
   * Correctness does not depend on this running first, or at all: the AI root is never moved
   * (TransactionLedger.protect), so Google's ancestor walk always follows the native chain, and the
   * pin's stylesheet stops matching on the same markers. This only cleans up our remaining styles.
   */
  private installAiModeGuard(doc: Document): void {
    this.detachAiModeGuard?.();
    const generation = this.lifecycle.generation;
    const current = () => generation === this.lifecycle.generation && this.transformed;
    const Observer = doc.defaultView?.MutationObserver;
    if (!Observer) return;
    const entered = () =>
      doc.querySelector("#rcnt.Dylz0d, #center_col.Dylz0d, #eKIzJc.OEFRze, #eKIzJc.Dylz0d, [data-lf-root]") !== null;
    const observer = new Observer(() => {
      if (!current() || !entered()) return;
      this.restore();
      this.invalidate?.();
    });
    // Google marks #rcnt, #center_col, and the AI roots on every in-place AI Mode entry.
    // Watching only these nodes keeps Google's constant class animations out of the callback.
    const watched = new Set<Element>([
      ...[this.roleElement(doc, "resultsGrid"), this.roleElement(doc, "centerColumn")].filter(
        (node): node is HTMLElement => node !== null,
      ),
      ...Array.from(doc.querySelectorAll(GOOGLE_AI_ROOTS)),
    ]);
    if (this.currentTarget) watched.add(this.currentTarget);
    for (const node of watched) {
      observer.observe(node, { attributes: true, attributeFilter: ["class", "data-lf-root"] });
    }
    this.detachAiModeGuard = () => {
      observer.disconnect();
      this.detachAiModeGuard = null;
    };
  }

  /** A planned restore: no safety failure, so the document may be evaluated again. */
  restore(): void {
    const hadWrites = this.transformed || this.ledger.isActive();
    const outcome = this.teardown();
    if (this.lifecycle.terminal) return;
    if (outcome.status !== "complete") {
      // Even a planned restore that could not put everything back is a safety failure.
      this.latch(outcome.status === "operation-failure" ? "RESTORE_OPERATION_FAILURE" : "RESTORE_OWNERSHIP_CONFLICT", outcome);
      return;
    }
    this.lifecycle.plannedRestore();
    this.lastDecline = null;
    if (hadWrites && this.doc) writeDocumentMarker(this.doc, "restored");
  }

  /** Stops all scheduled work and runs every inverse operation whose ownership is established. */
  private teardown(): RestoreOutcome {
    this.resizeHandles?.destroy();
    this.resizeHandles = null;
    this.previewWidthPx = null;
    this.previewOffsetPx = null;
    this.lastAppliedViewportWidth = 0;
    this.stopModelPreparation();
    this.localAiController?.unmount();
    this.localAiController = null;
    this.detachNativeClickTracker?.();
    this.detachNativeClickTracker = null;
    this.pin?.stop();
    this.pin = null;
    this.expander.stop();
    this.stopMonitoring?.();
    this.detachAiModeGuard?.();
    this.detachInteractionWait?.();
    this.detachResultModulesWatcher?.();
    this.detachResultModulesWatcher = null;
    this.resultModulesObserver?.disconnect();
    this.resultModulesObserver = null;
    this.questionEdgePanel?.close();
    this.stopCentering();
    this.detachTimeFilterListener?.();
    this.detachTimeFilterListener = null;
    this.timeFilterHost = null;
    const outcome = this.restoreContent();
    this.transformed = false;
    this.columnPlan = null;
    this.currentTarget = null;
    this.movedUnit = null;
    this.mode = null;
    this.appliedTab = null;
    this.appliedQuery = null;
    this.panes = null;
    this.leftOverviewPane = null;
    this.paneFrame = null;
    this.sideActive = false;
    this.sectionTarget = null;
    this.baseState = null;
    return outcome;
  }

  /** A safety failure after writes: restore, then disable the adapter for this document. */
  private fail(reason: SafetyReason): void {
    this.latch(reason, this.teardown());
  }

  private latch(reason: SafetyReason, outcome: RestoreOutcome): void {
    if (this.lifecycle.terminal) return;
    const state = this.lifecycle.fail(reason, outcome.status === "complete");
    if (this.doc) writeDocumentMarker(this.doc, state);
    // One summarized, content-free diagnostic per document.
    console.warn(
      `[AltView] Google layout ${state} for this page: ${reason} ` +
      `(adapter v${this.version}, generation ${this.lifecycle.generation}, restore ${outcome.status}).`,
    );
    this.invalidate?.();
  }

  private decline(key: string, reason: SafetyReason, result: AdapterProbeResult): AdapterProbeResult {
    this.lifecycle.decline(reason, key);
    this.lastDecline = result;
    return result;
  }

  private waitOrDecline(key: string, reason: SafetyReason, result: AdapterProbeResult): AdapterProbeResult {
    return this.lifecycle.wait(reason) ? result : this.decline(key, "WAIT_EXPIRED", result);
  }

  /** Tracks the document: inherits a terminal state left behind, and notices navigation. */
  private enterDocument(doc: Document): void {
    const href = doc.location?.href ?? "";
    let tab: GoogleSearchTab | null = "all";
    if (href) {
      try {
        tab = resolveGoogleSearchTabFromUrl(new URL(href));
      } catch {
        tab = "all";
      }
    }
    if (this.doc !== doc) {
      if (this.doc) {
        this.heal?.newPage();
        this.stopModelPreparation();
      }
      this.doc = doc;
      this.lastHref = href;
      this.lastTab = tab;
      this.localAiDismissedHref = null;
      this.localAiCache.clear();
      this.roleElements = {};
      this.expander.reset();
      if (!this.transformed && !this.ledger.isActive()) {
        const inherited = inheritedTerminalState(doc);
        if (inherited) this.lifecycle.fail("ORPHANED_STATE", inherited === "disabled");
      }
    } else if (href !== this.lastHref || tab !== this.lastTab) {
      this.lastHref = href;
      this.lastTab = tab;
      this.localAiDismissedHref = null;
      this.stopModelPreparation();
      this.lastDecline = null;
      this.expander.reset();
      delete doc.documentElement.dataset.myspaceAiOverviewExpanded;
      this.lifecycle.navigated();
      this.roleElements = {};
      this.heal?.newPage();
    }
  }

  /** Inputs that justify evaluating a declined page again. */
  private evaluationKey(doc: Document): string {
    const roots = ["rcnt", "center_col", "search", "rso"].map((id) => {
      const root = doc.getElementById(id);
      if (!root) return 0;
      let identity = rootIdentities.get(root);
      if (!identity) {
        identity = nextRootIdentity++;
        rootIdentities.set(root, identity);
      }
      return identity;
    });
    return [doc.location?.href ?? "", doc.defaultView?.innerWidth ?? 0, doc.documentElement.dir, ...roots].join("|");
  }

  private unsupportedSurface(doc: Document): AdapterProbeResult | null {
    const win = doc.defaultView;
    if (doc.documentElement.dir === "rtl" || win?.getComputedStyle(doc.documentElement).direction === "rtl" ||
      (win && win.innerWidth > 0 && win.innerWidth < 1000)) {
      return { status: "ineligible", reason: "destination-unsafe" };
    }
    if (detectGoogleSearchTab(doc) === null) {
      return { status: "ineligible", reason: "route-mismatch" };
    }
    return null;
  }

  /** Evaluates News, Forums, and Shopping tabs solely for on-device AI summary in the side rail. */
  private probeTabLocalAi(doc: Document, key: string, tab: Exclude<GoogleSearchTab, "all">): AdapterProbeResult {
    if (!this.localAiOverviewEnabled || this.localAiDismissedHref === (doc.location?.href ?? "")) {
      return this.decline(key, "NO_SUPPORTED_COMPONENT", { status: "ineligible", reason: "target-missing" });
    }
    if (typeof chrome === "undefined" || typeof chrome.runtime?.connect !== "function" || !extractSearchQuery(doc)) {
      return this.decline(key, "NO_SUPPORTED_COMPONENT", { status: "ineligible", reason: "target-missing" });
    }

    const centerColumn =
      roleElement(doc, "centerColumn") ??
      doc.getElementById("search") ??
      doc.querySelector<HTMLElement>('[role="main"]');
    if (!centerColumn) {
      return this.waitOrDecline(key, "NO_SUPPORTED_COMPONENT", { status: "ineligible", reason: "target-missing" });
    }

    const rawGrid = roleElement(doc, "resultsGrid");
    const gridDisplay = rawGrid ? doc.defaultView?.getComputedStyle(rawGrid).display ?? "block" : "";
    const validGrid =
      rawGrid &&
      rawGrid.contains(centerColumn) &&
      ["grid", "flex", "block"].includes(gridDisplay)
        ? rawGrid
        : null;
    const resultsList = roleElement(doc, "resultsList");
    const rightRail = roleElement(doc, "rightRail");

    this.roleElements = {
      ...(validGrid ? { resultsGrid: validGrid } : {}),
      centerColumn,
      ...(resultsList && centerColumn.contains(resultsList) ? { resultsList } : {}),
      ...(rightRail && (!validGrid || validGrid.contains(rightRail)) ? { rightRail } : {}),
    };
    this.roleElementsHref = doc.location?.href ?? "";
    this.roleElementsLearned = false;

    if (!this.canUseLocalAiOverview(doc)) {
      return this.decline(key, "INSUFFICIENT_LAYOUT_SPACE", { status: "ineligible", reason: "destination-unsafe" });
    }

    if (extractSerpEvidence(doc, 1, tab).serpResults.length === 0) {
      return this.waitOrDecline(key, "NO_SUPPORTED_COMPONENT", { status: "ineligible", reason: "target-missing" });
    }

    const localAnchor =
      this.nativeSidePanel(doc) ??
      centerColumn ??
      resultsList ??
      doc.getElementById("search");
    if (!localAnchor) {
      return this.waitOrDecline(key, "NO_SUPPORTED_COMPONENT", { status: "ineligible", reason: "target-missing" });
    }

    return { status: "eligible", reason: "transformed", target: localAnchor, targets: [localAnchor] };
  }

  /** Whether the applied plan is still the one a fresh evaluation would choose. */
  private planStillHolds(doc: Document): boolean {
    const target = this.currentTarget;
    if (!target || !doc.contains(target)) return false;
    const currentTab = detectGoogleSearchTab(doc);
    if (this.appliedTab !== null && currentTab !== this.appliedTab) return false;
    if (this.appliedQuery !== null && extractSearchQuery(doc) !== this.appliedQuery) return false;
    if (this.appliedTab && this.appliedTab !== "all") {
      return this.canUseLocalAiOverview(doc) && (Boolean(this.nativeSidePanel(doc)) || this.canUseSideColumn(doc));
    }
    if (this.mode === "ai-overview") {
      if (!this.hasAiTwoColumnSpace(doc) || !this.hasReadableAnswer(target) || this.adsJoinedMovedUnit()) return false;
      if (this.isValidAiOverview(target)) return true;
      const overviewPane = this.panes?.overview ?? target;
      // The pinned AI root (and its Ask anything field) lives outside the rail.
      if (interactionBlocksMove(doc, this.overviewRoots(overviewPane))) return true;
      const assessment = assessIdentity(target);
      return assessment.signals.length > 0 && assessment.visible && assessment.content === "placeholder";
    }
    // An AI Overview that streams in after custom answers were placed takes over the layout.
    if (this.findAiOverviewContainers(doc).length > 0) return false;
    if (this.sectionsPlacement !== "side" && !this.localAiController) return true;
    // The side column needs room; dropdowns give way to it once the window is wide enough.
    const room = this.canUseSideColumn(doc);
    // A side plan attaches its column lazily when a section arrives, so it holds while there is room.
    if (this.sideActive || this.sectionTarget === "side") return room;
    // Dropdowns were the fallback for a missing column, and they hide what they hold from the
    // classifier, so room is reason to plan again unless only related searches (which keep their
    // dropdown) are there and nothing waits for the column.
    return !room || (!this.questionModules.size && !this.videoModules.size && findSideSections(doc).length === 0);
  }

  private awaitInteractionEnd(doc: Document): void {
    if (this.detachInteractionWait) return;
    const wake = () => {
      this.detachInteractionWait?.();
      this.invalidate?.();
    };
    doc.addEventListener("focusout", wake, true);
    doc.addEventListener("compositionend", wake, true);
    doc.addEventListener("selectionchange", wake);
    this.detachInteractionWait = () => {
      doc.removeEventListener("focusout", wake, true);
      doc.removeEventListener("compositionend", wake, true);
      doc.removeEventListener("selectionchange", wake);
      this.detachInteractionWait = null;
    };
  }

  private captureBaseState(doc: Document, target: HTMLElement): BaseState {
    const root = doc.documentElement;
    const clips = new Map<Element, ClipObservation>();
    if (root.clientWidth > 0) {
      const centerCol = this.roleElement(doc, "centerColumn");
      const measured: Element[] = centerCol ? [centerCol] : [];
      for (let node: Element | null = target; node && node !== doc.body; node = node.parentElement) measured.push(node);
      for (const node of measured) clips.set(node, { scrollWidth: node.scrollWidth, clientWidth: node.clientWidth });
    }
    const results = this.roleElement(doc, "resultsList");
    const fields = new Map<HTMLInputElement | HTMLTextAreaElement, string>();
    for (const field of Array.from(doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'textarea, input:not([type="hidden"])',
    )).slice(0, 64)) {
      fields.set(field, field.value);
    }
    return {
      horizontalOverflow: root.scrollWidth - root.clientWidth,
      clips,
      results,
      resultChildren: results ? Array.from(results.children) : [],
      active: doc.activeElement,
      fields,
    };
  }

  /** Content and structure the transaction promised to preserve. */
  private structureViolation(doc: Document, base: BaseState): SafetyReason | null {
    const results = base.results;
    if (results?.isConnected) {
      const stayed = base.resultChildren.filter((child) => child.parentElement === results);
      const order = Array.from(results.children).filter((child) => stayed.includes(child));
      if (stayed.some((child, index) => order[index] !== child)) return "POST_APPLY_STRUCTURE";
      // A result that left the list must be a relocation the ledger can undo.
      if (base.resultChildren.some((child) => child.parentElement !== results && !this.ledger.holds(child))) {
        return "POST_APPLY_STRUCTURE";
      }
    }
    for (const [field, value] of base.fields) {
      if (!field.isConnected || field.value !== value) return "POST_APPLY_STRUCTURE";
    }
    const active = base.active;
    if (active && active !== doc.body && active.isConnected && doc.activeElement !== active) {
      return "POST_APPLY_STRUCTURE";
    }
    return null;
  }

  /** The first definite geometry violation the transaction introduced, if any. */
  private geometryViolation(doc: Document): SafetyReason | null {
    const root = doc.documentElement;
    const win = doc.defaultView;
    const base = this.baseState;
    // Without a rendered viewport nothing is visible, so nothing can overlap or clip.
    if (!win || !base || root.clientWidth <= 0) return null;

    const paneElements = this.panes
      ? [this.panes.results, this.panes.overview].filter((pane) => pane.isConnected)
      : [];
    const clipped = paneElements.filter((pane) => win.getComputedStyle(pane).overflowX !== "visible");
    const toolbar = googleToolbarBoxes(doc);
    const shared = {
      viewportWidth: root.clientWidth,
      results: this.panes?.results.isConnected ? toBox(this.panes.results.getBoundingClientRect()) : null,
      overview: this.overviewBox(),
      controls: toolbar.control ? [toBox(toolbar.control)] : [],
      navigation: toolbar.navigation.map(toBox),
    };
    const before: GeometryObservation = {
      ...shared,
      horizontalOverflow: base.horizontalOverflow,
      clips: clipped.map((pane) => base.clips.get(pane) ?? { scrollWidth: 0, clientWidth: 0 }),
    };
    const after: GeometryObservation = {
      ...shared,
      horizontalOverflow: root.scrollWidth - root.clientWidth,
      clips: clipped.map((pane) => ({ scrollWidth: pane.scrollWidth, clientWidth: pane.clientWidth })),
    };
    return checkGeometry(before, after);
  }

  /**
   * Where the overview is drawn: the rail, together with the pinned AI root when it stays in its
   * native parent. A pin that failed to land over its slot then overlaps the results and fails
   * the same geometry checks as a misplaced rail.
   */
  private overviewBox(): ReturnType<typeof toBox> | null {
    const pane = this.panes?.overview;
    if (!pane?.isConnected) return null;
    const box = toBox(pane.getBoundingClientRect());
    const pinned = this.pin?.target;
    if (!pinned?.isConnected || pane.contains(pinned)) return box;
    const rect = pinned.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return box;
    return {
      left: Math.min(box.left, rect.left),
      top: Math.min(box.top, rect.top),
      right: Math.max(box.right, rect.right),
      bottom: Math.max(box.bottom, rect.bottom),
    };
  }

  /**
   * Keeps the target state verified while the layout is active. Work is coalesced into one
   * pass per animation frame with a minimum interval, and every callback checks its generation.
   */
  private startMonitoring(doc: Document): void {
    this.stopMonitoring?.();
    const win = doc.defaultView;
    const generation = this.lifecycle.generation;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let frame: number | null = null;
    let pending = false;
    let lastPass = 0;
    const current = () => generation === this.lifecycle.generation && this.transformed;

    const pass = () => {
      frame = null;
      pending = false;
      // Geometry decisions are suspended while the document is hidden.
      if (!current() || doc.hidden) return;
      lastPass = Date.now();
      // Leaving the supported surface, or losing the target, is a planned restore: ask for a cycle.
      if (this.unsupportedSurface(doc) || !this.currentTarget?.isConnected ||
        (this.mode === "ai-overview" && (!this.hasAiTwoColumnSpace(doc) || !this.hasReadableAnswer(this.currentTarget) || this.adsJoinedMovedUnit())) ||
        // A resize can make room for the side column, or take it away.
        (this.mode === "custom-answers" && !this.planStillHolds(doc))) {
        this.invalidate?.();
        return;
      }
      if (win && win.innerWidth > 0 && win.innerWidth !== this.lastAppliedViewportWidth) {
        const prevWidth = this.lastAppliedViewportWidth;
        this.lastAppliedViewportWidth = win.innerWidth;
        if (this.recenterLayout) {
          this.recenterLayout();
        } else {
          if (this.aiOverviewWidthPct === null && prevWidth > 0 &&
            Math.abs(win.innerWidth - prevWidth) >= 20 && this.mode === "ai-overview") {
            this.invalidate?.();
            return;
          }
          this.applyOverviewWidth(doc);
        }
      }
      this.pin?.sync();
      const violation = this.geometryViolation(doc);
      if (violation) this.fail(violation);
    };
    const request = () => {
      if (pending || !current()) return;
      pending = true;
      const later = (callback: () => void, delay: number) => {
        const timer = setTimeout(() => {
          timers.delete(timer);
          callback();
        }, delay);
        timers.add(timer);
      };
      later(() => {
        if (typeof win?.requestAnimationFrame === "function") frame = win.requestAnimationFrame(pass);
        else pass();
      }, Math.max(0, VERIFY_MIN_INTERVAL_MS - (Date.now() - lastPass)));
    };

    for (const delay of VERIFY_SETTLE_DELAYS_MS) {
      const timer = setTimeout(() => {
        timers.delete(timer);
        request();
      }, delay);
      timers.add(timer);
    }
    win?.addEventListener("resize", request, { passive: true });
    doc.addEventListener("visibilitychange", request);
    const observer = typeof win?.ResizeObserver === "function" ? new win.ResizeObserver(request) : null;
    if (this.panes) {
      observer?.observe(this.panes.results);
      observer?.observe(this.panes.overview);
    }
    this.requestVerification = request;
    this.stopMonitoring = () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      if (frame !== null) win?.cancelAnimationFrame?.(frame);
      win?.removeEventListener("resize", request);
      doc.removeEventListener("visibilitychange", request);
      observer?.disconnect();
      this.requestVerification = null;
      this.stopMonitoring = null;
    };
  }

  isTransformed(): boolean {
    return this.transformed;
  }

  private canUseLocalAiOverview(doc: Document): boolean {
    if (!this.localAiOverviewEnabled) return false;
    if (this.localAiDismissedHref === (doc.location?.href ?? "")) return false;
    if (typeof chrome === "undefined" || typeof chrome.runtime?.connect !== "function") return false;
    if (!extractSearchQuery(doc)) return false;
    const nativePanel = this.nativeSidePanel(doc);
    if (nativePanel) {
      return this.knowledgePanelMode === "above";
    }
    return this.canUseSideColumn(doc);
  }

  private startNativeSearchLogging(doc: Document): void {
    this.detachNativeClickTracker?.();
    this.detachNativeClickTracker = null;
    try {
      if (chrome?.extension?.inIncognitoContext) return;
    } catch {
      return;
    }
    const query = extractSearchQuery(doc);
    if (!query) return;
    void recordSearchQuery(query);
    this.detachNativeClickTracker = attachResultClickTracker(doc, query, (click) => {
      void recordResultClick(query, click);
    });
  }

  private stopModelPreparation(): void {
    this.modelPreparer.stop();
    this.preparingIndicator?.destroy();
    this.preparingIndicator = null;
  }

  private startModelPreparation(doc: Document, mountHref: string): void {
    this.stopModelPreparation();
    this.modelPreparer.start(
      doc,
      () => {
        this.stopModelPreparation();
        if (this.doc === doc && (doc.location?.href ?? "") === mountHref && this.localAiOverviewEnabled) {
          this.localAiDismissedHref = null;
          this.invalidate?.();
        }
      },
      {
        onProgress: (info) => {
          if (this.doc !== doc || (doc.location?.href ?? "") !== mountHref || !this.localAiOverviewEnabled) {
            return;
          }
          if (!this.preparingIndicator) {
            this.preparingIndicator = new LocalAiStatusIndicator(doc, info);
          } else {
            this.preparingIndicator.update(info);
          }
          this.preparingIndicator.setOnClick(
            info.phase === "downloadable" ? () => this.modelPreparer.triggerFromUserGesture() : null,
          );
        },
      },
    );
  }

  private readInMemoryLocalAiCache(doc: Document, tab: GoogleSearchTab, mountHref: string): CachedLocalAiOverview | null {
    const query = extractSearchQuery(doc);
    const cacheKey = query ? buildQueryCacheKey(query, true, tab) : mountHref;
    const hit = this.localAiCache.get(cacheKey);
    if (!hit) return null;
    if (hit.href === mountHref) return hit.entry;
    let incognito = false;
    try {
      incognito = Boolean(chrome?.extension?.inIncognitoContext);
    } catch {
      incognito = false;
    }
    if (incognito || this.localAiCacheTtlMinutes <= 0) return null;
    if (Date.now() - hit.cachedAt > this.localAiCacheTtlMinutes * 60_000) {
      this.localAiCache.delete(cacheKey);
      return null;
    }
    return hit.entry;
  }

  private mountLocalAi(doc: Document, container: HTMLElement, tab: GoogleSearchTab = "all"): void {
    this.stopModelPreparation();
    this.localAiController?.unmount();
    const controller = new GoogleLocalAiController();
    this.localAiController = controller;
    const mountHref = doc.location?.href ?? "";
    const query = extractSearchQuery(doc);
    const cacheKey = query ? buildQueryCacheKey(query, true, tab) : mountHref;
    controller.mount(doc, container, {
      prepend: true,
      tab,
      recordCreated: (el) => this.ledger.recordCreatedElement(el),
      onViewMounted: (card) => {
        if (this.doc !== doc) return;
        this.attachOverviewResizeHandles(doc, card, true);
        this.applyOverviewWidth(doc);
      },
      settleMs: this.localAiSettleMs,
      cacheTtlMinutes: this.localAiCacheTtlMinutes,
      cached: this.readInMemoryLocalAiCache(doc, tab, mountHref),
      onCacheUpdate: (entry) => {
        if (this.doc === doc && (doc.location?.href ?? "") === mountHref) {
          if (entry) {
            this.localAiCache.set(cacheKey, { href: mountHref, entry, cachedAt: Date.now() });
          } else {
            this.localAiCache.delete(cacheKey);
          }
        }
      },
      onUnavailable: (reason) => {
        if (this.localAiController === controller) {
          this.localAiDismissedHref = mountHref;
          if (!this.sideSections.size && !this.relatedModules.size) {
            this.restore();
          }
          if (reason === "not-ready" && this.localAiOverviewEnabled) {
            this.startModelPreparation(doc, mountHref);
          }
        }
      },
    });
  }

  private applyFallback(doc: Document, modules: HTMLElement[]): boolean {
    const tab = detectGoogleSearchTab(doc) ?? "all";
    const specialistTab = tab !== "all";
    if (!specialistTab) {
      this.installResultStyles(doc);
    }
    const wantLocalAi = this.canUseLocalAiOverview(doc);
    const nativePanel = this.nativeSidePanel(doc);

    if (wantLocalAi && nativePanel) {
      if (!specialistTab) {
        this.sectionTarget = this.sectionsPlacement === "results" ? null : "edge";
        this.moveRelatedSearches(doc);
      }
      const centerCol = this.roleElement(doc, "centerColumn");
      const rcnt = this.roleElement(doc, "resultsGrid") ?? centerCol?.parentElement ?? null;
      const win = doc.defaultView;
      if (centerCol) {
        this.panes = { results: centerCol, overview: nativePanel };
      }
      if (
        this.maximizeContentSpace &&
        rcnt &&
        centerCol &&
        win &&
        this.layoutParent(centerCol) === rcnt &&
        this.layoutParent(nativePanel) === rcnt &&
        win.getComputedStyle(rcnt).display === "grid"
      ) {
        this.columnPlan = this.resolveColumnPlan(rcnt, centerCol);
        this.panes = { results: centerCol, overview: nativePanel };
        this.startCentering(win, () => {
          this.centerLayout(doc, rcnt, centerCol, nativePanel);
          this.applyOverviewWidth(doc);
        });
      }
      this.mountLocalAi(doc, nativePanel, tab);
    } else if (((!specialistTab && this.sectionsPlacement === "side") || wantLocalAi) && this.canUseSideColumn(doc)) {
      if (!specialistTab) {
        this.sectionTarget = this.sectionsPlacement === "side" ? "side" : null;
        // Related searches take their Tools row dropdown; the other sections fill the free right side.
        this.moveRelatedSearches(doc);
      }
      const hasSideSections = !specialistTab && this.sectionsPlacement === "side" && findSideSections(doc).length > 0;
      if (wantLocalAi || hasSideSections) {
        const placeLeft = wantLocalAi && this.aiOverviewSide === "left";
        const host = this.attachSideHost(doc, placeLeft, wantLocalAi);
        if (!host) {
          this.abortReason = "INSUFFICIENT_LAYOUT_SPACE";
          return false;
        }
        if (wantLocalAi) {
          this.mountLocalAi(doc, host, tab);
        }
        if (hasSideSections) {
          this.placeSideSections(doc);
        }
      }
      if (!this.sideSections.size && !this.relatedModules.size && !this.localAiController) {
        this.abortReason = "UNSAFE_MOVEMENT_BOUNDARY";
        return false;
      }
    } else if (!specialistTab) {
      this.sectionTarget = this.sectionsPlacement === "results" ? null : "edge";
      this.movePeopleAlsoAsk(doc);
      this.moveRelatedSearches(doc);
    } else {
      this.abortReason = "INSUFFICIENT_LAYOUT_SPACE";
      return false;
    }
    this.mode = "custom-answers";
    this.startResultModulesWatcher(doc, null, this.roleElement(doc, "resultsList"));
    if (!specialistTab) {
      this.attachTimeFilter(doc);
    }
    this.transformed = true;
    this.currentTarget = modules[0]!;
    return true;
  }

  /** Attaches our auxiliary side column for non-related sections when Google has no native side panel. */
  private attachSideHost(doc: Document, placeLeft = false, wideForLocalAi = false): HTMLElement | null {
    if (this.sideHost?.isConnected) return this.sideHost;
    if (this.nativeSidePanel(doc)) return null;
    const maxWidthPx = wideForLocalAi ? RAIL_MAX_TEXT_WIDTH_PX : SIDE_COLUMN_MAX_WIDTH_PX;
    // Resolved before the host exists or anything is written, from the page's untouched tracks.
    const gridRcnt = this.roleElement(doc, "resultsGrid");
    const gridCenter = this.roleElement(doc, "centerColumn");
    this.columnPlan = null;
    if (gridRcnt && gridCenter && this.layoutParent(gridCenter) === gridRcnt &&
      doc.defaultView?.getComputedStyle(gridRcnt).display === "grid") {
      const plan = this.resolveColumnPlan(gridRcnt, gridCenter);
      if (!plan) return null; // No grid lines fit two columns: the caller declines.
      this.columnPlan = plan;
    }
    const host = this.createSideColumn(doc, maxWidthPx);
    if (!host) return null;
    this.sideActive = true;
    this.sideHost = host;
    const results = this.roleElement(doc, "centerColumn") ?? this.roleElement(doc, "resultsList");
    if (results) this.panes = { results, overview: host };
    const centerCol = this.roleElement(doc, "centerColumn");
    const rcnt = this.roleElement(doc, "resultsGrid") ?? centerCol?.parentElement ?? null;
    const win = doc.defaultView;
    if (
      rcnt &&
      centerCol &&
      this.layoutParent(centerCol) === rcnt &&
      this.layoutParent(host) === rcnt &&
      win?.getComputedStyle(rcnt).display === "grid"
    ) {
      const plan = this.columnPlan ?? LEGACY_COLUMN_PLAN;
      if (rcnt !== doc.body) {
        this.ledger.setAttribute(rcnt, "data-myspace-managed", "true");
        this.ledger.setStyle(rcnt, "width", "100%", "important");
        this.ledger.setStyle(rcnt, "max-width", "100%", "important");
        this.ledger.setStyle(rcnt, "box-sizing", "border-box", "important");
      }
      const paneRow = String(this.paneRow(rcnt, centerCol, host));
      this.ledger.setAttribute(centerCol, "data-myspace-managed", "true");
      this.ledger.setStyle(centerCol, "grid-column", placeLeft ? plan.rail : plan.results, "important");
      this.ledger.setStyle(centerCol, "grid-row", paneRow, "important");
      this.ledger.setStyle(centerCol, "align-self", "start", "important");
      this.ledger.setAttribute(host, "data-myspace-managed", "true");
      this.ledger.setStyle(host, "grid-column", placeLeft ? plan.results : plan.rail, "important");
      this.ledger.setStyle(host, "grid-row", paneRow, "important");
      this.ledger.setStyle(host, "align-self", "start", "important");
      this.ledger.setStyle(host, "min-width", "0", "important");
      this.ledger.setStyle(host, "width", "100%", "important");
      const autoMax = !placeLeft && this.maximizeContentSpace ? "none" : `${maxWidthPx}px`;
      this.ledger.setStyle(host, "max-width", autoMax, "important");
      this.ledger.setStyle(host, "margin-left", "0", "important");
      if (placeLeft) {
        this.leftOverviewPane = host;
        this.ledger.setStyle(centerCol, "min-width", "0", "important");
        this.ledger.setStyle(centerCol, "width", "100%", "important");
        this.ledger.setStyle(centerCol, "max-width", "none", "important");
        this.ledger.setStyle(centerCol, "padding-left", PANE_WHITESPACE_PADDING, "important");
        this.ledger.setStyle(centerCol, "box-sizing", "border-box", "important");
        for (const prop of ["background-image", "background-repeat", "background-position", "background-size"]) {
          this.ledger.setStyle(centerCol, prop, host.style.getPropertyValue(prop), "important");
          this.ledger.setStyle(host, prop, "none", "important");
        }
        this.ledger.setStyle(host, "padding-left", "0", "important");
      }
      this.stopCentering();
      if (this.maximizeContentSpace) {
        this.startCentering(win, () => {
          this.centerLayout(doc, rcnt, placeLeft ? host : centerCol, placeLeft ? centerCol : host);
          this.applyOverviewWidth(doc);
        });
      }
    }
    return host;
  }

  /**
   * Our right column beside the results. On Google's page grid it is an in-flow grid item in the
   * columns right of the results, so the page grows with it and nothing overlaps the footer.
   */
  private createSideColumn(doc: Document, maxWidthPx = SIDE_COLUMN_MAX_WIDTH_PX): HTMLElement | null {
    const centerCol = this.roleElement(doc, "centerColumn");
    const rcnt = this.roleElement(doc, "resultsGrid");
    const win = doc.defaultView;
    if (!centerCol?.parentElement || !win) return null;
    // A side column Google detached is being replaced: drop its resize/scroll tracking.
    this.detachAuxiliaryLayout?.();
    this.detachAuxiliaryLayout = null;
    const column = doc.createElement("div");
    column.id = "myspace-google-side";
    column.setAttribute("data-myspace-managed", "true");
    column.setAttribute("role", "complementary");
    column.setAttribute("aria-label", "More from this search");
    column.style.boxSizing = "border-box";
    column.style.padding = `16px ${SIDE_COLUMN_EDGE_PADDING_PX}px 16px ${SIDE_COLUMN_INNER_PADDING_PX}px`;
    const dividerColor = "color-mix(in srgb, currentColor 20%, transparent)";
    column.style.backgroundImage = `linear-gradient(to bottom, transparent, ${dividerColor} 8%, ${dividerColor} 92%, transparent)`;
    column.style.backgroundRepeat = "no-repeat";
    column.style.backgroundPosition = `${SIDE_COLUMN_DIVIDER_INSET_PX}px 16px`;
    column.style.backgroundSize = "1px min(480px, calc(100% - 32px))";
    this.ledger.recordCreatedElement(column);
    if (rcnt && this.layoutParent(centerCol) === rcnt && win.getComputedStyle(rcnt).display === "grid") {
      // An in-flow grid item; attachSideHost places it on the results' grid row and columns.
      centerCol.after(column);
      return column;
    }
    // Other layouts: positioned beside the results column without touching its flow.
    column.style.position = "absolute";
    doc.body.appendChild(column);
    const position = () => {
      const bounds = centerCol.getBoundingClientRect();
      const parent = column.offsetParent as HTMLElement | null;
      const isRoot = !parent || parent === doc.documentElement || (parent === doc.body && win.getComputedStyle(parent).position === "static");
      const origin = parent?.getBoundingClientRect();
      const x = isRoot ? -win.scrollX : (origin?.left ?? 0) + (parent?.clientLeft ?? 0) - (parent?.scrollLeft ?? 0);
      const y = isRoot ? -win.scrollY : (origin?.top ?? 0) + (parent?.clientTop ?? 0) - (parent?.scrollTop ?? 0);
      const left = bounds.width ? bounds.right + 36 : 712;
      const nextWidth = Math.max(0, Math.min(maxWidthPx, win.innerWidth - left - 24));
      column.style.left = `${left - x}px`;
      column.style.top = `${bounds.top - y}px`;
      column.style.width = `${nextWidth}px`;
    };
    position();
    win.addEventListener("resize", position, { passive: true });
    win.addEventListener("scroll", position, { passive: true });
    const observer = typeof win.ResizeObserver === "function" ? new win.ResizeObserver(position) : null;
    observer?.observe(centerCol);
    observer?.observe(doc.body);
    this.detachAuxiliaryLayout = () => {
      observer?.disconnect();
      win.removeEventListener("resize", position);
      win.removeEventListener("scroll", position);
    };
    return column;
  }

  /**
   * Moves recognized fallback sections into the side host in priority order.
   */
  private placeSideSections(doc: Document): void {
    if (this.mode === "custom-answers" && this.nativeSidePanel(doc)) return;
    const canLazyAttach =
      !this.sideHost?.isConnected &&
      this.sectionTarget === "side" &&
      this.mode === "custom-answers" &&
      this.canUseSideColumn(doc);
    if (!this.sideHost?.isConnected && !canLazyAttach) return;
    const sections = findSideSections(doc, {
      skip: (block) =>
        this.sideSections.has(block) ||
        Boolean(this.sideHost && (this.sideHost.contains(block) || block.contains(this.sideHost))),
    });
    const eligible = sections.filter(({ block }) => !interactionBlocksMove(doc, [block]));
    if (!eligible.length) return;
    const host = this.sideHost?.isConnected ? this.sideHost : (canLazyAttach ? this.attachSideHost(doc) : null);
    if (!host?.isConnected) return;
    for (const { block, rule } of eligible) {
      if (host.contains(block) || block.contains(host) || this.ledger.wouldMoveProtected(block)) continue;
      const before = Array.from(host.children).find((child) =>
        (this.sideSections.get(child as HTMLElement) ?? 0) > rule.priority) ?? null;
      this.sideSections.set(block, rule.priority);
      this.ledger.setAttribute(block, "data-myspace-side-section", rule.kind);
      this.ledger.setStyle(block, "width", "100%", "important");
      this.ledger.setStyle(block, "max-width", "100%", "important");
      this.ledger.setStyle(block, "box-sizing", "border-box", "important");
      this.clampInternalGrids(block);
      this.ledger.relocate(block, host, before);
    }
  }

  private clampInternalGrids(root: HTMLElement): void {
    const wideSubs = [
      ...(root.matches(".Kevs9, .SePcAf, .YNk70c, .SLPe5b") ? [root] : []),
      ...Array.from(root.querySelectorAll<HTMLElement>(".Kevs9, .SePcAf, .YNk70c, .SLPe5b")),
    ];
    for (const sub of wideSubs) {
      if (sub.closest('[data-xid="aim-bootstrapper-root"], .WzWwpc, .y4VEUd, .X5IHHb')) {
        continue;
      }
      if (sub.style.maxWidth === "100%" && sub.style.boxSizing === "border-box" &&
        (!sub.classList.contains("YNk70c") || sub.style.display === "block")) {
        continue;
      }
      this.ledger.setAttribute(sub, "data-myspace-managed", "true");
      this.ledger.setStyle(sub, "max-width", "100%", "important");
      this.ledger.setStyle(sub, "box-sizing", "border-box", "important");
      if (sub.classList.contains("YNk70c")) {
        this.ledger.setStyle(sub, "display", "block", "important");
      }
    }
  }

  private formatFollowUpBars(root: HTMLElement): void {
    // Allow follow-up containers ("Ask anything") to expand across the full width of the card.
    // Native sticky positioning (.eYq7id, .lk8i6, position: sticky; bottom: 0px) is preserved
    // so the follow-up bar stays anchored and accessible at the bottom of the card/clamp.
    const followUpBars = root.querySelectorAll<HTMLElement>(".lACQkd, .lACQkd > div");
    for (const bar of Array.from(followUpBars)) {
      if (bar.getAttribute("data-myspace-managed") !== "true") {
        this.ledger.setAttribute(bar, "data-myspace-managed", "true");
        this.ledger.setStyle(bar, "max-width", "100%", "important");
      }
    }
  }

  private inSideSection(node: Element): boolean {
    for (const block of this.sideSections.keys()) if (block.contains(node)) return true;
    return false;
  }

  private cleanHeadingText(node: HTMLElement): string {
    if (!node.querySelector("style, script, template")) {
      return (node.textContent || "").trim();
    }
    const clone = node.cloneNode(true) as HTMLElement;
    for (const ignored of clone.querySelectorAll("style, script, template")) ignored.remove();
    return (clone.textContent || "").trim();
  }

  private containsOtherResults(container: HTMLElement, answer: HTMLElement): boolean {
    const aiRoot = answer.closest<HTMLElement>(
      '#Odp5De, #eKIzJc, #ai-overview-block, .ai-overview-container, [data-attrid="AIOverview"], [data-component="uni-ai-generated-summary"]',
    ) ?? answer;
    return Array.from(container.querySelectorAll<HTMLElement>(
      `.g, .tF2Cxc, [data-snc], .ULSxyf, .MjjYud, ${GOOGLE_ADS}, h1, h2, [role="heading"][aria-level="2"], g-scrolling-carousel`,
    )).some((node) =>
      node !== answer &&
      node !== aiRoot &&
      !node.contains(answer) &&
      !node.contains(aiRoot) &&
      !answer.contains(node) &&
      !aiRoot.contains(node) &&
      !this.inSideSection(node) &&
      !node.closest('[data-myspace-side-section], .lACQkd, .eYq7id, .lk8i6, .follow-up-bar, [data-component="follow-up"], .ai-sources, [aria-label="Sources"], [aria-label="Related sources"]') &&
      this.isVisible(node) &&
      // An empty ads wrapper is not a module: only ads that are shown stay with the results.
      (!node.matches(GOOGLE_ADS) || hasRenderedContent(node)) &&
      !this.isSearchSuggestion(node) &&
      !node.closest("#topstuff, #taw, .spell, .spell_orig") &&
      !AI_OVERVIEW_TITLE.test(this.cleanHeadingText(node)),
    );
  }

  /** The pane that holds the overview, plus the pinned AI root when it stays in its native parent. */
  private overviewRoots(pane: HTMLElement): HTMLElement[] {
    const pinned = this.pin?.target;
    return pinned && pinned.isConnected && !pane.contains(pinned) ? [pane, pinned] : [pane];
  }

  /**
   * The border-box width `applyOverview` gives #rcnt (width and max-width 100%), predicted from the
   * layout before its writes. Measuring #rcnt after them would lay out the whole page once more in
   * the middle of the transaction. Null when #rcnt's containing block is not plainly its parent's
   * content box; the caller then measures.
   */
  private predictedFrameWidth(rcnt: HTMLElement): number | null {
    const doc = rcnt.ownerDocument;
    const win = doc.defaultView;
    if (!win) return null;
    // #rcnt is the body only on unusual pages, and then applyOverview does not resize it.
    if (rcnt === doc.body) return rcnt.getBoundingClientRect().width;
    const parent = rcnt.parentElement;
    if (!parent) return null;
    const own = win.getComputedStyle(rcnt);
    const host = win.getComputedStyle(parent);
    if (own.position === "absolute" || own.position === "fixed" || !/^(block|flow-root)$/.test(host.display)) return null;
    const px = (value: string): number => Number.parseFloat(value) || 0;
    const minWidth = own.minWidth === "auto" ? 0 : own.minWidth.endsWith("px") ? px(own.minWidth) : Number.NaN;
    const borders = px(host.borderLeftWidth) + px(host.borderRightWidth);
    // A parent with its own scrollbar narrows its content box by an amount the rect does not show.
    if (!Number.isFinite(minWidth) || parent.offsetWidth - parent.clientWidth - borders > 1) return null;
    const content = parent.getBoundingClientRect().width - borders - px(host.paddingLeft) - px(host.paddingRight);
    // An unmeasured parent (no layout yet) predicts nothing.
    return content > 0 ? Math.max(content, minWidth) : null;
  }

  /** Puts the overview on the configured side of the results, starting from their unsided styles. */
  private placePaneSides(
    frame: NonNullable<GoogleSearchAdapter["paneFrame"]>, results: HTMLElement, overview: HTMLElement,
    frameWidth: number | null,
  ): void {
    const left = this.aiOverviewSide === "left" &&
      this.placeOverviewOnLeft(frame.rcnt, results, overview, frame.isGrid, frame.isFlex, frameWidth);
    this.leftOverviewPane = left ? overview : null;
    if (frame.isFlex) {
      this.ledger.setStyle(results, "order", left ? "1" : "0", "important");
      this.ledger.setStyle(overview, "order", left ? "0" : "1", "important");
    }
  }

  /**
   * Moves the applied overview to the other side of the results without undoing the layout. Only
   * the panes' side styles change, through the ledger, so a toggle costs one style pass and one
   * layout instead of a restore, a native frame and a full apply. False when the panes cannot be
   * re-placed in place (a block layout reorders nodes); the caller then restores and re-applies.
   */
  private switchSideInPlace(side: "left" | "right"): boolean {
    const doc = this.doc;
    const frame = this.paneFrame;
    const panes = this.panes;
    if (!doc || !frame || !panes || !this.transformed || this.mode !== "ai-overview" ||
      this.lifecycle.state !== "active" || !(frame.isGrid || frame.isFlex) ||
      !frame.rcnt.isConnected || !panes.results.isConnected || !panes.overview.isConnected) {
      return false;
    }
    // Read before the writes below, while the current layout is still valid.
    const frameWidth = side === "left" ? frame.rcnt.getBoundingClientRect().width : null;
    for (const [pane, declared] of frame.unsided) {
      for (const [property, declaration] of declared) {
        if (declaration) this.ledger.setStyle(pane, property, declaration.value, declaration.priority);
        else this.ledger.removeStyle(pane, property);
      }
    }
    this.aiOverviewSide = side;
    this.placePaneSides(frame, panes.results, panes.overview, frameWidth);
    // As in applyOverview: grid clamps and centering run after the panes are placed.
    for (const root of this.overviewRoots(panes.overview)) this.clampInternalGrids(root);
    if (this.recenterLayout) this.recenterLayout();
    else {
      this.pin?.sync();
      this.applyOverviewWidth(doc);
    }
    const violation = this.geometryViolation(doc);
    if (violation) this.fail(violation);
    else this.requestVerification?.();
    return true;
  }

  private maxOverviewWidthPx(doc: Document, overview: HTMLElement): number {
    const win = doc.defaultView;
    let limit = AI_OVERVIEW_RESIZE_MAX_PX;
    if (win && win.innerWidth > 0) {
      const oBox = overview.getBoundingClientRect();
      const rBox = this.panes?.results?.isConnected && this.panes.results !== overview
        ? this.panes.results.getBoundingClientRect()
        : null;
      if (oBox.width > 0) {
        const available = this.leftOverviewPane === overview && rBox && rBox.width > 0
          ? rBox.left - Math.max(0, oBox.left) - 16
          : win.innerWidth - Math.max(0, oBox.left) - 16;
        if (available >= AI_OVERVIEW_RESIZE_MIN_PX) {
          limit = Math.min(limit, available);
        }
      }
    }
    return Math.max(AI_OVERVIEW_RESIZE_MIN_PX, Math.floor(limit));
  }

  private applyCustomOverviewWidth(doc: Document, widthPx: number): void {
    const overview = this.panes?.overview;
    if (!overview?.isConnected) return;
    const clamped = Math.max(
      AI_OVERVIEW_RESIZE_MIN_PX,
      Math.min(this.maxOverviewWidthPx(doc, overview), Math.round(widthPx)),
    );
    this.ledger.setStyle(overview, "min-width", "0", "important");
    this.ledger.setStyle(overview, "width", `${clamped}px`, "important");
    this.ledger.setStyle(overview, "max-width", `${clamped}px`, "important");
    if (this.paneFrame?.isFlex) {
      this.ledger.setStyle(overview, "flex", `0 0 ${clamped}px`, "important");
    }
    if (this.leftOverviewPane !== overview) {
      const edgePadding = overview.id === "myspace-google-side"
        ? `${SIDE_COLUMN_EDGE_PADDING_PX}px`
        : RIGHT_EDGE_WHITESPACE_PADDING;
      this.ledger.setStyle(overview, "padding-right", edgePadding, "important");
    }
    this.pin?.sync();
    this.resizeHandles?.sync();
  }

  private viewportWidthPx(doc: Document): number {
    return doc.documentElement.clientWidth || doc.defaultView?.innerWidth || 0;
  }

  private widthFromPct(doc: Document, pct: number): number {
    return Math.round((this.viewportWidthPx(doc) * pct) / 100);
  }

  /** The width the user wants: the one being dragged, else the saved share of the window. */
  private requestedWidthPx(doc: Document): number | null {
    if (this.previewWidthPx !== null) return this.previewWidthPx;
    return this.aiOverviewWidthPct === null ? null : this.widthFromPct(doc, this.aiOverviewWidthPct);
  }

  /** The on-device overview card, when that is what the overview pane shows. */
  private localAiCard(): HTMLElement | null {
    return this.panes?.overview.querySelector<HTMLElement>(":scope > .altview-local-ai-card") ?? null;
  }

  /**
   * Google's overview is sized by its pane. The on-device card is sized itself: the pane's padding is
   * recomputed on every window resize, so a pane width would not keep the visible box still.
   */
  private applyOverviewWidth(doc: Document): void {
    const card = this.localAiCard();
    const widthPx = this.requestedWidthPx(doc);
    if (card) this.sizeLocalAiCard(doc, card, widthPx);
    else if (widthPx !== null && this.mode === "ai-overview") {
      this.applyCustomOverviewWidth(doc, widthPx);
      return;
    }
    this.pin?.sync();
    this.resizeHandles?.sync();
  }

  /**
   * How wide the card may get: into the pane's padding on both sides, and into any blank page to its right
   * (up to the results column when the overview is on the left). Null without layout geometry.
   */
  private localAiCardRoom(doc: Document, card: HTMLElement): { max: number; left: number; right: number } | null {
    const pane = card.parentElement;
    const win = doc.defaultView;
    if (!pane || !win) return null;
    const box = pane.getBoundingClientRect();
    if (box.width <= 0) return null;
    const style = win.getComputedStyle(pane);
    const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
    const contentLeft = box.left + paddingLeft;
    const results = this.panes?.results;
    const limit = this.leftOverviewPane === pane && results
      ? results.getBoundingClientRect().left
      : (doc.documentElement.clientWidth || win.innerWidth) - LOCAL_AI_CARD_EDGE_MARGIN_PX;
    const left = Math.max(0, paddingLeft - LOCAL_AI_CARD_EDGE_MARGIN_PX);
    const right = Math.max(0, limit - contentLeft);
    return { max: Math.floor(Math.min(AI_OVERVIEW_RESIZE_MAX_PX, left + right)), left, right };
  }

  private sizeLocalAiCard(doc: Document, card: HTMLElement, widthPx: number | null): void {
    const room = this.localAiCardRoom(doc, card);
    const wanted = Math.max(
      AI_OVERVIEW_RESIZE_MIN_PX,
      Math.round(widthPx ?? this.widthFromPct(doc, AI_OVERVIEW_DEFAULT_WIDTH_PCT)),
    );
    const width = room && room.max > 0 ? Math.min(room.max, wanted) : wanted;
    // An offset only means something next to the width it was dragged with.
    const wantedOffset = this.previewOffsetPx ?? (widthPx === null ? 0 : this.cardOffsetPx);
    // Keep the card inside its room: a narrower window pushes it left, but never past the pane.
    const offset = room ? Math.max(-room.left, Math.min(wantedOffset, room.right - width)) : wantedOffset;
    card.style.setProperty("width", `${width}px`);
    card.style.setProperty("max-width", "none");
    card.style.setProperty("margin-left", `${Math.round(offset)}px`);
  }

  /** The card as rendered now, which may differ from the saved size in a narrow window. */
  private localAiCardBox(card: HTMLElement): { offset: number; width: number } {
    return {
      offset: Number.parseFloat(card.style.marginLeft) || 0,
      width: Number.parseFloat(card.style.width) || Math.round(card.getBoundingClientRect().width),
    };
  }

  /** The widest the card can get by moving only `edge`. */
  private maxLocalAiCardWidthPx(doc: Document, card: HTMLElement, edge?: ResizeEdge): number {
    const room = this.localAiCardRoom(doc, card);
    if (!room) return AI_OVERVIEW_RESIZE_MAX_PX;
    if (!edge) return room.max;
    const { offset, width } = this.localAiCardBox(card);
    return Math.min(room.max, Math.floor(edge === "right" ? room.right - offset : offset + width + room.left));
  }

  private attachOverviewResizeHandles(doc: Document, box: HTMLElement, isLocalAiCard = false): void {
    this.resizeHandles?.destroy();
    const win = doc.defaultView;
    if (!isLocalAiCard && win && win.getComputedStyle(box).position === "static") {
      this.ledger.setStyle(box, "position", "relative", "important");
    }
    this.resizeHandles = new GoogleAiResizeHandles(doc, box, {
      minWidthPx: AI_OVERVIEW_RESIZE_MIN_PX,
      insetByPadding: !isLocalAiCard,
      maxWidthPx: (edge) => isLocalAiCard
        ? this.maxLocalAiCardWidthPx(doc, box, edge)
        : this.maxOverviewWidthPx(doc, box),
      getCurrentWidthPx: () => {
        const measured = box.getBoundingClientRect().width;
        if (measured > 0) return Math.round(measured);
        return this.requestedWidthPx(doc) ?? 652;
      },
      onPreview: (widthPx, edge) => {
        if (isLocalAiCard) {
          // Dragging the left edge holds the right one still; dragging the right edge holds the left.
          const { offset, width } = this.localAiCardBox(box);
          this.previewOffsetPx = edge === "left" ? offset + width - widthPx : offset;
        }
        this.previewWidthPx = widthPx;
        this.applyOverviewWidth(doc);
      },
      onCommit: (widthPx) => {
        this.previewWidthPx = null;
        const widthPct = widthPx === null || !this.viewportWidthPx(doc)
          ? null
          : Math.round((widthPx / this.viewportWidthPx(doc)) * 10000) / 100;
        const offsetPx = widthPx === null ? 0 : Math.round(this.previewOffsetPx ?? this.cardOffsetPx);
        this.previewOffsetPx = null;
        this.pendingWidth = { from: this.aiOverviewWidthPct, fromOffsetPx: this.cardOffsetPx, to: widthPct, offsetPx };
        this.cardOffsetPx = offsetPx;
        this.aiOverviewWidthPct = widthPct;
        if (widthPx !== null || isLocalAiCard) {
          this.applyOverviewWidth(doc);
          this.requestVerification?.();
        } else {
          this.restore();
          this.invalidate?.();
        }
        void saveUserPreferences({ googleSearchAiOverviewWidthPct: widthPct, googleSearchAiOverviewOffsetPx: offsetPx });
      },
    });
    if (!isLocalAiCard) this.applyOverviewWidth(doc);
  }

  private placeOverviewOnLeft(
    rcnt: HTMLElement, results: HTMLElement, overview: HTMLElement, isGrid: boolean, isFlex: boolean,
    predictedFrameWidth: number | null,
  ): boolean {
    // Grid/flex can position existing panes without detaching Google's live AI component.
    if (!isGrid && !isFlex && overview.nextElementSibling !== results && !this.ledger.relocate(overview, rcnt, results)) {
      return false; // The overview holds a protected root: keep Google's order rather than style a no-op layout.
    }
    const plan = this.columnPlan ?? LEGACY_COLUMN_PLAN;
    this.ledger.setStyle(overview, "grid-column", plan.results, "important");
    this.ledger.setStyle(results, "grid-column", plan.rail, "important");
    for (const property of ["background-image", "background-repeat", "background-position", "background-size"]) {
      this.ledger.setStyle(results, property, overview.style.getPropertyValue(property), "important");
      this.ledger.removeStyle(overview, property);
    }
    this.ledger.setStyle(overview, "margin-left", "0", "important");
    this.ledger.setStyle(overview, "padding-left", "0", "important");
    this.ledger.setStyle(results, "padding-left", PANE_WHITESPACE_PADDING, "important");
    // Both columns can shrink at desktop widths without changing native text sizes.
    for (const pane of [overview, results]) {
      this.ledger.setStyle(pane, "min-width", "0", "important");
      this.ledger.setStyle(pane, "width", isGrid ? "100%" : "calc(50% - 20px)", "important");
      if (isFlex) this.ledger.setStyle(pane, "flex", "1 1 0", "important");
    }
    this.ledger.setStyle(overview, "max-width", `${AI_OVERVIEW_MAX_TEXT_WIDTH_PX}px`, "important");
    this.ledger.removeStyle(results, "max-width");
    this.ledger.setStyle(results, "max-width", "none", "important");
    const win = rcnt.ownerDocument.defaultView;
    const frameWidth = (predictedFrameWidth ?? rcnt.getBoundingClientRect().width) || (win?.innerWidth ?? 0);
    if (frameWidth > 1000) {
      const approxRailLeft = AI_OVERVIEW_MAX_TEXT_WIDTH_PX + 80;
      const availableRightWhitespace = frameWidth - approxRailLeft - 652;
      if (availableRightWhitespace > 0) {
        const extraWidth = Math.round(availableRightWhitespace * 0.5);
        this.ledger.setStyle(results, "max-width", `${652 + extraWidth}px`, "important");
      }
    }
    return true;
  }

  /**
   * Grid lines for the results and the rail, from the tracks Google resolved for #rcnt. Reused
   * while the layout is applied, because the panes' own writes change what the page reports.
   * Null when the grid has no room for two columns.
   */
  private resolveColumnPlan(rcnt: HTMLElement, centerCol: HTMLElement | null): ColumnPlan | null {
    if (this.transformed && this.columnPlan) return this.columnPlan;
    const win = rcnt.ownerDocument.defaultView;
    if (!win) return LEGACY_COLUMN_PLAN;
    const grid = win.getComputedStyle(rcnt);
    const start = centerCol ? nativeStartLine(win.getComputedStyle(centerCol).gridColumnStart) : null;
    return planColumns(parsePxTracks(grid.gridTemplateColumns), start, Number.parseFloat(grid.columnGap) || 0);
  }

  private layoutParent(element: HTMLElement): HTMLElement | null {
    const win = element.ownerDocument.defaultView;
    let parent = element.parentElement;
    // display:contents wrappers do not create a box or interrupt the parent grid.
    while (parent && win?.getComputedStyle(parent).display === "contents") parent = parent.parentElement;
    return parent;
  }

  // Grid row shared by the results column and the rail. Google stacks full-width blocks above the
  // results as #rcnt rows (an entity header, a stock chart), and pinning the panes to row 1 pushed
  // those blocks below every result. Each in-flow child ahead of the results takes at most one row;
  // a row left over collapses to zero height. Verified live on q=broadcom+stock.
  private paneRow(rcnt: HTMLElement, centerCol: HTMLElement | null, rail: HTMLElement): number {
    const anchor = centerCol && this.layoutParent(centerCol) === rcnt ? centerCol : rail;
    const win = rcnt.ownerDocument.defaultView;
    const children = (parent: Element): HTMLElement[] => Array.from(parent.children).flatMap((child) =>
      win?.getComputedStyle(child).display === "contents" ? children(child) : [child as HTMLElement],
    );
    let row = 1;
    for (const child of children(rcnt)) {
      if (child === anchor) {
        break;
      }
      if (child === rail || child === centerCol) {
        continue;
      }
      const style = win?.getComputedStyle(child);
      if (style && (style.display === "none" || style.position === "absolute" || style.position === "fixed")) {
        continue;
      }
      row += 1;
    }
    return row;
  }

  // Shift the left side of the content, search bar, and top tab bar left by ~50% of available
  // left whitespace when Maximize space is enabled, keeping all rows aligned and expanding the rail.
  private centerLayout(doc: Document, rcnt: HTMLElement, centerCol: HTMLElement, rail: HTMLElement): void {
    const win = doc.defaultView;
    if (!win) {
      return;
    }

    // Measure Google's own layout, not a previous pass's
    for (const [grid, original] of this.centeredGrids) {
      this.ledger.setStyle(grid, "grid-template-columns", original.value, original.priority);
    }
    for (const [element, original] of this.centeredOffsets) {
      this.ledger.setStyle(element, original.property, original.value, original.priority);
    }
    // Right-to-left pages mirror the grid, so the margins below would be measured from the wrong edge.
    const rcntStyle = win.getComputedStyle(rcnt);
    if (rcntStyle.direction === "rtl") return;

    // Read all layout geometry before any style writes to avoid forced synchronous reflows.
    const tracks = parsePxTracks(rcntStyle.gridTemplateColumns);
    const frame = rcnt.getBoundingClientRect();
    const frameWidth = frame.width > 0 ? frame.width : rcnt.clientWidth;
    const measuredLeft = centerCol.getBoundingClientRect().left - frame.left;
    const colGap = Number.parseFloat(rcntStyle.columnGap) || 0;
    const resultsLeft = measuredLeft > 0 ? measuredLeft : (tracks && tracks.length >= 3 ? tracks[0]! + colGap : 0);
    const logoBox = doc.querySelector<HTMLElement>(GOOGLE_HEADER_LOGO)?.getBoundingClientRect();
    const logoHang =
      logoBox && logoBox.width > 0 ? Math.max(0, resultsLeft - (logoBox.left - frame.left)) : 0;
    const rawRailClientWidth = rail.clientWidth;

    const overviewLeft = this.leftOverviewPane === centerCol;
    let railTextLeft = 0;
    let railTextRight = 0;
    if (overviewLeft) {
      const railBox = rail.getBoundingClientRect();
      const railStyle = win.getComputedStyle(rail);
      const edgeRightPadding = Number.parseFloat(RIGHT_EDGE_WHITESPACE_PADDING);
      railTextLeft = railBox.left - frame.left + (Number.parseFloat(railStyle.paddingLeft) || 0);
      railTextRight = railBox.right - frame.left - edgeRightPadding;
    }

    let shift = 0;
    if (tracks && tracks.length >= 3 && resultsLeft > 0) {
      const targetLeftMargin = Math.max(
        resultsLeft * (1 - MAXIMIZE_LEFT_SHIFT_RATIO),
        logoHang + MIN_EDGE_MARGIN_PX,
      );
      shift = Math.max(0, Math.min(tracks[0]!, Math.round(resultsLeft - targetLeftMargin)));
    }

    let resultsShrinkPx = 0;
    if (tracks && tracks.length >= 3 && (shift > 0 || !overviewLeft)) {
      // Determine which 0-based #rcnt tracks hold the left results column so we can narrow them by ~15%
      // when results are on the left, giving the right-side content even more space.
      let resultsStartIdx = -1;
      let resultsEndIdx = -1;
      if (!overviewLeft) {
        if (tracks.length >= LEGACY_MIN_TRACKS) {
          resultsStartIdx = 1;
          resultsEndIdx = Math.min(12, tracks.length - 2);
        } else {
          const plan = this.columnPlan;
          const match = plan ? /^(\d+)(?:\s*\/\s*(\d+))?$/.exec(plan.results.trim()) : null;
          if (match) {
            const startLine = Number(match[1]);
            const endLine = match[2] ? Number(match[2]) : startLine + 1;
            resultsStartIdx = Math.max(1, startLine - 1);
            resultsEndIdx = Math.min(tracks.length - 2, endLine - 2);
          } else {
            resultsStartIdx = 1;
            resultsEndIdx = 1;
          }
        }
      }

      // The last track absorbs both the left shift and any results-column narrowing.
      const shifted = (own: number[]): string =>
        [
          `${Math.max(0, own[0]! - shift)}px`,
          ...own.slice(1, -1).map((track) => `${track}px`),
          "minmax(0px, 1fr)",
        ].join(" ");
      const rcntShifted = (own: number[]): string =>
        [
          `${Math.max(0, own[0]! - shift)}px`,
          ...own.slice(1, -1).map((track, offset) => {
            const idx = offset + 1;
            if (idx >= resultsStartIdx && idx <= resultsEndIdx) {
              const narrowed = Math.round(track * MAXIMIZE_RESULTS_WIDTH_SCALE);
              resultsShrinkPx += track - narrowed;
              return `${narrowed}px`;
            }
            return `${track}px`;
          }),
          "minmax(0px, 1fr)",
        ].join(" ");

      const shiftedGrids = new Set<HTMLElement>();
      const pageGrids = [
        rcnt,
        ...Array.from(doc.querySelectorAll<HTMLElement>(GOOGLE_PAGE_GRID)).filter(
          (grid) => grid !== rcnt && !rail.contains(grid) && !centerCol.contains(grid),
        ),
      ];
      for (const grid of pageGrids) {
        const template = grid === rcnt ? "" : win.getComputedStyle(grid).gridTemplateColumns;
        const own = grid === rcnt ? tracks : parsePxTracks(template);
        // A hidden grid (e.g. the Tools row) reports its unresolved template; with the same columns
        // it takes the results grid's tracks, so it lines up when Google shows it
        const next =
          grid === rcnt
            ? rcntShifted(tracks)
            : own && own.length === tracks.length
              ? shifted(own)
              : !own && countGridColumns(template) === tracks.length
                ? shifted(tracks)
                : null;
        if (!next) {
          continue;
        }
        if (!this.centeredGrids.has(grid)) {
          this.ledger.setAttribute(grid, "data-myspace-managed", "true");
          this.centeredGrids.set(grid, {
            value: grid.style.getPropertyValue("grid-template-columns"),
            priority: grid.style.getPropertyPriority("grid-template-columns"),
          });
        }
        this.ledger.setStyle(grid, "grid-template-columns", next, "important");
        shiftedGrids.add(grid);
      }
      if (shift > 0) {
        this.alignHeaderAndNav(doc, win, shift, resultsLeft, shiftedGrids);
      }
    }

    // Extra sections can occupy the rail before Google's overview streams in. Use the same
    // horizontal anchor for both, so switching to the overview cannot move the page grid.
    if (!overviewLeft) {
      if (resultsShrinkPx > 0) {
        this.ledger.setAttribute(centerCol, "data-myspace-managed", "true");
        this.ledger.setStyle(centerCol, "width", "100%", "important");
        this.ledger.setStyle(centerCol, "min-width", "0", "important");
        this.ledger.setStyle(centerCol, "max-width", "100%", "important");
        this.ledger.setStyle(centerCol, "box-sizing", "border-box", "important");
        this.clampInternalGrids(centerCol);
        for (const wide of centerCol.querySelectorAll<HTMLElement>(".NmCNL")) {
          this.ledger.setAttribute(wide, "data-myspace-managed", "true");
          this.ledger.setStyle(wide, "max-width", "100%", "important");
        }
      }
      const sideColumn = rail.id === "myspace-google-side";
      const basePadding = sideColumn ? SIDE_COLUMN_INNER_PADDING_PX : Number.parseFloat(PANE_WHITESPACE_PADDING);
      const edgePadding = sideColumn ? SIDE_COLUMN_EDGE_PADDING_PX : Number.parseFloat(RIGHT_EDGE_WHITESPACE_PADDING);
      const reclaimedWidth = shift + resultsShrinkPx;
      const width = rawRailClientWidth + reclaimedWidth;
      const maxTextWidth = sideColumn && !this.localAiController
        ? SIDE_COLUMN_MAX_WIDTH_PX - basePadding - edgePadding
        : RAIL_MAX_TEXT_WIDTH_PX;
      const progress = (frameWidth - EXTRA_PANE_GAP_START_PX) / (EXTRA_PANE_GAP_END_PX - EXTRA_PANE_GAP_START_PX);
      const baseGap = Math.max(0, Math.min(
        MAX_EXTRA_PANE_GAP_PX,
        Math.round(progress * MAX_EXTRA_PANE_GAP_PX),
        width - basePadding - edgePadding - RAIL_MIN_TEXT_WIDTH_PX,
      ));
      const excess = Math.max(0, width - basePadding - edgePadding - maxTextWidth);
      const betweenGap = Math.max(
        baseGap,
        Math.min(excess, reclaimedWidth + MAX_EXTRA_PANE_GAP_PX),
      );
      const leftPadding = basePadding + betweenGap;
      const rightPadding = Math.max(
        sideColumn ? edgePadding : MIN_EDGE_MARGIN_PX,
        edgePadding - baseGap,
        width - leftPadding - maxTextWidth,
      );
      const dividerInset = (sideColumn ? SIDE_COLUMN_DIVIDER_INSET_PX : 0) + Math.floor(betweenGap / 2);
      this.ledger.setStyle(rail, "padding-left", `${leftPadding}px`, "important");
      this.ledger.setStyle(rail, "padding-right", `${rightPadding}px`, "important");
      this.ledger.setStyle(rail, "background-position", `${dividerInset}px 16px`, "important");
      return;
    }

    this.ledger.setStyle(rail, "padding-right", RIGHT_EDGE_WHITESPACE_PADDING, "important");
    if (frameWidth > 0 && resultsLeft > 0 && railTextRight > railTextLeft) {
      const availableRight = (frameWidth - railTextRight) + shift;
      if (availableRight > 0) {
        const extraWidth = Math.round(availableRight * 0.5);
        const targetWidth = Math.max(652, railTextRight - railTextLeft) + extraWidth;
        this.ledger.setStyle(rail, "max-width", `${targetWidth}px`, "important");
      }
    }
  }

  /** Shift non-`.YNk70c` search bar and top tab bar containers left to stay aligned with `#rcnt`. */
  private alignHeaderAndNav(
    doc: Document,
    win: Window,
    shift: number,
    resultsLeft: number,
    shiftedGrids: Set<HTMLElement>,
  ): void {
    const shiftedOffsets = new Set<HTMLElement>();
    const isCovered = (el: HTMLElement): boolean => {
      if (el.closest("#rcnt, #center_col, #rso, #rhs, #botstuff, #myspace-google-search-options")) {
        return true;
      }
      for (const node of shiftedGrids) {
        if (node === el || node.contains(el) || el.contains(node)) return true;
      }
      for (const node of shiftedOffsets) {
        if (node === el || node.contains(el) || el.contains(node)) return true;
      }
      return false;
    };

    const shiftGridOrOffset = (el: HTMLElement): boolean => {
      if (isCovered(el)) return false;
      const style = win.getComputedStyle(el);
      if (style.display === "none") return false;
      if (style.display === "grid") {
        const own = parsePxTracks(style.gridTemplateColumns);
        if (own && own.length >= 2 && own[0]! >= shift) {
          const next = [
            `${Math.max(0, own[0]! - shift)}px`,
            ...own.slice(1, -1).map((track) => `${track}px`),
            "minmax(0px, 1fr)",
          ].join(" ");
          if (!this.centeredGrids.has(el)) {
            this.ledger.setAttribute(el, "data-myspace-managed", "true");
            this.centeredGrids.set(el, {
              value: el.style.getPropertyValue("grid-template-columns"),
              priority: el.style.getPropertyPriority("grid-template-columns"),
            });
          }
          this.ledger.setStyle(el, "grid-template-columns", next, "important");
          shiftedGrids.add(el);
          return true;
        }
      }
      const marginLeft = Number.parseFloat(style.marginLeft) || 0;
      const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
      if (marginLeft >= shift && marginLeft <= resultsLeft + 40) {
        if (!this.centeredOffsets.has(el)) {
          this.ledger.setAttribute(el, "data-myspace-managed", "true");
          this.centeredOffsets.set(el, {
            property: "margin-left",
            value: el.style.getPropertyValue("margin-left"),
            priority: el.style.getPropertyPriority("margin-left"),
          });
        }
        this.ledger.setStyle(el, "margin-left", `${marginLeft - shift}px`, "important");
        shiftedOffsets.add(el);
        return true;
      }
      if (paddingLeft >= shift && paddingLeft <= resultsLeft + 40) {
        if (!this.centeredOffsets.has(el)) {
          this.ledger.setAttribute(el, "data-myspace-managed", "true");
          this.centeredOffsets.set(el, {
            property: "padding-left",
            value: el.style.getPropertyValue("padding-left"),
            priority: el.style.getPropertyPriority("padding-left"),
          });
        }
        this.ledger.setStyle(el, "padding-left", `${paddingLeft - shift}px`, "important");
        shiftedOffsets.add(el);
        return true;
      }
      return false;
    };

    const searchform = doc.getElementById("searchform");
    if (searchform && !isCovered(searchform)) {
      const sfPos = win.getComputedStyle(searchform).position;
      const isStickyHeader = sfPos === "fixed" || sfPos === "sticky";
      if (isStickyHeader || !shiftGridOrOffset(searchform)) {
        const candidates = [
          searchform.querySelector<HTMLElement>(".A8SBwf"),
          searchform.querySelector<HTMLElement>(".tsf"),
          searchform.querySelector<HTMLElement>('form[role="search"]'),
        ];
        for (const candidate of candidates) {
          if (candidate && shiftGridOrOffset(candidate)) break;
        }
      }
    }

    const navCandidates = new Set<HTMLElement>(
      doc.querySelectorAll<HTMLElement>("#top_nav, #hdtb, #hdtb-msb, .crJ18e, .IUQgvd, [role='tablist'], [role='navigation']"),
    );
    const toolsBtn = doc.getElementById("hdtb-tls");
    if (toolsBtn?.parentElement && toolsBtn.parentElement !== doc.body) {
      navCandidates.add(toolsBtn.parentElement);
    }
    const unmeasuredDoc = doc.body.getBoundingClientRect().width === 0;
    for (const candidate of navCandidates) {
      if (isCovered(candidate)) continue;
      const rect = candidate.getBoundingClientRect();
      if (!unmeasuredDoc && rect.width === 0 && rect.height === 0) continue;
      if (!shiftGridOrOffset(candidate) && candidate.parentElement && candidate.parentElement !== doc.body) {
        shiftGridOrOffset(candidate.parentElement);
      }
    }
  }

  private shouldExtractVideos(doc: Document): boolean {
    if (!doc.location?.href) return false;
    let query = "";
    try {
      query = new URL(doc.location.href).searchParams.get("q") || "";
    } catch {
      return false;
    }
    return this.edgeAllowed(doc) && canPlaceGoogleToolbar(doc) &&
      !/\b(?:video tutorial|show me (?:a |some )?videos?|videos? of|watch (?:a |the )?video)\b/i.test(query);
  }

  private findVideoBlocks(results: HTMLElement): HTMLElement[] {
    const blocks: HTMLElement[] = [];
    for (const heading of results.querySelectorAll<HTMLElement>('h2, h3, [role="heading"]')) {
      if (!/^videos$/i.test((heading.textContent || "").replace(/\s+/g, " ").trim()) ||
        heading.closest(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`)) continue;
      let block = heading.closest<HTMLElement>(".ULSxyf, .MjjYud") ?? heading.parentElement;
      while (block && block !== results && !block.querySelector("img, video") &&
        !Array.from(block.querySelectorAll('h3, [role="heading"][aria-level="3"]')).some((title) => title !== heading)) {
        block = block.parentElement;
      }
      if (!block || block === results || block.matches(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`) ||
        block.querySelector(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`) || !this.isVisible(block) ||
        !hasRenderedContent(block)) continue;
      if (!blocks.includes(block)) blocks.push(block);
    }
    return blocks;
  }

  private refreshResultModules(doc: Document, overview: HTMLElement | null, results: HTMLElement | null): void {
    if (this.unsupportedSurface(doc)) {
      this.invalidate?.();
      return;
    }
    if (this.appliedTab && this.appliedTab !== "all") {
      return;
    }
    if (overview) {
      for (const root of this.overviewRoots(overview)) {
        this.clampInternalGrids(root);
        this.formatFollowUpBars(root);
        this.hideOverviewSourceCards(root);
      }
      this.moveRelatedSearches(doc);
      if (this.relatedEdgePanel && !Array.from(this.relatedModules).some((block) => doc.contains(block))) {
        this.relatedEdgePanel.destroy();
        this.relatedEdgePanel = null;
      }
      return;
    }
    this.moveRelatedSearches(doc);
    this.placeSideSections(doc);
    if (this.relatedEdgePanel && !Array.from(this.relatedModules).some((block) => doc.contains(block))) {
      this.relatedEdgePanel.destroy();
      this.relatedEdgePanel = null;
    }
    if (this.questionEdgePanel && !Array.from(this.questionModules).some((block) => doc.contains(block))) {
      this.questionEdgePanel.destroy();
      this.questionEdgePanel = null;
    }
    if (!results || !this.shouldExtractVideos(doc)) return;
    for (const block of this.findVideoBlocks(results)) {
      if (interactionBlocksMove(doc, [block])) continue;
      if (this.ledger.wouldMoveProtected(block)) continue;
      this.videoModules.add(block);
      this.ledger.relocate(block, this.getVideoPanel(doc).panel);
    }
    const panel = this.videoEdgePanel;
    if (!panel) return;
    const connected = Array.from(this.videoModules).filter((block) => doc.contains(block));
    if (!connected.length) {
      panel.destroy();
      this.videoEdgePanel = null;
      return;
    }
    const count = connected.reduce((total, block) =>
      total + Array.from(block.querySelectorAll('h3, [role="heading"][aria-level="3"]'))
        .filter((title) => !/^videos$/i.test((title.textContent || "").trim())).length, 0);
    panel.setLabel("Videos" + (count ? " · " + count : ""));
  }

  private getVideoPanel(doc: Document): GoogleEdgePanel {
    if (!this.videoEdgePanel) {
      this.videoEdgePanel = new GoogleEdgePanel(doc, "myspace-google-videos", "Videos", "Videos", 20);
      this.ledger.recordCreatedElement(this.videoEdgePanel.host);
    }
    return this.videoEdgePanel;
  }

  private restoreContent(): RestoreOutcome {
    const outcome = this.ledger.restore();
    // A panel that still holds native content the page can no longer take back stays usable.
    for (const panel of [this.videoEdgePanel, this.questionEdgePanel, this.relatedEdgePanel]) {
      if (panel && !outcome.retained.includes(panel.host)) panel.destroy();
    }
    this.videoEdgePanel = this.questionEdgePanel = this.relatedEdgePanel = null;
    this.videoModules.clear();
    this.questionModules.clear();
    this.relatedModules.clear();
    this.sideSections.clear();
    this.sideHost = null;
    return outcome;
  }

  private hideOverviewSourceCards(overview: HTMLElement): void {
    const protectedContent =
      '#Odp5De, #ai-overview-block, .ai-overview-container, .hdzaWe, .h7Tj7e, .lACQkd, .eYq7id, .lk8i6, .follow-up-bar, [data-component="follow-up"], input, textarea, [contenteditable="true"], [role="textbox"], [role="combobox"], [role="searchbox"]';
    const hide = (group: HTMLElement): boolean => {
      if (group === overview || group.matches(protectedContent) || group.querySelector(protectedContent)) return false;
      while (group.parentElement && group.parentElement !== overview &&
        group.parentElement.children.length === 1 &&
        group.parentElement.textContent?.trim() === group.textContent?.trim() &&
        !group.parentElement.matches(protectedContent) &&
        !group.parentElement.querySelector(protectedContent)) {
        group = group.parentElement;
      }
      if (group.style.display !== "none" || group.style.getPropertyPriority("display") !== "important") {
        this.ledger.setStyle(group, "display", "none", "important");
      }
      return true;
    };
    for (const group of overview.querySelectorAll<HTMLElement>(
      '.ai-sources, [aria-label="Sources"], [aria-label="Related sources"]',
    )) {
      if (!group.matches('a, button, [role="button"]') && !this.inSideSection(group)) hide(group);
    }
    for (const control of overview.querySelectorAll<HTMLElement>('button, [role="button"], a')) {
      if (this.inSideSection(control)) continue;
      const label = control.getAttribute("aria-label") || control.textContent || "";
      if (!/^show all(?: (?:related )?(?:sources|results))?$/i.test(label.trim())) continue;
      let group = control.parentElement;
      while (group && group !== overview) {
        if (group.matches(protectedContent) || group.querySelector(protectedContent)) break;
        const urls = new Set(Array.from(group.querySelectorAll<HTMLAnchorElement>("a[href]")).flatMap((link) => {
          try {
            let url = new URL(link.href, overview.ownerDocument.baseURI);
            const isGoogle = /(^|\.)google\.[a-z.]+$/.test(url.hostname);
            if (isGoogle && url.pathname === "/url") {
              url = new URL(url.searchParams.get("q") || url.searchParams.get("url") || url.href);
            }
            return /^https?:$/.test(url.protocol) &&
              url.origin !== overview.ownerDocument.location.origin &&
              !/(^|\.)google\.[a-z.]+$/.test(url.hostname) ? [url.href] : [];
          } catch {
            return [];
          }
        }));
        // A separate source list has multiple linked cards with images and its own Show all control.
        if (urls.size >= 2 && group.querySelectorAll("img, [role='img']").length >= 2) {
          hide(group);
          break;
        }
        group = group.parentElement;
      }
    }
  }

  private startResultModulesWatcher(doc: Document, overview: HTMLElement | null, results: HTMLElement | null): void {
    this.detachResultModulesWatcher?.();
    this.detachResultModulesWatcher = null;
    this.resultModulesObserver?.disconnect();
    this.resultModulesObserver = null;
    const win = doc.defaultView;
    const observedPanels = new WeakSet<Element>();
    let refreshing = false;

    const isCarouselOnlyMutation = (records?: MutationRecord[]): boolean => {
      if (!records || records.length === 0) return false;
      return records.every((record) => {
        if (record.type !== "attributes") return false;
        const target = record.target as Element | null;
        return Boolean(target && typeof target.closest === "function" && target.closest("g-scrolling-carousel"));
      });
    };

    const refresh = (records?: MutationRecord[]) => {
      if (refreshing || isCarouselOnlyMutation(records)) return;
      refreshing = true;
      try {
        this.refreshResultModules(doc, overview, results);
        this.requestVerification?.();
        for (const panel of [this.videoEdgePanel, this.questionEdgePanel, this.relatedEdgePanel]) {
          if (panel && !observedPanels.has(panel.panel)) {
            observedPanels.add(panel.panel);
            this.resultModulesObserver?.observe(panel.panel, {
              childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"],
            });
          }
        }
        // Discard mutation records caused by our own style writes / relocations in this pass.
        this.resultModulesObserver?.takeRecords();
      } finally {
        refreshing = false;
      }
    };

    const Observer = win?.MutationObserver;
    if (Observer) this.resultModulesObserver = new Observer((records) => refresh(records));
    refresh();
    if (!this.resultModulesObserver) return;
    const bodyRoot = doc.body ?? doc.documentElement;
    if (bodyRoot) {
      this.resultModulesObserver.observe(bodyRoot, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }
    const deep = new Set([overview, results, this.pin?.target, this.videoEdgePanel?.panel, this.questionEdgePanel?.panel, this.relatedEdgePanel?.panel]);
    for (const root of new Set([this.roleElement(doc, "resultsGrid"), this.roleElement(doc, "centerColumn"), ...deep])) {
      if (root) this.resultModulesObserver.observe(root, {
        childList: deep.has(root),
        subtree: deep.has(root),
        attributes: true,
        attributeFilter: ["style", "class", "data-lf-root"],
      });
    }
  }

  private installResultStyles(doc: Document): void {
    if (this.resultDensity === "native") return;
    const style = doc.createElement("style");
    style.id = "myspace-google-result-styles";
    style.textContent = `
      #center_col #rso h3:not([${PINNED_ATTRIBUTE}] *) { font-size:18px!important; line-height:1.3!important; }
      #center_col #rso :is(.VwiC3b, .IsZvec, .g p, .tF2Cxc p):not([${PINNED_ATTRIBUTE}] *) { font-size:14px!important; line-height:1.5!important; }
      #center_col #rso .VuuXrf:not([${PINNED_ATTRIBUTE}] *) { font-size:13px!important; }
    `;
    this.ledger.recordCreatedElement(style);
    (doc.head ?? doc.documentElement).appendChild(style);
  }

  private attachTimeFilter(doc: Document): void {
    if (!this.timeFilterEnabled || !canPlaceGoogleToolbar(doc)) return;
    if (this.timeFilterHost && doc.contains(this.timeFilterHost)) {
      return;
    }
    // Google replaced the toolbar under us: release the old control's document listeners first.
    this.detachTimeFilterListener?.();
    this.detachTimeFilterListener = null;

    const win = doc.defaultView;
    let currentTbs = "";
    try {
      const search = win?.location?.search || doc.location?.search || "";
      currentTbs = new URLSearchParams(search).get("tbs") || "";
    } catch {
      currentTbs = "";
    }

    let activeOption = GOOGLE_TIME_FILTER_OPTIONS[0];
    if (currentTbs) {
      const match = GOOGLE_TIME_FILTER_OPTIONS.find((opt) => opt.param && currentTbs.split(",").includes(opt.param));
      if (match) {
        activeOption = match;
      } else if (currentTbs.split(",").includes("cdr:1")) {
        activeOption = GOOGLE_TIME_FILTER_OPTIONS[6];
      }
    }

    const host = doc.createElement("div");
    host.id = "myspace-google-time-filter";
    host.setAttribute("data-myspace-managed", "true");

    const tabStyle = googleToolbarTabStyle(doc);
    const isDark = tabStyle.isDark;

    const isFiltered = Boolean(activeOption.param);
    const linkColor = isFiltered ? "#1a73e8" : tabStyle.color;
    const linkHoverColor = isFiltered ? "#174ea6" : tabStyle.hoverColor;
    const linkHoverBg = tabStyle.hoverBg;
    const menuBg = isDark ? "#303134" : "#ffffff";
    const menuHoverBg = linkHoverBg;

    const button = doc.createElement("button");
    button.type = "button";
    button.id = "myspace-time-filter-button";
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-controls", "myspace-time-filter-menu");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", `Filter by time: ${activeOption.label}`);
    button.style.cssText = `
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 6px 10px;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: ${linkColor};
      font-family: ${tabStyle.fontFamily};
      font-size: ${tabStyle.fontSize};
      font-weight: ${tabStyle.fontWeight};
      cursor: pointer;
      line-height: 20px;
      white-space: nowrap;
      box-shadow: none;
      transition: color 0.15s ease, background-color 0.15s ease;
    `;
    button.innerHTML = `<span>${activeOption.label}</span>${GOOGLE_TOOLBAR_ARROW_HTML}`;

    button.addEventListener("mouseenter", () => {
      button.style.backgroundColor = "transparent";
      button.style.color = linkHoverColor;
    });
    button.addEventListener("mouseleave", () => {
      if (button.getAttribute("aria-expanded") !== "true") {
        button.style.backgroundColor = "transparent";
        button.style.color = linkColor;
      }
    });

    const menu = doc.createElement("div");
    menu.id = "myspace-time-filter-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("popover", "manual");
    menu.style.cssText = `
      position: fixed;
      inset: auto;
      margin: 0;
      min-width: 170px;
      background: ${menuBg};
      color: ${isDark ? "#e8eaed" : "#3c4043"};
      border: 1px solid ${isDark ? "#5f6368" : "#dadce0"};
      border-radius: 8px;
      box-shadow: 0 4px 16px rgba(0, 0, 0, ${isDark ? "0.4" : "0.15"});
      padding: 6px 0;
      display: none;
      flex-direction: column;
      z-index: 100001;
    `;

    const positionMenu = () => {
      const rect = button.getBoundingClientRect();
      menu.style.top = `${rect.bottom + 4}px`;
      const winWidth = win?.innerWidth ?? doc.documentElement.clientWidth ?? 1000;
      menu.style.left = "auto";
      menu.style.right = `${Math.max(16, winWidth - rect.right)}px`;
    };

    // Hover behaviour mirrors GoogleEdgePanel (Related searches): open on
    // enter, close HOVER_CLOSE_DELAY_MS after the pointer leaves; a click pins it open.
    let pinned = false;
    let closeTimer: ReturnType<typeof setTimeout> | null = null;
    const cancelHoverTimers = () => {
      if (closeTimer !== null) clearTimeout(closeTimer);
      closeTimer = null;
    };

    const closeMenu = () => {
      cancelHoverTimers();
      clearOpenGoogleToolbarPopup(doc, closeMenu);
      pinned = false;
      try {
        if (typeof menu.hidePopover === "function") menu.hidePopover();
      } catch {
        menu.style.display = "none";
      }
      menu.style.display = "none";
      button.setAttribute("aria-expanded", "false");
      button.style.backgroundColor = "transparent";
      button.style.color = linkColor;
    };

    const openMenu = (pin = false) => {
      cancelHoverTimers();
      registerOpenGoogleToolbarPopup(doc, closeMenu);
      pinned = pinned || pin;
      positionMenu();
      // An author display:none overrides the browser's open-popover rendering.
      menu.style.removeProperty("display");
      try {
        if (typeof menu.showPopover === "function") {
          menu.showPopover();
        } else {
          menu.style.display = "flex";
        }
      } catch {
        menu.style.display = "flex";
      }
      button.setAttribute("aria-expanded", "true");
      button.style.backgroundColor = "transparent";
      button.style.color = linkHoverColor;
    };

    for (const option of GOOGLE_TIME_FILTER_OPTIONS) {
      const item = doc.createElement("a");
      item.href = this.getTimeFilterUrl(doc, option);
      item.className = "myspace-time-filter-item";
      item.setAttribute("role", "menuitem");
      item.setAttribute("data-param", option.param);
      const isSelected = option === activeOption;
      item.style.cssText = `
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 16px;
        font-size: 13px;
        cursor: pointer;
        color: inherit;
        text-decoration: none;
        background: transparent;
      `;
      const check = doc.createElement("span");
      check.className = "myspace-time-filter-check";
      check.style.cssText = "width: 14px; font-size: 13px; font-weight: bold; display: inline-block;";
      check.textContent = isSelected ? "✓" : "";
      const label = doc.createElement("span");
      label.textContent = option.label;
      item.append(check, label);

      item.addEventListener("mouseenter", () => {
        item.style.backgroundColor = menuHoverBg;
      });
      item.addEventListener("mouseleave", () => {
        item.style.backgroundColor = "transparent";
      });
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        closeMenu();
      });
      menu.appendChild(item);
    }

    button.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      let isOpen = false;
      try {
        isOpen = menu.matches(":popover-open") || menu.style.display === "flex";
      } catch {
        isOpen = menu.style.display === "flex";
      }
      if (isOpen && pinned) {
        closeMenu();
      } else {
        openMenu(true);
      }
    });

    button.addEventListener("mouseenter", () => openMenu());
    const onHoverLeave = (event: MouseEvent | FocusEvent) => {
      const next = event.relatedTarget;
      if (next && "nodeType" in next && host.contains(next as Node)) return;
      cancelHoverTimers();
      closeTimer = setTimeout(() => {
        closeTimer = null;
        if (!pinned && !host.contains(doc.activeElement)) closeMenu();
      }, HOVER_CLOSE_DELAY_MS);
    };
    button.addEventListener("mouseleave", onHoverLeave);
    host.addEventListener("focusout", onHoverLeave);
    menu.addEventListener("mouseenter", cancelHoverTimers);
    menu.addEventListener("mouseleave", onHoverLeave);

    menu.addEventListener("toggle", (event) => {
      if ((event as ToggleEvent).newState === "closed") closeMenu();
    });
    menu.addEventListener("keydown", (event) => {
      const items = Array.from(menu.querySelectorAll<HTMLAnchorElement>('[role="menuitem"]'));
      const current = items.indexOf(doc.activeElement as HTMLAnchorElement);
      let index: number;
      if (event.key === "ArrowDown") index = (current + 1) % items.length;
      else if (event.key === "ArrowUp") index = (current <= 0 ? items.length : current) - 1;
      else if (event.key === "Home") index = 0;
      else if (event.key === "End") index = items.length - 1;
      else return;
      event.preventDefault();
      items[index]?.focus();
    });
    button.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown") return;
      event.preventDefault();
      openMenu(true);
      menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    });
    const onDocClick = (event: Event) => {
      if (!host.contains(event.target as Node)) closeMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        const wasOpen = button.getAttribute("aria-expanded") === "true";
        closeMenu();
        if (wasOpen) button.focus();
      }
    };

    host.append(button, menu);
    this.ledger.recordCreatedElement(host);
    this.timeFilterHost = host;
    const detachControl = attachGoogleToolbarControl(doc, host, 40, () => {
      if (button.getAttribute("aria-expanded") === "true") positionMenu();
    });
    doc.addEventListener("click", onDocClick);
    doc.addEventListener("keydown", onKeyDown);
    this.detachTimeFilterListener = () => {
      closeMenu();
      detachControl();
      doc.removeEventListener("click", onDocClick);
      doc.removeEventListener("keydown", onKeyDown);
    };
  }

  private getTimeFilterUrl(doc: Document, option: TimeFilterOption): string {
    if (!doc.location?.href) return "";
    let url: URL;
    try {
      url = new URL(doc.location.href);
    } catch {
      return doc.location.href;
    }
    const filters = (url.searchParams.get("tbs") ?? "").split(",")
      .filter((part) => part && !/^(qdr|cdr|cd_min|cd_max):/.test(part));
    if (option.param) filters.push(option.param === "custom" ? "cdr:1" : option.param);
    if (filters.length) url.searchParams.set("tbs", filters.join(","));
    else url.searchParams.delete("tbs");
    url.searchParams.delete("start");
    return url.toString();
  }

  private startCentering(win: Window, recenter: () => void): void {
    this.stopCentering();
    recenter();
    win.addEventListener("resize", recenter, { passive: true });
    this.detachRecenterListener = () => win.removeEventListener("resize", recenter);
    this.recenterLayout = recenter;
  }

  private stopCentering(): void {
    this.detachAuxiliaryLayout?.();
    this.detachAuxiliaryLayout = null;
    this.detachRecenterListener?.();
    this.detachRecenterListener = null;
    this.recenterLayout = null;
    this.centeredGrids.clear();
    this.centeredOffsets.clear();
  }

  private isValidAiOverview(element: HTMLElement): boolean {
    return qualifiesAsAiOverview(assessIdentity(element));
  }

  private isVisible(element: HTMLElement): boolean {
    return isRendered(element);
  }

  private resolveOverviewContainer(element: HTMLElement): HTMLElement {
    // If element is or contains #Odp5De, prefer #Odp5De directly
    if (element.id === "Odp5De") {
      return element;
    }
    const odp = element.querySelector<HTMLElement>("#Odp5De");
    if (odp) {
      return odp;
    }

    // 1. Direct container matches
    if (
      element.id === "ai-overview-block" ||
      element.classList.contains("ai-overview-container") ||
      element.getAttribute("data-attrid") === "AIOverview" ||
      element.getAttribute("data-component") === "uni-ai-generated-summary"
    ) {
      return element;
    }

    // 2. Check closest known container ancestor
    const knownAncestor = element.closest<HTMLElement>(
      '#Odp5De, #eKIzJc, #ai-overview-block, .ai-overview-container, [data-attrid="AIOverview"], [data-component="uni-ai-generated-summary"]',
    );
    if (knownAncestor) {
      return knownAncestor;
    }

    // Keep Google's answer controller and its follow-up input in the same native component.
    const nativeAnswer = element.querySelector<HTMLElement>("#eKIzJc");
    if (nativeAnswer && !nativeAnswer.querySelector(GOOGLE_WEB_RESULT)) {
      return nativeAnswer;
    }

    // 3. Ascend safely, strictly stopping before any page/header containers
    const title = Array.from(element.querySelectorAll<HTMLElement>('h1, h2, h3, [role="heading"]')).find((heading) =>
      AI_OVERVIEW_TITLE.test(this.cleanHeadingText(heading)),
    );
    let current: HTMLElement = title?.parentElement && !title.parentElement.matches("#rcnt, #center_col, #search, #rso") ? title.parentElement : element;
    while (current.parentElement) {
      const parent = current.parentElement;

      if (
        parent.id === "taw" ||
        parent.id === "topstuff" ||
        parent.id === "center_col" ||
        parent.id === "rcnt" ||
        parent.id === "search" ||
        parent.id === "rso" ||
        parent.classList.contains("bzXtMb") ||
        parent === document.body ||
        parent === document.documentElement
      ) {
        break;
      }

      if (parent.querySelector(`#rso, #search, ${GOOGLE_WEB_RESULT}, ${GOOGLE_LEGACY_RESULT_ITEM}`)) {
        break;
      }
      if (this.containsOtherResults(parent, current)) break;

      if (parent.querySelector(".YNk70c") || parent.querySelector(".EjQTId")) {
        break;
      }

      if (this.isSearchSuggestion(parent)) {
        break;
      }

      current = parent;
    }

    return current;
  }

  private findAiOverviewContainers(doc: Document): HTMLElement[] {
    const results: HTMLElement[] = [];
    const searchRoot =
      this.roleElement(doc, "resultsGrid") ??
      this.roleElement(doc, "centerColumn") ??
      doc.getElementById("search") ??
      doc.body;

    // Strategy 1: Dedicated Google AI Overview element IDs (#Odp5De, #eKIzJc)
    const odp5de = doc.getElementById("Odp5De");
    if (odp5de && (searchRoot.contains(odp5de) || doc.body.contains(odp5de))) {
      if (!odp5de.closest(".myspace-ai-rail, .g, .tF2Cxc, [data-snc], [data-altview-local-ai]")) {
        if (this.isValidAiOverview(odp5de)) {
          results.push(odp5de);
        }
      }
    }
    const ekizjc = doc.getElementById("eKIzJc");
    if (ekizjc && !ekizjc.closest("#rso") && (searchRoot.contains(ekizjc) || doc.body.contains(ekizjc))) {
      if (!ekizjc.closest(".myspace-ai-rail, .g, .tF2Cxc, [data-snc], [data-altview-local-ai]")) {
        if (this.isValidAiOverview(ekizjc) && !this.isContainedOrContains(ekizjc, results)) {
          results.push(ekizjc);
        }
      }
    }

    // Strategy 2: Fixture / canonical container id (#ai-overview-block)
    const fixtureBlock = doc.getElementById("ai-overview-block");
    if (fixtureBlock && (searchRoot.contains(fixtureBlock) || doc.body.contains(fixtureBlock))) {
      if (!fixtureBlock.closest(".myspace-ai-rail, .g, .tF2Cxc, [data-snc], [data-altview-local-ai]")) {
        if (this.isValidAiOverview(fixtureBlock)) {
          results.push(fixtureBlock);
        }
      }
    }

    // Strategy 3: Target Google class names that enclose the AI overview summary
    const containerSelectors = [
      ".ai-overview-container",
      '[data-attrid="AIOverview"]',
      '[data-component="uni-ai-generated-summary"]',
      ".kno-ftr",
      ".M8OgIe",
      ".GcKpu",
    ];

    for (const sel of containerSelectors) {
      const matches = Array.from(searchRoot.querySelectorAll<HTMLElement>(sel));
      for (const match of matches) {
        const explicit = match.matches('.ai-overview-container, [data-attrid="AIOverview"], [data-component="uni-ai-generated-summary"]');
        if (
          match.closest(".myspace-ai-rail, .g, .tF2Cxc, [data-snc], [data-altview-local-ai]") ||
          (!explicit && match.closest("#rhs, #rso"))
        ) {
          continue;
        }
        const container = this.resolveOverviewContainer(match);
        if (container && !container.classList.contains("bzXtMb") && this.isValidAiOverview(container) && !this.isContainedOrContains(container, results)) {
          results.push(container);
        }
      }
    }

    // Strategy 3b: Google's AI answer component, identified by structure rather than a visible
    // "AI Overview" title. Knowledge-card queries (e.g. "jirachi pokemon") embed it untitled inside
    // the "Featured results" card within #rso. Only the answer component moves; native pictures
    // and independent result modules remain with search results.
    for (const answer of Array.from(searchRoot.querySelectorAll<HTMLElement>(".hdzaWe"))) {
      if (answer.closest(".myspace-ai-rail, .g, .tF2Cxc, [data-snc], [data-altview-local-ai]")) {
        continue;
      }
      if (!answer.querySelector(GOOGLE_AI_ANSWER_EXPANDER)) {
        continue;
      }
      const container =
        answer.closest<HTMLElement>(
          '#Odp5De, #eKIzJc, #ai-overview-block, .ai-overview-container, [data-attrid="AIOverview"], [data-component="uni-ai-generated-summary"]',
        ) ?? answer;
      if (this.isValidAiOverview(container) && !this.isContainedOrContains(container, results)) {
        results.push(container);
      }
    }

    if (results.length > 0) {
      const deduplicated = this.deduplicateRoots(results);
      if (deduplicated.length > 0) {
        return deduplicated;
      }
    }

    // Strategy 4: Text / label matching for "AI Overview" strictly on headings or aria-labels
    const elements = Array.from(
      searchRoot.querySelectorAll<HTMLElement>(
        'h1, h2, h3, h4, [role="heading"], div[aria-label], span[aria-label], .ai-header',
      ),
    );

    for (const el of elements) {
      if (
        el.closest(".myspace-ai-rail") ||
        el.closest("[data-altview-local-ai]") ||
        el.closest(".g, .tF2Cxc, [data-snc]")
      ) {
        continue;
      }

      const ariaLabel = (el.getAttribute("aria-label") || "").trim();
      const isAriaMatch = /^ai\s+overview$/i.test(ariaLabel);
      const text = this.cleanHeadingText(el);
      const isTextMatch =
        AI_OVERVIEW_TITLE.test(text) &&
        (el.tagName.match(/^H[1-6]$/i) !== null ||
          el.getAttribute("role") === "heading" ||
          el.classList.contains("ai-header"));

      if (isAriaMatch || isTextMatch) {
        const container = this.resolveOverviewContainer(el);
        if (container && this.isValidAiOverview(container) && !this.isContainedOrContains(container, results)) {
          results.push(container);
        }
      }
    }

    return this.deduplicateRoots(results);
  }

  private findRelatedSearchBlocks(doc: Document): HTMLElement[] {
    const RELATED_MENU_HEADING =
      /^(?:people\s+also\s+search\s+for|related\s+searches|find\s+related\s+products\s*(?:&|and)\s*services)$/i;
    const RELATED_PRODUCTS_SERVICES_HEADING =
      /^find\s+related\s+products\s*(?:&|and)\s*services$/i;
    const root = this.roleElement(doc, "resultsGrid") ?? this.roleElement(doc, "centerColumn") ?? doc.body;
    const blocks: HTMLElement[] = [];
    // The side column may sit outside #rcnt (positioned layouts) and can hold related searches
    // placed while the Tools row had no room.
    const scopes = new Set([root, doc.getElementById("bres"), this.sideHost]);
    for (const scope of scopes) {
      if (!scope) continue;
      for (const heading of scope.querySelectorAll<HTMLElement>('h2, h3, [role="heading"]')) {
        const label = this.cleanHeadingText(heading).replace(/\s+/g, " ").trim();
        if (!RELATED_MENU_HEADING.test(label)) continue;
        const isRelatedProducts = RELATED_PRODUCTS_SERVICES_HEADING.test(label);
        if (this.relatedEdgePanel?.panel.contains(heading)) continue;
        if (heading.closest(".g, .tF2Cxc, [data-snc]")) continue;
        let block = isRelatedProducts
          ? (heading.closest<HTMLElement>(".ULSxyf, .MjjYud") ?? heading.parentElement)
          : heading.parentElement;
        while (block && block !== doc.body &&
          !block.matches("#rcnt, #center_col, #search, #rso")) {
          if (this.relatedModules.has(block) || (this.mode === "custom-answers" && block === this.currentTarget)) break;
          if (block.matches(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`) ||
            block.querySelector(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc], #search, #rso`)) break;
          if (Array.from(block.querySelectorAll<HTMLElement>('h2, [role="heading"][aria-level="2"]')).some((title) =>
            this.isVisible(title) &&
            !RELATED_MENU_HEADING.test(this.cleanHeadingText(title).replace(/\s+/g, " ").trim()))) break;
          let qualifies = isRelatedProducts;
          if (!qualifies) {
            const queries = new Set(Array.from(block.querySelectorAll<HTMLAnchorElement>("a[href]")).flatMap((link) => {
              try {
                const url = new URL(link.href, doc.baseURI);
                const isSearchHost = url.origin === doc.location.origin || /(^|\.)google\.[a-z.]+$/.test(url.hostname);
                const query = url.searchParams.get("q")?.trim();
                return /^https?:$/.test(url.protocol) && isSearchHost && url.pathname === "/search" && query ? [query] : [];
              } catch {
                return [];
              }
            }));
            qualifies = queries.size >= 2;
          }
          if (qualifies && this.isVisible(block) && hasRenderedContent(block)) {
            // Take the wrappers that hold only this module, so no empty shell stays in the results.
            while (block.parentElement && block.parentElement.children.length === 1 &&
              !block.parentElement.matches("#rcnt, #center_col, #search, #rso, #botstuff, #bres, #rhs, #myspace-google-side, body")) {
              block = block.parentElement;
            }
            const candidate = block;
            if (!blocks.some((existing) => existing.contains(candidate))) blocks.push(candidate);
            break;
          }
          block = block.parentElement;
        }
      }
    }
    return blocks;
  }

  /** Tools row dropdowns hold extra sections only when no side column is planned or active. */
  private edgeAllowed(doc: Document): boolean {
    if (this.sectionsPlacement === "edge") return true;
    if (this.sectionsPlacement !== "side") return false;
    if (this.sectionTarget !== null) return this.sectionTarget === "edge";
    return !this.canUseSideColumn(doc);
  }

  /** Google's own side panel when it shows one (a profile), so our sections stack below it. */
  private nativeSidePanel(doc: Document): HTMLElement | null {
    const rhs = this.roleElement(doc, "rightRail");
    if (!rhs || !this.isVisible(rhs)) return null;
    return Array.from(rhs.children).some((child) => !this.sideSections.has(child as HTMLElement) &&
      !child.matches("script, style") && this.isVisible(child as HTMLElement) &&
      Boolean(child.textContent?.trim())) ? rhs : null;
  }

  private hasAiTwoColumnSpace(doc: Document): boolean {
    const width = doc.defaultView?.innerWidth ?? 0;
    if (width > 0 && width < TWO_COLUMN_MIN_VIEWPORT) return false;
    if (this.maximizeContentSpace) return true;
    const rail = this.panes?.overview;
    const win = doc.defaultView;
    if (this.aiOverviewSide === "right" && rail?.isConnected && win && rail.clientWidth > 0) {
      return this.hasReadableRightRail(rail, win);
    }
    return this.hasSideColumnSpace(doc, GEOMETRY_THRESHOLDS.minPaneWidthPx);
  }

  private hasReadableRightRail(rail: HTMLElement, win: Window): boolean {
    const style = win.getComputedStyle(rail);
    const padding = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
    return rail.clientWidth - padding >= RAIL_MIN_TEXT_WIDTH_PX;
  }

  private canUseSideColumn(doc: Document): boolean {
    if (this.nativeSidePanel(doc)) return false;
    return this.hasSideColumnSpace(doc, SIDE_COLUMN_MIN_WIDTH_PX);
  }

  private hasSideColumnSpace(doc: Document, minWidthPx: number): boolean {
    const width = doc.defaultView?.innerWidth ?? 0;
    if (width > 0 && width < TWO_COLUMN_MIN_VIEWPORT) return false;
    if (this.nativeSidePanel(doc)) return true;
    const centerCol = this.roleElement(doc, "centerColumn");
    const rcnt = this.roleElement(doc, "resultsGrid") ?? centerCol?.parentElement ?? null;
    const rcntStyle = rcnt ? doc.defaultView?.getComputedStyle(rcnt) : undefined;
    if (rcnt && centerCol && rcntStyle?.display === "grid" && this.layoutParent(centerCol) === rcnt) {
      // On Google's page grid #center_col can span the full width, so measure the tracks the
      // column takes (the rail's grid lines) rather than the space beside the results.
      const plan = this.resolveColumnPlan(rcnt, centerCol);
      if (!plan) return false;
      return plan.railPx === null || plan.railPx >= minWidthPx; // Unresolved tracks: nothing to refuse on.
    }
    // 652px results + 36px gutter + column + 24px outer margin. Measure beside the pane on the
    // left: once the overview is placed on the left, the results sit in the right column and the
    // space beside them is not the space the layout needs (the monitor would re-plan forever).
    const leftPane = this.transformed ? this.leftOverviewPane : null;
    const results = (leftPane?.isConnected ? leftPane : null) ?? centerCol ?? this.roleElement(doc, "resultsList");
    const right = results?.getBoundingClientRect().right ?? 0;
    return !(width > 0 && right > 0 && width - right - 36 - 24 < minWidthPx);
  }

  private findQuestionBlocks(doc: Document): HTMLElement[] {
    const rso = this.roleElement(doc, "resultsList");
    if (!rso || !this.edgeAllowed(doc) || !canPlaceGoogleToolbar(doc)) return [];
    const blocks: HTMLElement[] = [];
    for (const heading of rso.querySelectorAll<HTMLElement>('h2, h3, [role="heading"]')) {
      if (!/^people\s+also\s+ask$/i.test((heading.textContent || "").replace(/\s+/g, " ").trim()) ||
        heading.closest(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`)) continue;
      const block = heading.closest<HTMLElement>(".ULSxyf, .MjjYud");
      if (!block || block === rso || block.matches(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`) ||
        block.querySelector(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`) ||
        this.isSearchSuggestion(block) || !this.isVisible(block) || !hasRenderedContent(block)) continue;
      // A shared wrapper containing another module is ambiguous; preserve it intact.
      if (Array.from(block.querySelectorAll<HTMLElement>('h2, [role="heading"][aria-level="2"]')).some((title) =>
        this.isVisible(title) && !/^people\s+also\s+ask$/i.test((title.textContent || "").replace(/\s+/g, " ").trim()))) continue;
      if (!blocks.includes(block)) blocks.push(block);
    }
    return blocks;
  }

  private findFallbackModules(doc: Document): HTMLElement[] {
    const relatedSearches = this.relatedSearchesPopup && canPlaceGoogleToolbar(doc) ? this.findRelatedSearchBlocks(doc) : [];
    return [...relatedSearches, ...this.findQuestionBlocks(doc).filter((block) =>
      !relatedSearches.some((related) => related.contains(block) || block.contains(related)),
    )];
  }

  private isPeopleAlsoAsk(block: HTMLElement): boolean {
    return Array.from(block.querySelectorAll('h2, h3, [role="heading"]')).some(
      (heading) => /^people\s+also\s+ask$/i.test((heading.textContent || "").trim()),
    );
  }

  /** Related searches are a list of links, so they take a Tools row dropdown before "Any time" when enabled. */
  private moveRelatedSearches(doc: Document): void {
    if (!this.relatedSearchesPopup || !canPlaceGoogleToolbar(doc)) return;
    for (const block of this.findRelatedSearchBlocks(doc)) {
      if (interactionBlocksMove(doc, [block]) || this.ledger.wouldMoveProtected(block)) continue;
      this.relatedModules.add(block);
      // Placed in the side column while the Tools row had no room: the dropdown takes it over.
      if (this.sideSections.delete(block)) this.ledger.setAttribute(block, "data-myspace-side-section", null);
      if (!this.relatedEdgePanel) {
        this.relatedEdgePanel = new GoogleEdgePanel(doc, "myspace-google-related", "Related searches", "Related searches", 30);
        this.ledger.recordCreatedElement(this.relatedEdgePanel.host);
      }
      this.ledger.relocate(block, this.relatedEdgePanel.panel);
    }
  }

  private movePeopleAlsoAsk(doc: Document): void {
    if (!this.edgeAllowed(doc)) return;
    for (const block of this.findQuestionBlocks(doc)) {
      // Move the native module so question handlers survive; the ledger restores its exact position.
      if (interactionBlocksMove(doc, [block]) || this.ledger.wouldMoveProtected(block)) continue;
      this.questionModules.add(block);
      this.ledger.setStyle(block, "width", "100%", "important");
      this.ledger.setStyle(block, "max-width", "100%", "important");
      this.ledger.setStyle(block, "box-sizing", "border-box", "important");
      this.ledger.relocate(block, this.getPeopleAlsoAskPanel(doc));
    }
  }

  private getPeopleAlsoAskPanel(doc: Document): HTMLElement {
    if (!this.questionEdgePanel) {
      this.questionEdgePanel = new GoogleEdgePanel(doc, "myspace-google-paa", "People also ask", "People also ask", 10);
      this.ledger.recordCreatedElement(this.questionEdgePanel.host);
    }
    return this.questionEdgePanel.panel;
  }

  // Identifies Google search suggestions, corrections, and spell-check banners
  // such as "These are results for ...", "Search instead for ...", "Showing results for ...", etc.
  private isSearchSuggestion(element: Element): boolean {
    const doc = element.ownerDocument;
    if (
      element === doc.body ||
      element === doc.documentElement ||
      element.id === "rcnt" ||
      element.id === "center_col" ||
      element.id === "search" ||
      element.id === "rso"
    ) {
      return false;
    }

    // Never classify an element that is or contains an AI Overview or organic web result as a search suggestion
    if (
      element.id === "Odp5De" ||
      element.id === "eKIzJc" ||
      element.id === "ai-overview-block" ||
      element.classList.contains("ai-overview-container") ||
      element.classList.contains("hdzaWe") ||
      element.getAttribute("data-attrid") === "AIOverview" ||
      Boolean(element.closest("#eKIzJc, #ai-overview-block, .ai-overview-container, .hdzaWe, [data-attrid='AIOverview']")) ||
      Boolean(element.querySelector(GOOGLE_WEB_RESULT)) ||
      Boolean(
        element.querySelector(
          "#Odp5De, #eKIzJc, #ai-overview-block, .ai-overview-container, .hdzaWe, [data-attrid='AIOverview']",
        ),
      )
    ) {
      return false;
    }

    if (
      element.id === "topstuff" ||
      element.id === "taw" ||
      element.classList.contains("spell") ||
      element.classList.contains("spell_orig") ||
      Boolean(element.closest("#topstuff, #taw, .spell, .spell_orig"))
    ) {
      return true;
    }

    const aria = (element.getAttribute("aria-label") || "").toLowerCase();
    const text = (element.textContent || "").toLowerCase();
    const combined = `${aria} ${text}`;

    return (
      combined.includes("these are results for") ||
      combined.includes("search instead for") ||
      combined.includes("showing results for") ||
      combined.includes("did you mean") ||
      combined.includes("including results for") ||
      combined.includes("aren't many great matches")
    );
  }

  // Finds search suggestion elements nested inside an ancestor container (e.g. aiUnit or target)
  private findSearchSuggestionElements(root: HTMLElement): HTMLElement[] {
    const found: HTMLElement[] = [];
    const candidates = Array.from(
      root.querySelectorAll<HTMLElement>(
        '#topstuff, #taw, .spell, .spell_orig, [data-async-context*="spell"], div, p, span, a',
      ),
    );

    for (const candidate of candidates) {
      // Skip anything inside the actual AI overview or answers (except when root itself is #Odp5De wrapping #taw)
      const aiAncestor = candidate.closest(
        "#eKIzJc, #ai-overview-block, .ai-overview-container, .hdzaWe, [data-attrid='AIOverview'], [data-component='uni-ai-generated-summary']",
      ) ?? (root.id !== "Odp5De" ? candidate.closest("#Odp5De") : null);
      if (aiAncestor && aiAncestor !== root) {
        continue;
      }

      if (this.isSearchSuggestion(candidate)) {
        // Find the outermost container within root that only encompasses suggestions
        let container: HTMLElement = candidate;
        while (
          container.parentElement &&
          container.parentElement !== root &&
          !container.parentElement.querySelector(
            "#Odp5De, #ai-overview-block, .ai-overview-container, .hdzaWe, [data-attrid='AIOverview']",
          ) &&
          this.isSearchSuggestion(container.parentElement)
        ) {
          container = container.parentElement;
        }

        const existingIdx = found.findIndex(
          (el) => el.contains(container) || container.contains(el),
        );
        if (existingIdx === -1) {
          found.push(container);
        } else if (container.contains(found[existingIdx]!)) {
          found[existingIdx] = container;
        }
      }
    }

    return found;
  }

  private isContainedOrContains(node: HTMLElement, list: HTMLElement[]): boolean {
    return list.some((item) => item.contains(node) || node.contains(item));
  }

  private deduplicateRoots(roots: HTMLElement[]): HTMLElement[] {
    const deduplicated: HTMLElement[] = [];
    for (const root of roots) {
      const idx = deduplicated.findIndex(
        (existing) => existing.contains(root) || root.contains(existing),
      );
      if (idx === -1) {
        deduplicated.push(root);
      } else {
        const existing = deduplicated[idx]!;
        const outer = existing.contains(root) ? existing : root;
        const inner = existing.contains(root) ? root : existing;
        // Keep the complete AI Overview component together with its follow-up bar and Wiz controller,
        // unless the outer container mixes in unrelated search result modules.
        deduplicated[idx] = this.containsOtherResults(outer, inner) ? inner : outer;
      }
    }
    return deduplicated;
  }
}
