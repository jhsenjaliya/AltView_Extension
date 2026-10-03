import type { AdapterProbeResult, SiteAdapter } from "../../shared/types";
import { TransactionLedger } from "./transaction-ledger";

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

// Google wraps rich "custom answer" modules (weather, converters, People also ask, knowledge cards,
// Top stories, ...) in .ULSxyf, while standard web results are .MjjYud > .tF2Cxc and never sit
// inside one. Verified live on q=weather+tokyo, q=usd+to+inr and q=jirachi+pokemon.
const GOOGLE_CUSTOM_ANSWER = ".ULSxyf";
const GOOGLE_WEB_RESULT = ".tF2Cxc, [data-snc]";

// Whitespace padding separating left content pane and right rail content from the dividing line
const PANE_WHITESPACE_PADDING = "40px";

// Whitespace padding on the right edge so right rail content leaves white space before the browser border
const RIGHT_EDGE_WHITESPACE_PADDING = "40px";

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

    // Do not match AI Mode (udm=50) or Web Mode (udm=14) where Google runs alternative full-page experiences
    const udm = url.searchParams?.get("udm");
    if (udm === "50" || udm === "14") {
      return false;
    }

    return (isGoogle && isSearchPath) || isFixture;
  }

  probe(doc: Document): AdapterProbeResult {
    // Check if the current page has transitioned into AI Mode via SPA navigation
    const activeTab = doc.querySelector(
      '[role="tab"][aria-selected="true"], [role="link"][aria-current="page"], .n6jPcf, .q3y1kd',
    );
    if (activeTab && /ai\s+mode/i.test(activeTab.textContent || "")) {
      return { status: "ineligible", reason: "route-mismatch" };
    }

    // If transformed previously, check whether currentTarget is still valid and connected
    if (this.transformed && this.currentTarget) {
      const stillPlaced = doc.contains(this.currentTarget);
      // An AI Overview that streams in after custom answers were placed takes over the rail
      const aiOverviewArrived =
        stillPlaced &&
        this.mode === "custom-answers" &&
        this.findAiOverviewContainers(doc).length > 0;
      if (stillPlaced && !aiOverviewArrived) {
        return { status: "eligible", reason: "transformed", target: this.currentTarget };
      }
      // Target was removed or replaced by dynamic Google navigation, or is being superseded
      this.stopShowMoreWatcher();
      this.resetExpansionState();
      this.transformed = false;
      this.currentTarget = null;
      this.mode = null;
      this.ledger.restore();
    }

    // 1. Locate the AI Overview container. Without one, Google's custom answers (weather,
    // converters, People also ask, knowledge cards, ...) take the right rail instead, leaving the
    // left column to standard web results.
    let candidates = this.findAiOverviewContainers(doc);
    let targets: HTMLElement[] | undefined;
    if (candidates.length === 0) {
      const customAnswers = this.findCustomAnswerBlocks(doc);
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
    const win = doc.defaultView ?? (typeof window !== "undefined" ? window : null);
    if (win && typeof win.innerWidth === "number" && win.innerWidth > 0 && win.innerWidth < 1000) {
      return { status: "ineligible", reason: "destination-unsafe" };
    }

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
    // Custom answer blocks (no AI Overview on the page) all move to the rail, in page order
    const customAnswers = probeResult.targets?.length ? probeResult.targets : null;

    try {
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
      while (curr && curr.parentElement && curr.parentElement !== rcnt && curr.parentElement !== doc.body) {
        curr = curr.parentElement;
      }
      if (curr && (curr.parentElement === rcnt || curr.parentElement === doc.body)) {
        if (curr !== centerCol && curr.id !== "rhs") {
          aiUnit = curr;
        }
      }

      const isDirectRcntChild =
        !customAnswers &&
        aiUnit.parentElement === rcnt &&
        aiUnit !== centerCol &&
        aiUnit.id !== "rhs";

      // Hide conflicting right-side divs (Knowledge Panels, ads) in #rhs. Custom answers share the
      // rail with them instead: a knowledge panel is itself a custom answer.
      const existingRhs = doc.getElementById("rhs");
      if (existingRhs && !customAnswers) {
        const children = Array.from(existingRhs.children) as HTMLElement[];
        for (const child of children) {
          if (!child.classList.contains("myspace-ai-rail")) {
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
        // Left Column: #center_col (Organic Search Results remain in primary position)
        if (centerCol) {
          this.ledger.recordStyle(centerCol);
          centerCol.setAttribute("data-myspace-managed", "true");
          centerCol.style.setProperty("display", "block", "important");
          centerCol.style.setProperty("visibility", "visible", "important");
          centerCol.style.setProperty("opacity", "1", "important");
          centerCol.style.setProperty("grid-column", "2 / span 12", "important");
          centerCol.style.setProperty("grid-row", "1", "important");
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
        aiUnit.style.setProperty("grid-row", "1", "important");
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
          this.ledger.recordNodeRelocation(node);
          this.ledger.recordStyle(node);
          node.setAttribute("data-myspace-managed", "true");
          node.style.setProperty("width", "100%", "important");
          node.style.setProperty("box-sizing", "border-box", "important");
          rhs.insertBefore(node, railAnchor);
        }

        // Left Column: #center_col (organic search results)
        if (centerCol) {
          this.ledger.recordStyle(centerCol);
          centerCol.setAttribute("data-myspace-managed", "true");
          centerCol.style.setProperty("display", "block", "important");
          centerCol.style.setProperty("visibility", "visible", "important");
          centerCol.style.setProperty("opacity", "1", "important");
          centerCol.style.setProperty("grid-column", "2 / span 12", "important");
          centerCol.style.setProperty("grid-row", "1", "important");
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
        rhs.style.gridRow = "1";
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

      // Start the watcher for Google's native AI Overview "Show more" button
      if (!customAnswers) {
        const overviewContainer = isDirectRcntChild ? aiUnit : (target.parentElement ?? target);
        this.startShowMoreWatcher(target, overviewContainer, doc);
      }

      this.transformed = true;
      this.mode = customAnswers ? "custom-answers" : "ai-overview";
      this.currentTarget = target;
      doc.documentElement.dataset.myspaceAdapterState = "transformed";
      return true;
    } catch (error) {
      console.warn("[myspace-assistant] Failed to apply Google Search adapter:", error);
      this.restore();
      return false;
    }
  }

  restore(): void {
    this.stopShowMoreWatcher();
    this.resetExpansionState();
    if (!this.transformed && !this.ledger.isActive()) {
      return;
    }

    this.ledger.restore();
    this.transformed = false;
    this.currentTarget = null;
    this.mode = null;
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
      Boolean(element.querySelector('[data-attrid="AIOverview"]')) ||
      Boolean(element.querySelector('[data-component="uni-ai-generated-summary"]'));

    const text = (element.textContent || "").trim();

    if (!hasKnownMarker) {
      if (!/(^|\s)ai\s+overview/i.test(text) || text.length < 10) {
        return false;
      }
    } else {
      if (text.length === 0 && element.children.length === 0) {
        return false;
      }
    }

    const win = element.ownerDocument.defaultView;
    if (win && typeof win.getComputedStyle === "function") {
      const style = win.getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") {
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
      '#Odp5De, #ai-overview-block, .ai-overview-container, [data-attrid="AIOverview"], [data-component="uni-ai-generated-summary"]',
    );
    if (knownAncestor) {
      return knownAncestor;
    }

    // 3. Ascend safely, strictly stopping before any page/header containers
    let current: HTMLElement = element;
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
      if (!odp5de.closest("#rhs") && !odp5de.closest(".myspace-ai-rail") && !odp5de.closest("#rso") && !odp5de.closest(".g")) {
        if (this.isValidAiOverview(odp5de)) {
          results.push(odp5de);
        }
      }
    }

    // Strategy 2: Fixture / canonical container id (#ai-overview-block)
    const fixtureBlock = doc.getElementById("ai-overview-block");
    if (fixtureBlock && (searchRoot.contains(fixtureBlock) || doc.body.contains(fixtureBlock))) {
      if (!fixtureBlock.closest("#rhs") && !fixtureBlock.closest(".myspace-ai-rail") && !fixtureBlock.closest("#rso") && !fixtureBlock.closest(".g")) {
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
        if (
          match.closest("#rhs") ||
          match.closest(".myspace-ai-rail") ||
          match.closest("#rso") ||
          match.closest(".g")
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
    // the "Featured results" card within #rso, so the #rso exclusion used for text matches does not
    // apply here. The whole card moves (entity header and pictures included); otherwise the
    // relocation unit is the #eKIzJc wrapper.
    for (const answer of Array.from(searchRoot.querySelectorAll<HTMLElement>(".hdzaWe"))) {
      if (answer.closest("#rhs") || answer.closest(".myspace-ai-rail")) {
        continue;
      }
      if (!answer.querySelector(GOOGLE_AI_ANSWER_EXPANDER)) {
        continue;
      }
      const container =
        this.outermostCustomAnswer(answer) ?? answer.closest<HTMLElement>("#eKIzJc") ?? answer;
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
        el.closest("#rhs") ||
        el.closest(".myspace-ai-rail") ||
        el.closest("#rso") ||
        el.closest(".g")
      ) {
        continue;
      }

      const ariaLabel = (el.getAttribute("aria-label") || "").trim();
      const isAriaMatch = /(^|\s)ai\s+overview/i.test(ariaLabel);
      const text = (el.textContent || "").trim();
      const isTextMatch =
        /(^|\s)ai\s+overview/i.test(text) &&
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

  // Outermost custom answer card (.ULSxyf) inside #rso that holds `element`, if any
  private outermostCustomAnswer(element: HTMLElement): HTMLElement | null {
    let card = element.closest<HTMLElement>(GOOGLE_CUSTOM_ANSWER);
    while (card?.parentElement?.closest(GOOGLE_CUSTOM_ANSWER)) {
      card = card.parentElement.closest<HTMLElement>(GOOGLE_CUSTOM_ANSWER);
    }
    return card && card.closest("#rso") ? card : null;
  }

  private findCustomAnswerBlocks(doc: Document): HTMLElement[] {
    const rso = doc.getElementById("rso");
    if (!rso) {
      return [];
    }
    const win = doc.defaultView;
    return Array.from(rso.querySelectorAll<HTMLElement>(GOOGLE_CUSTOM_ANSWER)).filter((block) => {
      if (block.parentElement?.closest(GOOGLE_CUSTOM_ANSWER) || block.querySelector(GOOGLE_WEB_RESULT)) {
        return false;
      }
      // Never treat search or spelling suggestions as custom answers; they belong on the left with general search
      if (this.isSearchSuggestion(block)) {
        return false;
      }
      if (win && typeof win.getComputedStyle === "function") {
        const style = win.getComputedStyle(block);
        if (style.display === "none" || style.visibility === "hidden") {
          return false;
        }
      }
      return Boolean(
        (block.textContent || "").trim() || block.querySelector("img, svg, canvas, video"),
      );
    });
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
      (target.id === "ai-overview-block" ||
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
