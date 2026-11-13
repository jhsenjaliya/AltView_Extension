import type { AdapterProbeResult, SiteAdapter, UserPreferences } from "../../shared/types";
import { TransactionLedger } from "./transaction-ledger";
import { GoogleEdgePanel } from "./google-edge-panel";
import { attachGoogleToolbarControl, canPlaceGoogleToolbar } from "./google-search-toolbar";

// How long to wait for Google to react to our single "Show more" click before
// giving up and leaving the native control for the user to click.
const EXPAND_VERIFY_WINDOW_MS = 3000;

// How long to watch for an AI Overview to expand. The click waits until the answer has rendered
// (see isReadyToExpand), and Google can take several seconds to start streaming it.
const SHOW_MORE_WATCH_MS = 20000;

// Google's AI answer expander ("Show more AI Overview"), present whether or not the answer has a
// visible "AI Overview" title.
const GOOGLE_AI_ANSWER_EXPANDER =
  '[jsname="rPRdsc"], [aria-label*="AI Overview" i][role="button"], [jsaction*="OiPALb"]';

// Controls that expand the overview itself. Other buttons inside it, such as the sources panel's
// "Show less related results", say nothing about whether the overview is expanded.
const OVERVIEW_EXPANDER_CONTROLS = `${GOOGLE_AI_ANSWER_EXPANDER}, .in7vHe, .niO4u, .show-more-toggle, [id*="show-more"]`;

// Google's clamp around the collapsed answer; "Show more" lifts its max-height.
const GOOGLE_ANSWER_CLAMP = ".h7Tj7e";

const GOOGLE_WEB_RESULT = ".tF2Cxc, [data-snc]";
const AI_OVERVIEW_TITLE = /^[✨✦✧]?\s*ai\s+overview(?:\s*[✨✦✧])?$/i;
const GOOGLE_AI_CONTENT = '#Odp5De, #ai-overview-block, .ai-overview-container, .hdzaWe, [data-attrid="AIOverview"], [data-component="uni-ai-generated-summary"]';
const TWO_COLUMN_MIN_VIEWPORT = 1100;

// Whitespace padding separating left content pane and right rail content from the dividing line
const PANE_WHITESPACE_PADDING = "40px";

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

// Widest the rail's text grows when centering; past it, extra viewport width becomes equal side margins.
const RAIL_MAX_TEXT_WIDTH_PX = 760;

// Narrowest the rail's text may get to make room for the logo; below it the page stays uncentered.
const RAIL_MIN_TEXT_WIDTH_PX = 320;

// Maximum width for the AI Overview pane on the left, increased to provide a spacious reading layout
const AI_OVERVIEW_MAX_TEXT_WIDTH_PX = 720;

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

export class GoogleSearchAdapter implements SiteAdapter {
  readonly id = "google-search-ai-overview";
  readonly version = 1;
  private readonly ledger = new TransactionLedger();
  private transformed = false;
  private currentTarget: HTMLElement | null = null;
  private showMoreTimeout: ReturnType<typeof setTimeout> | null = null;
  private showMoreInterval: ReturnType<typeof setInterval> | null = null;
  private showMoreObserver: MutationObserver | null = null;
  private hasExpanded = false;
  private watcherTerminated = false;
  // Set once the "Show more" click has been dispatched for the current overview.
  // Google's control is a toggle, so we click at most once per overview.
  private clickedAt: number | null = null;
  private lastClickedTarget: HTMLElement | null = null;
  private lastClickedHost: HTMLElement | null = null;
  // What the right rail currently holds: the AI Overview, or Google's custom answer blocks
  private mode: "ai-overview" | "custom-answers" | null = null;
  // Page grids shifted to center the layout, with their own inline grid-template-columns
  private centeredGrids = new Map<HTMLElement, { value: string; priority: string }>();
  // Removes the resize listener that recenters the page: Google's grid depends on the viewport width
  private detachRecenterListener: (() => void) | null = null;
  private questionEdgePanel: GoogleEdgePanel | null = null;
  private readonly questionModules = new Set<HTMLElement>();
  private relatedEdgePanel: GoogleEdgePanel | null = null;
  private readonly relatedModules = new Set<HTMLElement>();
  private timeFilterHost: HTMLElement | null = null;
  private resultModulesObserver: MutationObserver | null = null;
  private videoEdgePanel: GoogleEdgePanel | null = null;
  private readonly videoModules = new Set<HTMLElement>();
  private videosPlacement: "edge" | "results" = "edge";
  private questionsPlacement: "edge" | "results" = "edge";
  private relatedPlacement: UserPreferences["googleSearchRelatedSearchesPlacement"] = "edge";
  private hideSourceCards = true;
  private resultDensity: "native" | "compact" = "compact";
  private detachTimeFilterListener: (() => void) | null = null;
  private auxiliaryHost: HTMLElement | null = null;
  private readonly auxiliaryModules = new Set<HTMLElement>();
  private detachAuxiliaryLayout: (() => void) | null = null;

  constructor(private aiOverviewSide: "left" | "right" = "left") {}

  configure(prefs: UserPreferences): void {
    const side = prefs.googleSearchAiOverviewSide === "right" ? "right" : "left";
    const videos = prefs.googleSearchVideosPlacement === "results" ? "results" : "edge";
    const questions = prefs.googleSearchPeopleAlsoAskPlacement === "results" ? "results" : "edge";
    const related = prefs.googleSearchRelatedSearchesPlacement === "results" || prefs.googleSearchRelatedSearchesPlacement === "right-when-available" ? prefs.googleSearchRelatedSearchesPlacement : "edge";
    const hideSources = prefs.googleSearchHideAiSourceCards !== false;
    const density = prefs.googleSearchResultDensity === "native" ? "native" : "compact";
    if (side !== this.aiOverviewSide || videos !== this.videosPlacement ||
      questions !== this.questionsPlacement || related !== this.relatedPlacement || hideSources !== this.hideSourceCards || density !== this.resultDensity) {
      this.restore();
      this.aiOverviewSide = side;
      this.videosPlacement = videos;
      this.questionsPlacement = questions;
      this.relatedPlacement = related;
      this.hideSourceCards = hideSources;
      this.resultDensity = density;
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

    // Allow test fixture server routes
    const isFixture =
      (host === "127.0.0.1" || host === "localhost") &&
      url.pathname.includes("google-search");

    // Specialist tabs have their own full-page layouts; only the All route is supported.
    const udm = url.searchParams?.get("udm");
    if ((udm && udm !== "0") || url.searchParams.get("tbm")) {
      return false;
    }

    return (isGoogle && isSearchPath) || isFixture;
  }

  probe(doc: Document): AdapterProbeResult {
    const win = doc.defaultView;
    if (doc.documentElement.dir === "rtl" || win?.getComputedStyle(doc.documentElement).direction === "rtl" ||
      (win && win.innerWidth > 0 && win.innerWidth < 1000)) {
      return { status: "ineligible", reason: "destination-unsafe" };
    }
    // Check if the current page has transitioned into AI Mode via SPA navigation
    const activeTab = doc.querySelector(
      '[role="tab"][aria-selected="true"], [role="link"][aria-current="page"], .n6jPcf, .q3y1kd',
    );
    if (activeTab && /ai\s+mode/i.test(activeTab.textContent || "")) {
      return { status: "ineligible", reason: "route-mismatch" };
    }

    // If transformed previously, check whether currentTarget is still valid and connected
    if (this.transformed && this.currentTarget) {
      const stillPlaced = doc.contains(this.currentTarget) &&
        (this.mode !== "ai-overview" || this.isValidAiOverview(this.currentTarget));
      // An AI Overview that streams in after custom answers were placed takes over the rail
      const aiOverviewArrived =
        stillPlaced &&
        this.mode === "custom-answers" &&
        this.findAiOverviewContainers(doc).length > 0;
      const relatedSearchesArrived = stillPlaced && this.mode === "custom-answers" && this.relatedPlacement === "right-when-available" && this.canUseAuxiliaryColumn(doc) &&
        this.findRelatedSearchBlocks(doc).length > 0;
      const auxiliaryUnsafe = this.auxiliaryHost && !this.canUseAuxiliaryColumn(doc);
      if (stillPlaced && !aiOverviewArrived && !relatedSearchesArrived && !auxiliaryUnsafe) {
        this.movePeopleAlsoAsk(doc);
        this.moveRelatedSearches(doc);
        this.attachTimeFilter(doc);
        return { status: "eligible", reason: "transformed", target: this.currentTarget };
      }
      // Restore the previous layout before a new fallback or AI Overview takes over.
      const removedTarget = doc.contains(this.currentTarget) ? null : this.currentTarget;
      this.resultModulesObserver?.disconnect();
      this.resultModulesObserver = null;
      this.stopShowMoreWatcher();
      this.stopCentering();
      this.detachTimeFilterListener?.();
      this.detachTimeFilterListener = null;
      this.timeFilterHost = null;
      this.questionEdgePanel?.close();
      this.resetExpansionState();
      this.transformed = false;
      this.currentTarget = null;
      this.mode = null;
      this.restoreContent();
      removedTarget?.remove();
    }

    // Without AI, extract only supported modules. Unknown content keeps its native position.
    let candidates = this.findAiOverviewContainers(doc);
    if (candidates.length && win && win.innerWidth < TWO_COLUMN_MIN_VIEWPORT) {
      return { status: "ineligible", reason: "destination-unsafe" };
    }
    let targets: HTMLElement[] | undefined;
    if (candidates.length === 0) {
      const customAnswers = this.findFallbackModules(doc);
      const results = doc.getElementById("rso");
      if (!customAnswers.length && results && this.shouldExtractVideos(doc)) customAnswers.push(...this.findVideoBlocks(results));
      if (customAnswers.length === 0) {
        return { status: "ineligible", reason: "target-missing" };
      }
      candidates = [customAnswers[0]!];
      targets = customAnswers;
    }

    // Disambiguate if multiple candidates were found
    if (candidates.length > 1) {
      // Priority: Element with ID #Odp5De or containing #Odp5De takes precedence
      const odp5deCandidate = candidates.find(
        (c) => c.id === "Odp5De" || Boolean(c.querySelector("#Odp5De")),
      );
      if (odp5deCandidate) {
        candidates = [odp5deCandidate];
      }
    }

    if (candidates.length > 1) {
      return { status: "ambiguous", reason: "target-ambiguous" };
    }

    const target = candidates[0]!;

    // 2. Verify ordinary search results or main layout containers exist
    const hasSearchResults = Boolean(
      doc.getElementById("search") ||
        doc.getElementById("rso") ||
        doc.querySelector("#center_col .g") ||
        doc.querySelector(".g") ||
        doc.getElementById("center_col") ||
        doc.getElementById("rcnt"),
    );

    if (!hasSearchResults) {
      return { status: "ineligible", reason: "destination-unsafe" };
    }

    // 3. Verify safe right-rail width (FR-029, SC-015): Google two-column requires standard desktop width
    return {
      status: "eligible",
      reason: "transformed",
      target,
      targets,
    };
  }

  apply(doc: Document, probeResult: AdapterProbeResult): boolean {
    const target = probeResult.target;
    if (!target || !target.parentElement) {
      return false;
    }
    // Explicitly recognized fallback modules: related searches in the rail, Questions at the edge.
    const customAnswers = probeResult.targets?.length ? probeResult.targets : null;

    try {
      if (customAnswers) return this.applyFallback(doc, customAnswers);
      this.moveRelatedSearches(doc);
      // 1. Find main container (#rcnt) and center column (#center_col)
      const centerCol = doc.getElementById("center_col") ?? target.closest("#center_col");
      const rcnt =
        doc.getElementById("rcnt") ??
        centerCol?.parentElement ??
        target.closest("#rcnt") ??
        doc.body;

      const win = doc.defaultView ?? (typeof window !== "undefined" ? window : null);
      const computedDisplay =
        win && typeof win.getComputedStyle === "function"
          ? win.getComputedStyle(rcnt)?.display
          : "";
      const isGrid = computedDisplay === "grid";
      const isFlex = computedDisplay === "flex" || computedDisplay === "inline-flex";

      // Allow main results container to leverage available viewport width
      if (rcnt && rcnt !== doc.body) {
        this.ledger.recordStyle(rcnt);
        rcnt.setAttribute("data-myspace-managed", "true");
        rcnt.style.setProperty("width", "100%", "important");
        rcnt.style.setProperty("max-width", "100%", "important");
        rcnt.style.setProperty("box-sizing", "border-box", "important");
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
        !customAnswers &&
        this.layoutParent(aiUnit) === rcnt &&
        aiUnit !== centerCol &&
        aiUnit.id !== "rhs";

      // Hide conflicting right-side divs (Knowledge Panels, ads) in #rhs. Custom answers share the
      // rail with them instead: a knowledge panel is itself a custom answer.
      const existingRhs = doc.getElementById("rhs");
      if (existingRhs && !customAnswers) {
        const children = Array.from(existingRhs.children) as HTMLElement[];
        for (const child of children) {
          const imageModule = Array.from(child.querySelectorAll('h2, [role="heading"]')).some((heading) => /^images$/i.test((heading.textContent || "").trim()));
          if (centerCol && imageModule && !child.contains(target) && !aiUnit.contains(child)) {
            this.ledger.recordNodeRelocation(child);
            centerCol.appendChild(child);
            continue;
          }
          if (!child.classList.contains("myspace-ai-rail") &&
            child !== target && !child.contains(target) && !aiUnit.contains(child)) {
            this.ledger.recordHiddenElement(child);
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
          this.ledger.recordNodeRelocation(suggestion);
          this.ledger.recordStyle(suggestion);
          suggestion.setAttribute("data-myspace-managed", "true");
          suggestion.style.setProperty("width", "100%", "important");
          suggestion.style.setProperty("box-sizing", "border-box", "important");
          suggestion.style.setProperty("display", "block", "important");
          suggestion.style.setProperty("margin-bottom", "16px", "important");
          centerCol.insertBefore(suggestion, insertionPoint);
        }
      }

      if (isDirectRcntChild) {
        // Case A: Modern Google Search (aiUnit is a direct child of #rcnt, e.g. .bzXtMb holding SafeSearch + AI Overview)
        const paneRow = String(this.paneRow(rcnt, centerCol, aiUnit));
        // Left Column: #center_col (Organic Search Results remain in primary position)
        if (centerCol) {
          this.ledger.recordStyle(centerCol);
          centerCol.setAttribute("data-myspace-managed", "true");
          centerCol.style.setProperty("display", "block", "important");
          centerCol.style.setProperty("visibility", "visible", "important");
          centerCol.style.setProperty("opacity", "1", "important");
          centerCol.style.setProperty("grid-column", "2 / span 12", "important");
          centerCol.style.setProperty("grid-row", paneRow, "important");
          centerCol.style.setProperty("align-self", "start", "important");
          centerCol.style.setProperty("float", "left", "important");
          centerCol.style.setProperty("width", isGrid ? "100%" : "652px", "important");
          centerCol.style.setProperty("max-width", "652px", "important");
          if (isFlex) {
            centerCol.style.setProperty("flex", "0 0 652px", "important");
          }
          centerCol.style.setProperty("padding-right", PANE_WHITESPACE_PADDING, "important");
          centerCol.style.setProperty("box-sizing", "border-box", "important");
          centerCol.style.setProperty("position", "relative", "important");
          centerCol.style.setProperty("clear", "none", "important");
        }

        // Right Column: aiUnit (AI Overview relocated to right rail)
        this.ledger.recordStyle(aiUnit);
        aiUnit.setAttribute("data-myspace-managed", "true");
        aiUnit.style.setProperty("display", "block", "important");
        aiUnit.style.setProperty("visibility", "visible", "important");
        aiUnit.style.setProperty("opacity", "1", "important");
        aiUnit.style.setProperty("grid-column", "14 / -1", "important");
        aiUnit.style.setProperty("grid-row", paneRow, "important");
        aiUnit.style.setProperty("align-self", "start", "important");
        aiUnit.style.setProperty("float", "left", "important");
        aiUnit.style.setProperty("margin-left", isGrid ? "0px" : "20px", "important");
        if (isFlex) {
          aiUnit.style.setProperty("flex", "1 1 auto", "important");
          aiUnit.style.setProperty("min-width", "360px", "important");
          aiUnit.style.setProperty("width", "auto", "important");
        } else if (isGrid) {
          aiUnit.style.setProperty("width", "100%", "important");
        } else {
          aiUnit.style.setProperty("width", "calc(100% - 688px)", "important");
          aiUnit.style.setProperty("min-width", "360px", "important");
        }
        aiUnit.style.removeProperty("max-width");
        aiUnit.style.setProperty("max-width", "none", "important");
        aiUnit.style.setProperty("border-left", "none", "important");
        aiUnit.style.setProperty(
          "background-image",
          `linear-gradient(to bottom, transparent, ${dividerColor} 8%, ${dividerColor} 92%, transparent)`,
          "important"
        );
        aiUnit.style.setProperty("background-repeat", "no-repeat", "important");
        aiUnit.style.setProperty("background-position", "0px 16px", "important");
        aiUnit.style.setProperty("background-size", `1px ${sepHeight}px`, "important");
        aiUnit.style.setProperty("padding-left", PANE_WHITESPACE_PADDING, "important");
        aiUnit.style.setProperty("padding-right", RIGHT_EDGE_WHITESPACE_PADDING, "important");
        aiUnit.style.setProperty("box-sizing", "border-box", "important");
        aiUnit.style.setProperty("position", "relative", "important");
        aiUnit.style.setProperty("clear", "none", "important");
      } else {
        // Case B: Fixture / Inside #center_col Layout
        // AI Overview is inside centerCol. We relocate AI Overview to #rhs on the right and keep organic search results on the left.
        let rhs = doc.getElementById("rhs");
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

        // Relocate the AI Overview (or every custom answer block, keeping page order) to the top of #rhs
        const railAnchor = rhs.firstChild;
        for (const node of customAnswers ?? [target]) {
          if (customAnswers && this.isPeopleAlsoAsk(node)) {
            continue;
          }
          this.ledger.recordNodeRelocation(node);
          this.ledger.recordStyle(node);
          node.setAttribute("data-myspace-managed", "true");
          node.style.setProperty("width", "100%", "important");
          node.style.setProperty("box-sizing", "border-box", "important");
          rhs.insertBefore(node, railAnchor);
        }
        const paneRow = String(this.paneRow(rcnt, centerCol, rhs));

        // Left Column: #center_col (organic search results)
        if (centerCol) {
          this.ledger.recordStyle(centerCol);
          centerCol.setAttribute("data-myspace-managed", "true");
          centerCol.style.setProperty("display", "block", "important");
          centerCol.style.setProperty("visibility", "visible", "important");
          centerCol.style.setProperty("opacity", "1", "important");
          centerCol.style.setProperty("grid-column", "2 / span 12", "important");
          centerCol.style.setProperty("grid-row", paneRow, "important");
          centerCol.style.setProperty("align-self", "start", "important");
          centerCol.style.setProperty("float", "left", "important");
          centerCol.style.setProperty("width", isGrid ? "100%" : "652px", "important");
          centerCol.style.setProperty("max-width", "652px", "important");
          if (isFlex) {
            centerCol.style.setProperty("flex", "0 0 652px", "important");
          }
          centerCol.style.setProperty("padding-right", PANE_WHITESPACE_PADDING, "important");
          centerCol.style.setProperty("box-sizing", "border-box", "important");
        }

        // Right Column: #rhs (containing the AI Overview)
        this.ledger.recordStyle(rhs);
        rhs.setAttribute("data-myspace-managed", "true");
        rhs.style.setProperty("display", "block", "important");
        rhs.style.setProperty("visibility", "visible", "important");
        rhs.style.setProperty("opacity", "1", "important");
        rhs.style.setProperty("grid-column", "14 / -1", "important");
        rhs.style.gridRow = paneRow;
        rhs.style.alignSelf = "start";
        rhs.style.float = "left";
        rhs.style.marginLeft = isGrid ? "0px" : "36px";
        if (isFlex) {
          rhs.style.setProperty("flex", "1 1 auto", "important");
          rhs.style.setProperty("min-width", "360px", "important");
          rhs.style.setProperty("width", "auto", "important");
        } else if (isGrid) {
          rhs.style.setProperty("width", "100%", "important");
        } else {
          rhs.style.setProperty("width", "calc(100% - 688px)", "important");
          rhs.style.setProperty("min-width", "360px", "important");
        }
        rhs.style.removeProperty("max-width");
        rhs.style.setProperty("max-width", "none", "important");
        rhs.style.setProperty("border-left", "none", "important");
        rhs.style.setProperty(
          "background-image",
          `linear-gradient(to bottom, transparent, ${dividerColor} 8%, ${dividerColor} 92%, transparent)`,
          "important"
        );
        rhs.style.setProperty("background-repeat", "no-repeat", "important");
        rhs.style.setProperty("background-position", "0px 16px", "important");
        rhs.style.setProperty("background-size", `1px ${sepHeight}px`, "important");
        rhs.style.setProperty("padding-left", PANE_WHITESPACE_PADDING, "important");
        rhs.style.setProperty("padding-right", RIGHT_EDGE_WHITESPACE_PADDING, "important");
        rhs.style.setProperty("box-sizing", "border-box", "important");
        rhs.style.position = "relative";
        rhs.style.clear = "none";
      }

      // Restrict internal sub-grid widths so that Google's 20-column grid does not overflow horizontally.
      const railHost = isDirectRcntChild ? aiUnit : (doc.getElementById("rhs") ?? target);
      if (mixedUnit && centerCol && !mixedUnit.contains(centerCol)) {
        // Keep independent native modules with results, not inside the relocated AI pane.
        this.ledger.recordNodeRelocation(mixedUnit);
        this.ledger.recordStyle(mixedUnit);
        mixedUnit.style.setProperty("width", "100%", "important");
        mixedUnit.style.setProperty("max-width", "100%", "important");
        const before = Boolean(mixedUnit.compareDocumentPosition(centerCol) & 4);
        centerCol.insertBefore(mixedUnit, before ? centerCol.firstChild : null);
      }
      const overviewOnLeft = !customAnswers && this.aiOverviewSide === "left" && centerCol;
      if (overviewOnLeft) {
        this.placeOverviewOnLeft(rcnt, centerCol, railHost, isGrid, isFlex);
      }
      if (isFlex && centerCol) {
        centerCol.style.setProperty("order", overviewOnLeft ? "1" : "0", "important");
        railHost.style.setProperty("order", overviewOnLeft ? "0" : "1", "important");
      }
      this.movePeopleAlsoAsk(doc);
      const wideSubs = railHost.querySelectorAll<HTMLElement>(".Kevs9, .SePcAf, .YNk70c, .SLPe5b");
      for (const sub of Array.from(wideSubs)) {
        this.ledger.recordStyle(sub);
        sub.setAttribute("data-myspace-managed", "true");
        sub.style.setProperty("max-width", "100%", "important");
        sub.style.setProperty("box-sizing", "border-box", "important");
        if (sub.classList.contains("YNk70c")) {
          sub.style.setProperty("display", "block", "important");
        }
      }

      // Allow follow-up containers ("Ask anything") to expand across the full width of the card
      const followUpBars = railHost.querySelectorAll<HTMLElement>(".lACQkd, .lACQkd > div");
      for (const bar of Array.from(followUpBars)) {
        this.ledger.recordStyle(bar);
        bar.setAttribute("data-myspace-managed", "true");
        bar.style.setProperty("max-width", "100%", "important");
      }

      this.mode = customAnswers ? "custom-answers" : "ai-overview";

      // Center the two panes, moving Google's header with them
      if (isGrid && centerCol && this.layoutParent(centerCol) === rcnt && this.layoutParent(railHost) === rcnt && win) {
        this.stopCentering();
        const recenter = () => this.centerLayout(
          doc, rcnt, overviewOnLeft ? railHost : centerCol, overviewOnLeft ? centerCol : railHost,
        );
        recenter();
        win.addEventListener("resize", recenter, { passive: true });
        this.detachRecenterListener = () => win.removeEventListener("resize", recenter);
      }

      // Start the watcher for Google's native AI Overview "Show more" button
      if (!customAnswers) {
        const overviewContainer = isDirectRcntChild ? aiUnit : (target.parentElement ?? target);
        this.startShowMoreWatcher(target, overviewContainer, doc);
      }

      // Never leave an empty column while reporting a successful AI layout.
      if (!customAnswers && !this.isValidAiOverview(target)) {
        this.restore();
        return false;
      }
      this.transformed = true;
      this.currentTarget = target;
      doc.documentElement.dataset.myspaceAdapterState = "transformed";
      this.attachTimeFilter(doc);
      this.installResultStyles(doc);
      this.startResultModulesWatcher(doc, customAnswers ? null : railHost, doc.getElementById("rso"));
      return true;
    } catch (error) {
      console.warn("[myspace-assistant] Failed to apply Google Search adapter:", error);
      this.restore();
      return false;
    }
  }

  restore(): void {
    this.resultModulesObserver?.disconnect();
    this.resultModulesObserver = null;
    this.questionEdgePanel?.close();
    this.stopShowMoreWatcher();
    this.stopCentering();
    this.detachTimeFilterListener?.();
    this.detachTimeFilterListener = null;
    this.timeFilterHost = null;
    this.resetExpansionState();
    if (!this.transformed && !this.ledger.isActive()) {
      return;
    }

    this.restoreContent();
    this.transformed = false;
    this.currentTarget = null;
    this.mode = null;
    this.questionEdgePanel = null;
    if (typeof document !== "undefined") {
      document.documentElement.dataset.myspaceAdapterState = "restored";
      delete document.documentElement.dataset.myspaceAiOverviewExpanded;
      const managedElements = document.querySelectorAll("[data-myspace-managed]");
      for (const el of Array.from(managedElements)) {
        el.removeAttribute("data-myspace-managed");
      }
    }
  }

  isTransformed(): boolean {
    return this.transformed;
  }

  private applyFallback(doc: Document, modules: HTMLElement[]): boolean {
    const right = this.relatedPlacement === "right-when-available" ? modules.filter((node) => this.isRelatedSearches(node)) : [];
    if (right.length && !this.canUseAuxiliaryColumn(doc)) return false;
    this.movePeopleAlsoAsk(doc);
    this.moveRelatedSearches(doc);
    if (right.length) {
      const aside = doc.createElement("aside");
      aside.id = "myspace-google-fallback";
      aside.setAttribute("data-myspace-managed", "true");
      aside.setAttribute("aria-label", "Related searches");
      aside.style.cssText = "position:absolute;box-sizing:border-box;";
      this.ledger.recordCreatedElement(aside);
      doc.body.appendChild(aside);
      this.auxiliaryHost = aside;
      for (const module of right) {
        this.ledger.recordNodeRelocation(module);
        this.auxiliaryModules.add(module);
        aside.appendChild(module);
      }
      const win = doc.defaultView;
      const column = doc.getElementById("center_col") ?? doc.getElementById("rso");
      const position = () => {
        const bounds = column?.getBoundingClientRect();
        const parent = aside.offsetParent as HTMLElement | null;
        const isRoot = !parent || parent === doc.documentElement || (parent === doc.body && win?.getComputedStyle(parent).position === "static");
        const origin = parent?.getBoundingClientRect();
        const x = isRoot ? -(win?.scrollX ?? 0) : (origin?.left ?? 0) + (parent?.clientLeft ?? 0) - (parent?.scrollLeft ?? 0);
        const y = isRoot ? -(win?.scrollY ?? 0) : (origin?.top ?? 0) + (parent?.clientTop ?? 0) - (parent?.scrollTop ?? 0);
        const left = bounds?.width ? bounds.right + 36 : 712;
        aside.style.left = `${left - x}px`;
        aside.style.top = `${(bounds?.top ?? 0) - y}px`;
        aside.style.width = `${Math.max(0, Math.min(480, (win?.innerWidth ?? 1440) - left - 24))}px`;
      };
      position();
      win?.addEventListener("resize", position, { passive: true });
      win?.addEventListener("scroll", position, { passive: true });
      const observer = typeof win?.ResizeObserver === "function" ? new win.ResizeObserver(position) : null;
      if (column) observer?.observe(column);
      observer?.observe(doc.body);
      this.detachAuxiliaryLayout = () => {
        observer?.disconnect();
        win?.removeEventListener("resize", position);
        win?.removeEventListener("scroll", position);
      };
    }
    this.startResultModulesWatcher(doc, null, doc.getElementById("rso"));
    this.attachTimeFilter(doc);
    this.transformed = true;
    this.currentTarget = modules[0]!;
    this.mode = "custom-answers";
    doc.documentElement.dataset.myspaceAdapterState = "transformed";
    return true;
  }

  private containsOtherResults(container: HTMLElement, answer: HTMLElement): boolean {
    return Array.from(container.querySelectorAll<HTMLElement>(
      '.g, .tF2Cxc, [data-snc], .ULSxyf, .MjjYud, h1, h2, [role="heading"][aria-level="2"], g-scrolling-carousel',
    )).some((node) => node !== answer && !node.contains(answer) && !answer.contains(node) &&
      !AI_OVERVIEW_TITLE.test((node.textContent || "").trim()));
  }

  private placeOverviewOnLeft(
    rcnt: HTMLElement, results: HTMLElement, overview: HTMLElement, isGrid: boolean, isFlex: boolean,
  ): void {
    // Grid/flex can position existing panes without detaching Google's live AI component.
    if (!isGrid && !isFlex && overview.nextElementSibling !== results) {
      this.ledger.recordNodeRelocation(overview);
      rcnt.insertBefore(overview, results);
    }
    overview.style.setProperty("grid-column", "2 / span 12", "important");
    results.style.setProperty("grid-column", "14 / -1", "important");
    for (const property of ["background-image", "background-repeat", "background-position", "background-size"]) {
      results.style.setProperty(property, overview.style.getPropertyValue(property), "important");
      overview.style.removeProperty(property);
    }
    overview.style.setProperty("margin-left", "0", "important");
    overview.style.setProperty("padding-left", "0", "important");
    results.style.setProperty("padding-left", PANE_WHITESPACE_PADDING, "important");
    // Both columns can shrink at desktop widths without changing native text sizes.
    for (const pane of [overview, results]) {
      pane.style.setProperty("min-width", "0", "important");
      pane.style.setProperty("width", isGrid ? "100%" : "calc(50% - 20px)", "important");
      if (isFlex) pane.style.setProperty("flex", "1 1 0", "important");
    }
    overview.style.setProperty("max-width", `${AI_OVERVIEW_MAX_TEXT_WIDTH_PX}px`, "important");
    results.style.removeProperty("max-width");
    results.style.setProperty("max-width", "none", "important");
    const win = rcnt.ownerDocument.defaultView;
    const frameWidth = rcnt.getBoundingClientRect().width || (win?.innerWidth ?? 0);
    if (frameWidth > 1000) {
      const approxRailLeft = AI_OVERVIEW_MAX_TEXT_WIDTH_PX + 80;
      const availableRightWhitespace = frameWidth - approxRailLeft - 652;
      if (availableRightWhitespace > 0) {
        const extraWidth = Math.round(availableRightWhitespace * 0.5);
        results.style.setProperty("max-width", `${652 + extraWidth}px`, "important");
      }
    }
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

  // Google's page grid keeps a left gutter of up to 260px while the rail runs to the right edge,
  // which pushes the two panes right. Shifting every page-level grid (header, tab bar, results,
  // footer) by the same amount centers the results column and the rail's text, and keeps the
  // logo and search box aligned with the results.
  private centerLayout(doc: Document, rcnt: HTMLElement, centerCol: HTMLElement, rail: HTMLElement): void {
    const win = doc.defaultView;
    if (!win) {
      return;
    }

    // Measure Google's own layout, not a previous pass's
    for (const [grid, original] of this.centeredGrids) {
      grid.style.setProperty("grid-template-columns", original.value, original.priority);
    }
    rail.style.setProperty("padding-right", RIGHT_EDGE_WHITESPACE_PADDING, "important");

    // Right-to-left pages mirror the grid, so the margins below would be measured from the wrong edge
    const rcntStyle = win.getComputedStyle(rcnt);
    const tracks = rcntStyle.direction === "rtl" ? null : parsePxTracks(rcntStyle.gridTemplateColumns);
    if (!tracks || tracks.length < 3) {
      return;
    }

    const frame = rcnt.getBoundingClientRect();
    const resultsLeft = centerCol.getBoundingClientRect().left - frame.left;
    const railBox = rail.getBoundingClientRect();
    const railStyle = win.getComputedStyle(rail);
    const railPaddingRight = Number.parseFloat(railStyle.paddingRight) || 0;
    const railTextLeft = railBox.left - frame.left + (Number.parseFloat(railStyle.paddingLeft) || 0);
    const railTextRight = railBox.right - frame.left - railPaddingRight;
    if (frame.width <= 0 || resultsLeft <= 0 || railTextRight <= railTextLeft) {
      return;
    }
    const rightMargin = frame.width - railTextRight;
    // Results column, pane gutter and divider padding: unchanged by the shift
    const fixedSpan = railTextLeft - resultsLeft;

    const logoBox = doc.querySelector<HTMLElement>(GOOGLE_HEADER_LOGO)?.getBoundingClientRect();
    const logoHang =
      logoBox && logoBox.width > 0 ? Math.max(0, resultsLeft - (logoBox.left - frame.left)) : 0;

    const isOverviewLeft = this.aiOverviewSide === "left" && this.mode === "ai-overview";

    let shift: number;
    let margin: number;
    if (isOverviewLeft) {
      // The right side links are leaving too much space on the right side as a margin.
      // Out of all the white space available on the right side on the page, use 50% of it to widen the links panel.
      const availableRightWhitespace = frame.width - railTextRight;
      if (availableRightWhitespace > 0) {
        const extraWidth = Math.round(availableRightWhitespace * 0.5);
        const currentWidth = railTextRight - railTextLeft;
        const targetWidth = Math.max(652, currentWidth) + extraWidth;
        rail.style.setProperty("max-width", `${targetWidth}px`, "important");
      }
      const keepWidthMargin = (resultsLeft + rightMargin) / 2;
      margin = Math.max(
        keepWidthMargin,
        logoHang + MIN_EDGE_MARGIN_PX,
      );
      shift = resultsLeft - margin;
    } else {
      // Equal margins outside the results column and the rail's text. Splitting the current margins
      // keeps the rail's width; the logo and the rail's maximum width can only widen the margins.
      const keepWidthMargin = (resultsLeft + rightMargin) / 2;
      margin = Math.max(
        keepWidthMargin,
        logoHang + MIN_EDGE_MARGIN_PX,
        (frame.width - fixedSpan - RAIL_MAX_TEXT_WIDTH_PX) / 2,
      );
      if (margin > keepWidthMargin && frame.width - 2 * margin - fixedSpan < RAIL_MIN_TEXT_WIDTH_PX) {
        return;
      }
      shift = resultsLeft - margin;
    }

    // The last track absorbs the shift, so the rail still ends at the viewport edge
    const shifted = (own: number[]): string =>
      [
        `${Math.max(0, own[0]! - shift)}px`,
        ...own.slice(1, -1).map((track) => `${track}px`),
        "minmax(0px, 1fr)",
      ].join(" ");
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
        own && own.length === tracks.length
          ? shifted(own)
          : !own && countGridColumns(template) === tracks.length
            ? shifted(tracks)
            : null;
      if (!next) {
        continue;
      }
      if (!this.centeredGrids.has(grid)) {
        this.ledger.recordStyle(grid);
        grid.setAttribute("data-myspace-managed", "true");
        this.centeredGrids.set(grid, {
          value: grid.style.getPropertyValue("grid-template-columns"),
          priority: grid.style.getPropertyPriority("grid-template-columns"),
        });
      }
      grid.style.setProperty("grid-template-columns", next, "important");
    }
    if (!isOverviewLeft) {
      rail.style.setProperty("padding-right", `${railPaddingRight + margin - rightMargin}px`, "important");
    } else {
      rail.style.setProperty("padding-right", RIGHT_EDGE_WHITESPACE_PADDING, "important");
    }
  }

  private shouldExtractVideos(doc: Document): boolean {
    const query = new URL(doc.location.href).searchParams.get("q") || "";
    return this.videosPlacement === "edge" && canPlaceGoogleToolbar(doc) &&
      !/\b(?:video tutorial|show me (?:a |some )?videos?|videos? of|watch (?:a |the )?video)\b/i.test(query);
  }

  private findVideoBlocks(results: HTMLElement): HTMLElement[] {
    const blocks: HTMLElement[] = [];
    for (const heading of results.querySelectorAll<HTMLElement>('h2, h3, [role="heading"]')) {
      if (!/^videos$/i.test((heading.textContent || "").trim()) ||
        heading.closest(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`)) continue;
      let block = heading.closest<HTMLElement>(".ULSxyf, .MjjYud") ?? heading.parentElement;
      while (block && block !== results && !block.querySelector("img, video") &&
        !Array.from(block.querySelectorAll('h3, [role="heading"][aria-level="3"]')).some((title) => title !== heading)) {
        block = block.parentElement;
      }
      if (!block || block === results || block.matches(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`) ||
        block.querySelector(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`) || !this.isVisible(block)) continue;
      if (!blocks.includes(block)) blocks.push(block);
    }
    return blocks;
  }

  private refreshResultModules(doc: Document, overview: HTMLElement | null, results: HTMLElement | null): void {
    this.moveRelatedSearches(doc);
    if (this.relatedEdgePanel && !Array.from(this.relatedModules).some((block) => doc.contains(block))) {
      this.relatedEdgePanel.destroy();
      this.relatedEdgePanel = null;
    }
    if (overview && this.hideSourceCards) this.hideOverviewSourceCards(overview);
    if (this.questionEdgePanel && !Array.from(this.questionModules).some((block) => doc.contains(block))) {
      this.questionEdgePanel.destroy();
      this.questionEdgePanel = null;
    }
    if (!results || !this.shouldExtractVideos(doc)) return;
    for (const block of this.findVideoBlocks(results)) {
      this.ledger.recordNodeRelocation(block);
      this.videoModules.add(block);
      this.getVideoPanel(doc).panel.appendChild(block);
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

  private restoreContent(): void {
    const removed = [...this.videoModules, ...this.questionModules, ...this.relatedModules, ...this.auxiliaryModules].filter((node) => !node.isConnected);
    this.ledger.restore();
    for (const node of removed) node.remove();
    this.videoEdgePanel?.destroy();
    this.questionEdgePanel?.destroy();
    this.relatedEdgePanel?.destroy();
    this.videoEdgePanel = this.questionEdgePanel = this.relatedEdgePanel = null;
    this.videoModules.clear();
    this.questionModules.clear();
    this.relatedModules.clear();
    this.auxiliaryModules.clear();
    this.auxiliaryHost = null;
  }

  private hideOverviewSourceCards(overview: HTMLElement): void {
    const protectedContent = "#Odp5De, #ai-overview-block, .ai-overview-container, .hdzaWe, .h7Tj7e, input, textarea";
    const hide = (group: HTMLElement): boolean => {
      if (group === overview || group.matches(protectedContent) || group.querySelector(protectedContent)) return false;
      while (group.parentElement && group.parentElement !== overview &&
        group.parentElement.children.length === 1 &&
        group.parentElement.textContent?.trim() === group.textContent?.trim() &&
        !group.parentElement.matches(protectedContent) &&
        !group.parentElement.querySelector(protectedContent)) {
        group = group.parentElement;
      }
      this.ledger.recordStyle(group);
      if (group.style.display !== "none" || group.style.getPropertyPriority("display") !== "important") {
        group.style.setProperty("display", "none", "important");
      }
      return true;
    };
    for (const group of overview.querySelectorAll<HTMLElement>(
      '.ai-sources, [aria-label="Sources"], [aria-label="Related sources"]',
    )) {
      if (!group.matches('a, button, [role="button"]')) hide(group);
    }
    for (const control of overview.querySelectorAll<HTMLElement>('button, [role="button"], a')) {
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
    this.resultModulesObserver?.disconnect();
    const refresh = () => {
      this.refreshResultModules(doc, overview, results);
      for (const panel of [this.videoEdgePanel, this.questionEdgePanel, this.relatedEdgePanel]) {
        if (panel) this.resultModulesObserver?.observe(panel.panel, {
          childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"],
        });
      }
    };
    refresh();
    const Observer = doc.defaultView?.MutationObserver;
    if (!Observer) return;
    this.resultModulesObserver = new Observer(refresh);
    for (const root of new Set([overview, results, this.videoEdgePanel?.panel, this.questionEdgePanel?.panel, this.relatedEdgePanel?.panel])) {
      if (root) this.resultModulesObserver.observe(root, {
        childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"],
      });
    }
  }

  private installResultStyles(doc: Document): void {
    if (this.resultDensity === "native") return;
    const style = doc.createElement("style");
    style.id = "myspace-google-result-styles";
    style.textContent = `
      #center_col #rso h3 { font-size:18px!important; line-height:1.3!important; }
      #center_col #rso :is(.VwiC3b, .IsZvec, .g p, .tF2Cxc p) { font-size:14px!important; line-height:1.5!important; }
      #center_col #rso .VuuXrf { font-size:13px!important; }
    `;
    this.ledger.recordCreatedElement(style);
    (doc.head ?? doc.documentElement).appendChild(style);
  }

  private attachTimeFilter(doc: Document): void {
    if (!canPlaceGoogleToolbar(doc)) return;
    if (this.timeFilterHost && doc.contains(this.timeFilterHost)) {
      return;
    }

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

    const pageStyle = win?.getComputedStyle(doc.body);
    const background = pageStyle?.backgroundColor;
    const isDark =
      background === "rgb(32, 33, 36)" ||
      background === "#202124" ||
      doc.documentElement.getAttribute("data-darkmode") === "true";

    const isFiltered = Boolean(activeOption.param);
    const linkColor = isFiltered
      ? "#1a73e8"
      : isDark ? "#bdc1c6" : "#5f6368";
    const linkHoverColor = isFiltered
      ? "#174ea6"
      : isDark ? "#e8eaed" : "#202124";
    const linkHoverBg = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(60, 64, 67, 0.08)";
    const menuBg = isDark ? "#303134" : "#ffffff";
    const menuHoverBg = linkHoverBg;

    const button = doc.createElement("button");
    button.type = "button";
    button.id = "myspace-time-filter-button";
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-controls", "myspace-time-filter-menu");
    button.setAttribute("popovertarget", "myspace-time-filter-menu");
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
      font: inherit;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      line-height: 16px;
      white-space: nowrap;
      box-shadow: none;
      transition: color 0.15s ease, background-color 0.15s ease;
    `;
    button.innerHTML = `<span>${activeOption.label}</span><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style="flex-shrink:0;margin-left:2px;vertical-align:middle;"><path d="M7 10l5 5 5-5z"></path></svg>`;

    button.addEventListener("mouseenter", () => {
      button.style.backgroundColor = linkHoverBg;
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
    menu.setAttribute("popover", "auto");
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

    const openMenu = () => {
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
      button.style.backgroundColor = linkHoverBg;
      button.style.color = linkHoverColor;
    };

    const closeMenu = () => {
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
      if (isOpen) {
        closeMenu();
      } else {
        openMenu();
      }
    });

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
      openMenu();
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
    const url = new URL(doc.location.href);
    const filters = (url.searchParams.get("tbs") ?? "").split(",")
      .filter((part) => part && !/^(qdr|cdr|cd_min|cd_max):/.test(part));
    if (option.param) filters.push(option.param === "custom" ? "cdr:1" : option.param);
    if (filters.length) url.searchParams.set("tbs", filters.join(","));
    else url.searchParams.delete("tbs");
    url.searchParams.delete("start");
    return url.toString();
  }

  private stopCentering(): void {
    this.detachAuxiliaryLayout?.();
    this.detachAuxiliaryLayout = null;
    this.detachRecenterListener?.();
    this.detachRecenterListener = null;
    this.centeredGrids.clear();
  }

  private resetExpansionState(): void {
    this.hasExpanded = false;
    this.watcherTerminated = false;
    this.clickedAt = null;
    this.lastClickedTarget = null;
    this.lastClickedHost = null;
  }

  private isValidAiOverview(element: HTMLElement): boolean {
    const hasKnownMarker =
      element.id === "Odp5De" ||
      element.id === "ai-overview-block" ||
      element.classList.contains("ai-overview-container") ||
      this.isGoogleAiAnswer(element) ||
      element.getAttribute("data-attrid") === "AIOverview" ||
      element.getAttribute("data-component") === "uni-ai-generated-summary" ||
      Boolean(element.querySelector('[data-attrid="AIOverview"]')) ||
      Boolean(element.querySelector('[data-component="uni-ai-generated-summary"]'));

    const hasTitle = Array.from(element.querySelectorAll<HTMLElement>('h1, h2, h3, [role="heading"]')).some((heading) =>
      AI_OVERVIEW_TITLE.test((heading.textContent || "").trim()),
    ) || /^ai\s+overview$/i.test(element.getAttribute("aria-label") || "");
    if (!hasKnownMarker && !hasTitle) return false;
    const walker = element.ownerDocument.createTreeWalker(element, 4);
    const parts: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const excluded = node.parentElement?.closest('h1, h2, h3, h4, [role="heading"], button, [role="button"], textarea, script, style, [hidden], [aria-hidden="true"], .ai-sources, [aria-label="Sources"]');
      if (!excluded || !element.contains(excluded)) parts.push(node.textContent || "");
    }
    const text = parts.join(" ").replace(/\s+/g, " ").replace(/^[✨✦✧]\s*/, "").replace(/^ai\s+overview\s*/i, "").trim();
    if (!/[\p{L}\p{N}]/u.test(text) || /^(?:(?:(?:an? )?ai overview )?(?:is not|isn't|is currently not) available(?: for this search)?|(?:generating|loading|thinking)(?: an? ai overview)?|something went wrong|ai responses may include mistakes(?:\. Learn more)?)[.!…\s]*$/i.test(text)) return false;
    return this.isVisible(element);
  }

  private isVisible(element: HTMLElement): boolean {
    const win = element.ownerDocument.defaultView;
    if (!win) return true;
    // A visible child style does not override display:none on a native loading wrapper.
    for (let node: HTMLElement | null = element; node; node = node.parentElement) {
      const style = win.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" ||
        style.visibility === "collapse" || style.opacity === "0" || style.contentVisibility === "hidden") {
        return false;
      }
    }
    return true;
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
    if (nativeAnswer && this.isValidAiOverview(nativeAnswer) && !nativeAnswer.querySelector(GOOGLE_WEB_RESULT)) {
      return nativeAnswer;
    }

    // 3. Ascend safely, strictly stopping before any page/header containers
    const title = Array.from(element.querySelectorAll<HTMLElement>('h1, h2, h3, [role="heading"]')).find((heading) =>
      AI_OVERVIEW_TITLE.test((heading.textContent || "").trim()),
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

      if (parent.querySelector("#rso") || parent.querySelector("#search") || parent.querySelector(".g")) {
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
      doc.getElementById("rcnt") ??
      doc.getElementById("center_col") ??
      doc.getElementById("search") ??
      doc.body;

    // Strategy 1: Dedicated Google AI Overview element ID (#Odp5De)
    const odp5de = doc.getElementById("Odp5De");
    if (odp5de && (searchRoot.contains(odp5de) || doc.body.contains(odp5de))) {
      if (!odp5de.closest(".myspace-ai-rail, .g, .tF2Cxc, [data-snc]")) {
        if (this.isValidAiOverview(odp5de)) {
          results.push(odp5de);
        }
      }
    }

    // Strategy 2: Fixture / canonical container id (#ai-overview-block)
    const fixtureBlock = doc.getElementById("ai-overview-block");
    if (fixtureBlock && (searchRoot.contains(fixtureBlock) || doc.body.contains(fixtureBlock))) {
      if (!fixtureBlock.closest(".myspace-ai-rail, .g, .tF2Cxc, [data-snc]")) {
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
          match.closest(".myspace-ai-rail, .g, .tF2Cxc, [data-snc]") ||
          (!explicit && match.closest("#rhs, #rso"))
        ) {
          continue;
        }
        const container = this.resolveOverviewContainer(match);
        if (container && this.isValidAiOverview(container) && !this.isContainedOrContains(container, results)) {
          results.push(container);
        }
      }
    }

    // Strategy 3b: Google's AI answer component, identified by structure rather than a visible
    // "AI Overview" title. Knowledge-card queries (e.g. "jirachi pokemon") embed it untitled inside
    // the "Featured results" card within #rso. Only the answer component moves; native pictures
    // and independent result modules remain with search results.
    for (const answer of Array.from(searchRoot.querySelectorAll<HTMLElement>(".hdzaWe"))) {
      if (answer.closest(".myspace-ai-rail, .g, .tF2Cxc, [data-snc]")) {
        continue;
      }
      if (!answer.querySelector(GOOGLE_AI_ANSWER_EXPANDER)) {
        continue;
      }
      const container = answer.closest<HTMLElement>("#eKIzJc") ?? answer;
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
        el.closest(".g, .tF2Cxc, [data-snc]")
      ) {
        continue;
      }

      const ariaLabel = (el.getAttribute("aria-label") || "").trim();
      const isAriaMatch = /^ai\s+overview$/i.test(ariaLabel);
      const text = (el.textContent || "").trim();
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
    const root = doc.getElementById("rcnt") ?? doc.getElementById("center_col") ?? doc.body;
    const blocks: HTMLElement[] = [];
    const scopes = new Set([root, doc.getElementById("bres")]);
    for (const scope of scopes) {
      if (!scope) continue;
      for (const heading of scope.querySelectorAll<HTMLElement>('h2, h3, [role="heading"]')) {
        if (!/^(?:people\s+also\s+search\s+for|related\s+searches)$/i.test((heading.textContent || "").trim())) continue;
        if (!this.isVisible(heading) || heading.closest(".g, .tF2Cxc, [data-snc]")) continue;
        let block = heading.parentElement;
        while (block && block !== doc.body &&
          !block.matches("#rcnt, #center_col, #search, #rso")) {
          if (this.relatedModules.has(block) || (this.mode === "custom-answers" && block === this.currentTarget)) break;
          if (block.matches(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`) ||
            block.querySelector(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc], #search, #rso`)) break;
          if (Array.from(block.querySelectorAll('h2, [role="heading"][aria-level="2"]')).some((title) =>
            !/^(?:people\s+also\s+search\s+for|related\s+searches)$/i.test((title.textContent || "").trim()))) break;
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
          if (queries.size >= 2 && this.isVisible(block)) {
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

  private canUseAuxiliaryColumn(doc: Document): boolean {
    // 652px results + 36px gutter + 360px auxiliary content + 48px outer margins.
    if ((doc.defaultView?.innerWidth ?? 0) < TWO_COLUMN_MIN_VIEWPORT) return false;
    const right = Math.max(doc.getElementById("center_col")?.getBoundingClientRect().right ?? 0,
      doc.getElementById("rso")?.getBoundingClientRect().right ?? 0);
    if (right > 0 && (doc.defaultView?.innerWidth ?? 0) - right - 36 - 24 < 360) return false;
    const rhs = doc.getElementById("rhs");
    if (rhs && !this.isVisible(rhs)) return false;
    return !rhs || !Array.from(rhs.children).some((child) =>
      child !== this.currentTarget && this.isVisible(child as HTMLElement),
    );
  }

  private findQuestionBlocks(doc: Document): HTMLElement[] {
    const rso = doc.getElementById("rso");
    if (!rso || this.questionsPlacement === "results" || !canPlaceGoogleToolbar(doc)) return [];
    const blocks: HTMLElement[] = [];
    for (const heading of rso.querySelectorAll<HTMLElement>('h2, h3, [role="heading"]')) {
      if (!/^people\s+also\s+ask$/i.test((heading.textContent || "").trim()) ||
        heading.closest(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`)) continue;
      const block = heading.closest<HTMLElement>(".ULSxyf, .MjjYud");
      if (!block || block === rso || block.matches(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`) ||
        block.querySelector(`${GOOGLE_AI_CONTENT}, .g, .tF2Cxc, [data-snc]`) ||
        this.isSearchSuggestion(block) || !this.isVisible(block)) continue;
      // A shared wrapper containing another module is ambiguous; preserve it intact.
      if (Array.from(block.querySelectorAll('h2, [role="heading"][aria-level="2"]')).some((title) =>
        !/^people\s+also\s+ask$/i.test((title.textContent || "").trim()))) continue;
      if (!blocks.includes(block)) blocks.push(block);
    }
    return blocks;
  }

  private findFallbackModules(doc: Document): HTMLElement[] {
    const relatedSearches = (this.relatedPlacement === "edge" && canPlaceGoogleToolbar(doc)) ||
      (this.relatedPlacement === "right-when-available" && this.canUseAuxiliaryColumn(doc)) ? this.findRelatedSearchBlocks(doc) : [];
    return [...relatedSearches, ...this.findQuestionBlocks(doc).filter((block) =>
      !relatedSearches.some((related) => related.contains(block) || block.contains(related)),
    )];
  }

  private isPeopleAlsoAsk(block: HTMLElement): boolean {
    return Array.from(block.querySelectorAll('h2, h3, [role="heading"]')).some(
      (heading) => /^people\s+also\s+ask$/i.test((heading.textContent || "").trim()),
    );
  }

  private isRelatedSearches(block: HTMLElement): boolean {
    return Array.from(block.querySelectorAll('h2, h3, [role="heading"]')).some((heading) =>
      /^(?:people\s+also\s+search\s+for|related\s+searches)$/i.test((heading.textContent || "").trim()),
    );
  }

  private moveRelatedSearches(doc: Document): void {
    if (this.relatedPlacement !== "edge" || !canPlaceGoogleToolbar(doc)) return;
    for (const block of this.findRelatedSearchBlocks(doc)) {
      this.ledger.recordNodeRelocation(block);
      this.relatedModules.add(block);
      if (!this.relatedEdgePanel) {
        this.relatedEdgePanel = new GoogleEdgePanel(doc, "myspace-google-related", "Related searches", "Related searches", 30);
        this.ledger.recordCreatedElement(this.relatedEdgePanel.host);
      }
      this.relatedEdgePanel.panel.appendChild(block);
    }
  }

  private movePeopleAlsoAsk(doc: Document): void {
    if (this.questionsPlacement === "results") return;
    for (const block of this.findQuestionBlocks(doc)) {
      // Move the native module so question handlers survive; the ledger restores its exact position.
      this.ledger.recordNodeRelocation(block);
      this.questionModules.add(block);
      this.ledger.recordStyle(block);
      block.style.setProperty("width", "100%", "important");
      block.style.setProperty("max-width", "100%", "important");
      block.style.setProperty("box-sizing", "border-box", "important");
      this.getPeopleAlsoAskPanel(doc).appendChild(block);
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
      element.id === "ai-overview-block" ||
      element.classList.contains("ai-overview-container") ||
      element.classList.contains("hdzaWe") ||
      element.getAttribute("data-attrid") === "AIOverview" ||
      Boolean(element.querySelector(GOOGLE_WEB_RESULT)) ||
      Boolean(
        element.querySelector(
          "#Odp5De, #ai-overview-block, .ai-overview-container, .hdzaWe, [data-attrid='AIOverview']",
        ),
      )
    ) {
      return false;
    }

    if (element.id === "topstuff" || element.id === "taw") {
      return true;
    }

    if (
      element.classList.contains("spell") ||
      element.classList.contains("spell_orig")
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
      combined.includes("including results for")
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
      // Skip anything inside the actual AI overview or answers
      if (
        candidate.closest(
          "#Odp5De, #ai-overview-block, .ai-overview-container, .hdzaWe, [data-attrid='AIOverview'], [data-component='uni-ai-generated-summary']",
        )
      ) {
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

  private isGoogleAiAnswer(element: HTMLElement): boolean {
    return (
      element.id === "eKIzJc" ||
      element.classList.contains("hdzaWe") ||
      Boolean(element.querySelector(".hdzaWe"))
    );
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
        // Prefer the more specific container (the contained one, rather than outer container)
        if (existing.contains(root)) {
          deduplicated[idx] = root;
        }
      }
    }
    return deduplicated;
  }

  private attemptExpand(target: HTMLElement, container: HTMLElement | null): boolean {
    if (this.hasExpanded) {
      return true;
    }

    const doc = target.ownerDocument || document;
    const win = doc.defaultView ?? (typeof window !== "undefined" ? window : null);
    const root = container ?? target;

    // Scope discovery strictly within AI Overview containers (#Odp5De or target)
    const overviewRoot =
      doc.getElementById("Odp5De") ??
      target.closest<HTMLElement>("#Odp5De") ??
      root.querySelector<HTMLElement>("#Odp5De") ??
      // Google's AI answer component, e.g. inside a relocated knowledge card
      target.closest<HTMLElement>("#eKIzJc") ??
      target.querySelector<HTMLElement>("#eKIzJc") ??
      target.querySelector<HTMLElement>(".hdzaWe") ??
      (target.id === "Odp5De" ||
      target.id === "ai-overview-block" ||
      target.classList.contains("ai-overview-container") ||
      target.id === "eKIzJc" ||
      target.classList.contains("hdzaWe")
        ? target
        : (root.querySelector<HTMLElement>(
            "#ai-overview-block, .ai-overview-container, [data-attrid='AIOverview'], [data-component='uni-ai-generated-summary']",
          ) ??
          (root.id === "center_col" || root.id === "rcnt" ? target : root)));

    const isExcluded = (el: HTMLElement): boolean => {
      // 1. Popup / menu attributes (e.g. three-dot overflow menu for "Export to Docs / Draft in Gmail")
      const hasPopup = el.getAttribute("aria-haspopup");
      if (hasPopup && hasPopup !== "false") {
        return true;
      }
      const role = el.getAttribute("role");
      if (role === "menu" || role === "menuitem" || role === "menuitemcheckbox" || role === "tab") {
        return true;
      }

      // 2. Exclude top header action bars (where 3-dot overflow menu and feedback live)
      if (el.closest(".YA5dlb, .ux3nGb, .ai-header")) {
        return true;
      }

      // 3. Exclude common action menus, sharing, exporting, feedback, rating, etc.
      const aria = (el.getAttribute("aria-label") || "").trim().toLowerCase();
      const title = (el.getAttribute("title") || "").trim().toLowerCase();
      let directText = "";
      for (let i = 0; i < el.childNodes.length; i++) {
        const node = el.childNodes[i];
        if (node && node.nodeType === 3 /* Node.TEXT_NODE */) {
          directText += " " + (node.textContent || "");
        }
      }
      directText = directText.trim().toLowerCase();
      const text = (el.textContent || "").trim().toLowerCase();
      const candidateText = el.children.length > 2 ? directText : text;
      const combined = `${aria} ${title} ${candidateText}`;

      const forbiddenKeywords = [
        "more options",
        "more actions",
        "export",
        "docs",
        "gmail",
        "share",
        "about this",
        "feedback",
        "thumb",
        "helpful",
        "unhelpful",
        "rate",
        "copy",
        "listen",
        "save",
        "show less",
        "fewer",
      ];

      for (const kw of forbiddenKeywords) {
        if (combined.includes(kw)) {
          return true;
        }
      }

      return false;
    };

    const isExpanded = (): boolean => {
      if (this.hasExpanded) {
        return true;
      }

      // Google flips its expander's aria-expanded once the overview is open
      const expanders = overviewRoot.querySelectorAll<HTMLElement>(GOOGLE_AI_ANSWER_EXPANDER);
      if (Array.from(expanders).some((el) => el.getAttribute("aria-expanded") === "true")) {
        return true;
      }

      // Check if Google revealed the follow-up input box ("Ask anything" or "Ask a follow up...").
      // Google pre-renders it before expansion, inside a display:none wrapper or below the fold of
      // the clamped answer, so it must be rendered and not clipped away.
      const isRendered = (el: HTMLElement): boolean => {
        if (!win || typeof win.getComputedStyle !== "function") {
          return true;
        }
        try {
          if (win.getComputedStyle(el).visibility === "hidden") {
            return false;
          }
          for (let node: HTMLElement | null = el; node; node = node.parentElement) {
            if (win.getComputedStyle(node).display === "none") {
              return false;
            }
            if (node === overviewRoot) {
              break;
            }
          }
          const clamp = el.closest<HTMLElement>(GOOGLE_ANSWER_CLAMP);
          if (clamp && overviewRoot.contains(clamp)) {
            const rect = el.getBoundingClientRect();
            const clampRect = clamp.getBoundingClientRect();
            if (rect.height > 0 && clampRect.height > 0 && rect.top >= clampRect.bottom) {
              return false;
            }
          }
        } catch {}
        return true;
      };
      const followUpInputs = overviewRoot.querySelectorAll<HTMLElement>(
        'input[type="text"], textarea, [contenteditable="true"], [role="combobox"], [role="textbox"], [placeholder*="Ask" i], [aria-label*="Ask" i], [aria-label*="follow up" i], [aria-label*="follow-up" i], [data-component*="follow-up"], [jsname*="follow"]',
      );
      if (Array.from(followUpInputs).some(isRendered)) {
        return true;
      }

      // Check collapsible elements (.h7Tj7e or .more-details or #expanded-details or #solar-more-details)
      const collapsibles = Array.from(
        overviewRoot.querySelectorAll<HTMLElement>(
          ".h7Tj7e, .more-details, #expanded-details, #solar-more-details",
        ),
      );

      const hasClicked = this.clickedAt !== null;
      for (const c of collapsibles) {
        if (c.classList.contains("is-open")) {
          return true;
        }
        if (hasClicked && c.style.maxHeight === "none") {
          return true;
        }
        if (hasClicked && win && typeof win.getComputedStyle === "function") {
          try {
            const cs = win.getComputedStyle(c);
            if (cs.maxHeight === "none" && c.offsetHeight > 383) {
              return true;
            }
          } catch {}
        }
      }

      // The expander may be relabeled "Show less" once expanded. Inspect the expander only: the
      // overview prose, and its other controls, can legitimately say "show less" or "fewer".
      const controls = overviewRoot.querySelectorAll<HTMLElement>(OVERVIEW_EXPANDER_CONTROLS);
      for (const control of Array.from(controls)) {
        const aria = (control.getAttribute("aria-label") || "").toLowerCase();
        const text = (control.textContent || "").trim().toLowerCase();
        if (aria.includes("show less") || text.startsWith("show less")) {
          return true;
        }
      }

      // After our click: Google flips aria-expanded, or removes / hides the control
      const host = this.lastClickedHost;
      if (hasClicked && host) {
        if (host.getAttribute("aria-expanded") === "true" || !host.isConnected) {
          return true;
        }
        if (win && typeof win.getComputedStyle === "function") {
          try {
            const style = win.getComputedStyle(host);
            if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
              return true;
            }
          } catch {}
        }
      }

      return false;
    };

    // Google has expanded the overview (natively, or on our click). Leave its DOM alone:
    // the "Ask anything" follow-up mounts into .lACQkd asynchronously after expansion.
    if (isExpanded()) {
      this.markExpanded(doc);
      return true;
    }

    // Our click is in flight. Never click again: the control is a toggle, so a second
    // click collapses the overview. If Google ignores the click, the native button stays
    // visible and fully functional for the user.
    if (this.clickedAt !== null) {
      if (Date.now() - this.clickedAt >= EXPAND_VERIFY_WINDOW_MS) {
        this.watcherTerminated = true;
        this.stopShowMoreWatcher();
        return true;
      }
      return false;
    }

    if (!this.isReadyToExpand(overviewRoot)) {
      return false;
    }

    const triggerClickWithCoordinates = (el: HTMLElement) => {
      let clientX = 10;
      let clientY = 10;
      try {
        const rect = el.getBoundingClientRect();
        if (rect && (rect.width > 0 || rect.height > 0)) {
          clientX = Math.round(rect.left + rect.width / 2);
          clientY = Math.round(rect.top + rect.height / 2);
        }
      } catch {}

      const screenX = clientX;
      const screenY = clientY;

      const baseInit: PointerEventInit & MouseEventInit = {
        bubbles: true,
        cancelable: true,
        composed: true,
        detail: 1,
        clientX,
        clientY,
        screenX,
        screenY,
      };

      try {
        if (typeof PointerEvent !== "undefined") {
          el.dispatchEvent(
            new PointerEvent("pointerdown", {
              ...baseInit,
              button: 0,
              buttons: 1,
              pointerId: 1,
              pointerType: "mouse",
              isPrimary: true,
            }),
          );
        }
      } catch {}

      try {
        el.dispatchEvent(
          new MouseEvent("mousedown", {
            ...baseInit,
            button: 0,
            buttons: 1,
          }),
        );
      } catch {}

      try {
        if (typeof PointerEvent !== "undefined") {
          el.dispatchEvent(
            new PointerEvent("pointerup", {
              ...baseInit,
              button: 0,
              buttons: 0,
              pointerId: 1,
              pointerType: "mouse",
              isPrimary: true,
            }),
          );
        }
      } catch {}

      try {
        el.dispatchEvent(
          new MouseEvent("mouseup", {
            ...baseInit,
            button: 0,
            buttons: 0,
          }),
        );
      } catch {}

      // Fire exactly one click. It bubbles from the label to the jsaction host, just like
      // a real user click on the "Show more" text.
      try {
        el.dispatchEvent(
          new MouseEvent("click", {
            ...baseInit,
            button: 0,
            buttons: 0,
          }),
        );
      } catch {
        try {
          el.click();
        } catch {}
      }
    };

    // Collect candidate targets strictly inside overviewRoot
    const cascadeTargets: HTMLElement[] = [];

    // Strategy 1: Google production AI Overview expander button ([aria-label="Show more AI Overview"], .Jzkafd, [jsaction*="OiPALb"])
    const prodButtons = Array.from(
      overviewRoot.querySelectorAll<HTMLElement>(
        '[aria-label="Show more AI Overview"], [aria-label*="Show more"][aria-label*="Overview"], .Jzkafd[role="button"], [jsname="rPRdsc"][role="button"], [role="button"][jsaction*="OiPALb"], [jsname="rPRdsc"]',
      ),
    ).filter((el) => !isExcluded(el) && el.getAttribute("aria-expanded") !== "true");

    for (const btn of prodButtons) {
      const innerSpan = Array.from(btn.querySelectorAll<HTMLElement>("span")).find(
        (s) => (s.textContent || "").trim().toLowerCase() === "show more",
      );
      const innerPill = btn.querySelector<HTMLElement>(".in7vHe, .niO4u");
      if (innerSpan && !cascadeTargets.includes(innerSpan)) cascadeTargets.push(innerSpan);
      if (innerPill && !cascadeTargets.includes(innerPill)) cascadeTargets.push(innerPill);
      if (!cascadeTargets.includes(btn)) cascadeTargets.push(btn);
    }

    // Strategy 2: Google production AI Overview expander pill classes (.in7vHe, .niO4u)
    const productionMatches = Array.from(
      overviewRoot.querySelectorAll<HTMLElement>(".in7vHe, .niO4u, [class*='in7vHe'], [class*='niO4u']"),
    ).filter((el) => !isExcluded(el) && el.getAttribute("aria-expanded") !== "true");

    for (const prod of productionMatches) {
      const text = (prod.textContent || "").trim().toLowerCase();
      if (text.includes("show more") || text.includes("more") || prod.querySelector("svg")) {
        const inner = prod.querySelector<HTMLElement>("span, svg");
        if (inner && !cascadeTargets.includes(inner)) cascadeTargets.push(inner);
        if (!cascadeTargets.includes(prod)) cascadeTargets.push(prod);
        const outerBtn = prod.closest<HTMLElement>(
          '[role="button"], button, [jsname="rPRdsc"], .Jzkafd, [jsaction*="OiPALb"], [jsaction]',
        );
        if (outerBtn && !cascadeTargets.includes(outerBtn)) cascadeTargets.push(outerBtn);
      }
    }

    // Strategy 3: Leaf text nodes within overviewRoot whose content is "Show more"
    const candidateLeaves = Array.from(
      overviewRoot.querySelectorAll<HTMLElement>("span, div, button, a"),
    ).filter((el) => {
      const text = (el.textContent || "").trim().toLowerCase();
      return (
        (text === "show more" || text.startsWith("show more")) &&
        el.children.length === 0 &&
        !isExcluded(el) &&
        el.getAttribute("aria-expanded") !== "true"
      );
    });

    for (const leaf of candidateLeaves) {
      if (leaf && !cascadeTargets.includes(leaf)) cascadeTargets.push(leaf);
      const outerPill = leaf.closest<HTMLElement>(
        ".in7vHe, .niO4u, [class*='in7vHe'], [class*='niO4u']",
      );
      if (outerPill && !cascadeTargets.includes(outerPill)) cascadeTargets.push(outerPill);
      const outerBtn = leaf.closest<HTMLElement>(
        '[role="button"], button, [jsname="rPRdsc"], .Jzkafd, [jsaction*="OiPALb"], [jsaction]',
      );
      if (outerBtn && !cascadeTargets.includes(outerBtn)) cascadeTargets.push(outerBtn);
    }

    // Strategy 4: Downward chevron SVG within overviewRoot
    const chevronSvgs = Array.from(
      overviewRoot.querySelectorAll<SVGElement>("svg path"),
    ).filter((p) => {
      const d = p.getAttribute("d") || "";
      return d.startsWith("M5.41") || d.startsWith("M16.59") || d.includes("12 14.17");
    });

    for (const p of chevronSvgs) {
      const svgEl = p.closest("svg");
      const parentPill =
        svgEl?.closest<HTMLElement>(".in7vHe, .niO4u, [role='button'], button, div") ??
        svgEl?.parentElement;
      if (parentPill && !isExcluded(parentPill) && !cascadeTargets.includes(parentPill)) {
        cascadeTargets.push(parentPill);
      }
    }

    // Strategy 5: Standard test fixture and aria-based buttons within overviewRoot
    const fixtureButtons = Array.from(
      overviewRoot.querySelectorAll<HTMLElement>(
        'button, [role="button"], a[role="button"], .show-more-toggle, [id*="show-more"]',
      ),
    ).filter((btn) => !isExcluded(btn) && btn.getAttribute("aria-expanded") !== "true");

    for (const btn of fixtureButtons) {
      const aria = (btn.getAttribute("aria-label") || "").trim().toLowerCase();
      const title = (btn.getAttribute("title") || "").trim().toLowerCase();
      const text = (btn.textContent || "").trim().toLowerCase();
      const id = btn.id.toLowerCase();
      const className = (btn.className || "").toString().toLowerCase();

      const isMatch =
        aria.includes("show more") ||
        title.includes("show more") ||
        text.includes("show more") ||
        id.includes("show-more") ||
        className.includes("show-more") ||
        className.includes("showmore") ||
        className.includes("show-more-toggle") ||
        ((text === "more" || aria === "more") && btn.getAttribute("aria-expanded") === "false");

      if (isMatch && !cascadeTargets.includes(btn)) {
        cascadeTargets.push(btn);
      }
    }

    if (cascadeTargets.length === 0) {
      return false;
    }

    // Click the highest-priority candidate once, then keep watching for Google's response
    const targetToClick = cascadeTargets[0]!;
    const host =
      targetToClick.closest<HTMLElement>('[role="button"], button') ??
      targetToClick.closest<HTMLElement>("[jsaction]") ??
      targetToClick;
    this.clickedAt = Date.now();
    this.lastClickedTarget = targetToClick;
    this.lastClickedHost = overviewRoot.contains(host) ? host : targetToClick;

    try {
      console.log("[AltView] Clicking AI Overview 'Show more' button:", {
        tag: targetToClick.tagName,
        className: targetToClick.className,
        text: targetToClick.textContent?.trim(),
      });
    } catch {}

    triggerClickWithCoordinates(targetToClick);

    // Google may respond synchronously (e.g. flipping aria-expanded in the handler)
    if (isExpanded()) {
      this.markExpanded(doc);
      return true;
    }
    return false;
  }

  // Google arms the "Show more" controller only once the answer has rendered into its clamp. A
  // click that lands earlier is swallowed and leaves the control dead for the rest of the page, so
  // even the user's own clicks stop working (live on q=flutter+vs+tauri: we clicked while the clamp
  // still measured 0px). Mid-stream clicks are fine, so wait only until the clamp hides content.
  private isReadyToExpand(overviewRoot: HTMLElement): boolean {
    const clamp = overviewRoot.querySelector<HTMLElement>(GOOGLE_ANSWER_CLAMP);
    if (!clamp) {
      return true;
    }
    if (clamp.scrollHeight === 0) {
      return false;
    }
    return (
      clamp.scrollHeight > clamp.clientHeight ||
      (clamp.scrollHeight > 100 && (clamp.textContent || "").trim().length > 50)
    );
  }

  private markExpanded(doc: Document): void {
    this.hasExpanded = true;
    doc.documentElement.dataset.myspaceAiOverviewExpanded = "true";
    this.stopShowMoreWatcher();
  }

  ensureShowMoreWatcher(doc: Document): void {
    if (this.hasExpanded || this.watcherTerminated) {
      return;
    }

    if (this.showMoreInterval !== null || this.showMoreObserver !== null) {
      return;
    }

    const candidates = this.findAiOverviewContainers(doc);
    if (candidates.length === 0) {
      // Direct button search fallback if container hasn't been classified yet
      // Only Google's AI Overview expander: the generic pill classes (.in7vHe, .niO4u) are also
      // used by unrelated "Show more" controls such as People also ask answers.
      const fallbackBtn = doc.querySelector<HTMLElement>(GOOGLE_AI_ANSWER_EXPANDER);
      if (fallbackBtn) {
        const target =
          fallbackBtn.closest<HTMLElement>("#Odp5De, #center_col, #rcnt, #search, .M8OgIe, .GcKpu") ??
          fallbackBtn.parentElement ??
          fallbackBtn;
        this.startShowMoreWatcher(target, target.parentElement ?? target, doc);
      }
      return;
    }

    const target = candidates[0]!;
    const overviewContainer = target.parentElement ?? target;
    this.startShowMoreWatcher(target, overviewContainer, doc);
  }

  private startShowMoreWatcher(
    target: HTMLElement,
    container: HTMLElement | null,
    doc: Document,
  ): void {
    // Click state is intentionally preserved: runCycle() can start the watcher and then
    // apply() restarts it. Resetting here would click the toggle a second time.
    this.stopShowMoreWatcher();
    const root = container ?? target;

    try {
      console.log("[AltView] Starting AI Overview 'Show more' watcher...");
    } catch {}

    // Check immediately first
    if (this.attemptExpand(target, container)) {
      return;
    }

    const win = doc.defaultView ?? (typeof window !== "undefined" ? window : null);
    const winSetTimeout = win?.setTimeout?.bind(win) ?? setTimeout;
    const winSetInterval = win?.setInterval?.bind(win) ?? setInterval;
    const ObserverClass =
      win?.MutationObserver ?? (typeof MutationObserver !== "undefined" ? MutationObserver : null);

    // Hard timeout covering a slow start to the AI answer's streaming.
    // If Google never expanded, the native "Show more" control is left untouched.
    this.showMoreTimeout = winSetTimeout(() => {
      this.watcherTerminated = true;
      this.stopShowMoreWatcher();
    }, SHOW_MORE_WATCH_MS);

    // Polling interval check every 150ms
    this.showMoreInterval = winSetInterval(() => {
      if (this.attemptExpand(target, container)) {
        this.stopShowMoreWatcher();
      }
    }, 150);

    // MutationObserver to react immediately when DOM updates
    if (ObserverClass) {
      try {
        this.showMoreObserver = new ObserverClass(() => {
          if (this.attemptExpand(target, container)) {
            this.stopShowMoreWatcher();
          }
        });
        this.showMoreObserver.observe(root, {
          childList: true,
          subtree: true,
        });
      } catch {
        // Interval polling will continue
      }
    }
  }

  private stopShowMoreWatcher(): void {
    if (this.showMoreTimeout !== null) {
      try {
        clearTimeout(this.showMoreTimeout);
      } catch {
        // ignore
      }
      this.showMoreTimeout = null;
    }
    if (this.showMoreInterval !== null) {
      try {
        clearInterval(this.showMoreInterval);
      } catch {
        // ignore
      }
      this.showMoreInterval = null;
    }
    if (this.showMoreObserver !== null) {
      try {
        this.showMoreObserver.disconnect();
      } catch {
        // ignore
      }
      this.showMoreObserver = null;
    }
  }
}
