import type { AdapterProbeResult, SiteAdapter } from "../../shared/types";
import { TransactionLedger } from "./transaction-ledger";

export interface CachedGoogleSearchState {
  query: string;
  resultsHtml: string;
  timestamp: number;
}

export const SEARCH_CACHE_KEY = "myspace_google_search_cache";

export function getCachedSearchState(storage: Storage | null = null): CachedGoogleSearchState | null {
  try {
    const s =
      storage ??
      (typeof window !== "undefined" && window.sessionStorage
        ? window.sessionStorage
        : null);
    if (!s) {
      return null;
    }
    const raw = s.getItem(SEARCH_CACHE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as CachedGoogleSearchState;
    if (
      parsed &&
      typeof parsed.query === "string" &&
      typeof parsed.resultsHtml === "string"
    ) {
      if (Date.now() - parsed.timestamp < 30 * 60 * 1000) {
        return parsed;
      }
    }
  } catch {}
  return null;
}

export function setCachedSearchState(
  state: CachedGoogleSearchState,
  storage: Storage | null = null,
): void {
  try {
    const s =
      storage ??
      (typeof window !== "undefined" && window.sessionStorage
        ? window.sessionStorage
        : null);
    if (!s) {
      return;
    }
    s.setItem(SEARCH_CACHE_KEY, JSON.stringify(state));
  } catch {}
}

export class GoogleSearchAdapter implements SiteAdapter {
  readonly id = "google-search-ai-overview";
  readonly version = 1;
  private readonly ledger = new TransactionLedger();
  private transformed = false;
  private currentTarget: HTMLElement | null = null;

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

    return (isGoogle && isSearchPath) || isFixture;
  }

  isAiMode(doc: Document): boolean {
    const win = doc.defaultView ?? (typeof window !== "undefined" ? window : null);
    if (win?.location) {
      try {
        const u = new URL(win.location.href);
        if (
          u.searchParams.get("udm") === "50" ||
          u.pathname.includes("ai-mode") ||
          u.searchParams.get("mode") === "ai"
        ) {
          return true;
        }
      } catch {}
    }
    return Boolean(
      doc.getElementById("ai-chat-root") ||
        doc.querySelector('[data-mode="ai"]') ||
        doc.querySelector(".ai-chat-feed"),
    );
  }

  findAiModeContainer(doc: Document): HTMLElement | null {
    const candidates = [
      doc.getElementById("ai-chat-root"),
      doc.querySelector<HTMLElement>('[data-mode="ai"]'),
      doc.querySelector<HTMLElement>(".ai-chat-feed"),
      doc.querySelector<HTMLElement>(".wU2Ehd"),
      doc.querySelector<HTMLElement>("#center_col .chat-bubble")?.parentElement as HTMLElement,
      doc.getElementById("center_col"),
    ];
    for (const el of candidates) {
      if (el && el.isConnected) {
        return el;
      }
    }
    return null;
  }

  probe(doc: Document): AdapterProbeResult {
    // If transformed previously, check whether currentTarget is still valid and connected
    if (this.transformed && this.currentTarget) {
      if (doc.contains(this.currentTarget)) {
        return { status: "eligible", reason: "transformed", target: this.currentTarget };
      }
      // Target was removed or replaced by dynamic Google navigation
      this.transformed = false;
      this.currentTarget = null;
      this.ledger.clear();
    }

    // 0. AI Mode probe
    if (this.isAiMode(doc)) {
      const chatRoot = this.findAiModeContainer(doc);
      if (!chatRoot) {
        return { status: "ineligible", reason: "target-missing" };
      }

      const win = doc.defaultView ?? (typeof window !== "undefined" ? window : null);
      if (win && typeof win.innerWidth === "number" && win.innerWidth > 0 && win.innerWidth < 1000) {
        return { status: "ineligible", reason: "destination-unsafe" };
      }

      return {
        status: "eligible",
        reason: "transformed",
        target: chatRoot,
      };
    }

    // 1. Locate the AI Overview container
    let candidates = this.findAiOverviewContainers(doc);
    if (candidates.length === 0) {
      return { status: "ineligible", reason: "target-missing" };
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
    };
  }

  apply(doc: Document, probeResult: AdapterProbeResult): boolean {
    const target = probeResult.target;
    if (!target || !target.parentElement) {
      return false;
    }

    try {
      if (this.isAiMode(doc)) {
        return this.applyAiMode(doc, target);
      }

      // 1. Find main container (#rcnt) and center column (#center_col)
      const centerCol = doc.getElementById("center_col") ?? target.closest("#center_col");
      const rcnt =
        doc.getElementById("rcnt") ??
        centerCol?.parentElement ??
        target.closest("#rcnt") ??
        doc.body;

      const win = doc.defaultView ?? (typeof window !== "undefined" ? window : null);
      const isGrid =
        win && typeof win.getComputedStyle === "function"
          ? win.getComputedStyle(rcnt)?.display === "grid"
          : false;

      // 1. Determine if target (or an ancestor holding SafeSearch + AI Overview) is a direct child of rcnt
      let aiUnit: HTMLElement = target;
      let curr: HTMLElement | null = target;
      while (curr && curr.parentElement && curr.parentElement !== rcnt) {
        curr = curr.parentElement;
      }
      const isDirectRcntChild = Boolean(curr && curr.parentElement === rcnt && curr !== centerCol);
      if (isDirectRcntChild && curr) {
        aiUnit = curr;
      }

      // Hide conflicting right-side divs (Knowledge Panels, ads) in #rhs if present
      const existingRhs = doc.getElementById("rhs");
      if (existingRhs) {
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

      if (isDirectRcntChild) {
        // Case A: Modern Google Search (aiUnit is a direct child of #rcnt, e.g. .bzXtMb holding SafeSearch + AI Overview)
        // Left Column: aiUnit (SafeSearch + AI Overview)
        this.ledger.recordStyle(aiUnit);
        aiUnit.style.setProperty("display", "block", "important");
        aiUnit.style.setProperty("visibility", "visible", "important");
        aiUnit.style.setProperty("opacity", "1", "important");
        aiUnit.style.setProperty("grid-column", "2 / span 12", "important");
        aiUnit.style.setProperty("grid-row", "1", "important");
        aiUnit.style.setProperty("align-self", "start", "important");
        aiUnit.style.setProperty("float", "left", "important");
        aiUnit.style.setProperty("width", "100%", "important");
        aiUnit.style.setProperty("max-width", "652px", "important");
        aiUnit.style.setProperty("padding-right", "24px", "important");
        aiUnit.style.setProperty("box-sizing", "border-box", "important");
        aiUnit.style.setProperty("position", "relative", "important");
        aiUnit.style.setProperty("clear", "none", "important");

        // Restrict internal sub-grid widths in aiUnit so that Google's 20-column grid does not overflow horizontally
        const wideSubs = aiUnit.querySelectorAll<HTMLElement>(".Kevs9, .SePcAf, .YNk70c, .SLPe5b");
        for (const sub of Array.from(wideSubs)) {
          this.ledger.recordStyle(sub);
          sub.style.setProperty("max-width", "100%", "important");
          sub.style.setProperty("box-sizing", "border-box", "important");
          if (sub.classList.contains("YNk70c") && sub.parentElement?.id === "Odp5De") {
            sub.style.setProperty("display", "block", "important");
          }
        }

        // Right Column: #center_col (Organic Search Results)
        if (centerCol) {
          this.ledger.recordStyle(centerCol);
          centerCol.style.setProperty("display", "block", "important");
          centerCol.style.setProperty("visibility", "visible", "important");
          centerCol.style.setProperty("opacity", "1", "important");
          centerCol.style.setProperty("grid-column", "14 / -1", "important");
          centerCol.style.setProperty("grid-row", "1", "important");
          centerCol.style.setProperty("align-self", "start", "important");
          centerCol.style.setProperty("float", "left", "important");
          centerCol.style.setProperty("margin-left", isGrid ? "0px" : "20px", "important");
          centerCol.style.setProperty("width", isGrid ? "100%" : "652px", "important");
          centerCol.style.setProperty("max-width", "652px", "important");
          centerCol.style.setProperty("border-left", "none", "important");
          centerCol.style.setProperty(
            "background-image",
            `linear-gradient(to bottom, transparent, ${dividerColor} 8%, ${dividerColor} 92%, transparent)`,
            "important"
          );
          centerCol.style.setProperty("background-repeat", "no-repeat", "important");
          centerCol.style.setProperty("background-position", "0px 16px", "important");
          centerCol.style.setProperty("background-size", `1px ${sepHeight}px`, "important");
          centerCol.style.setProperty("padding-left", "24px", "important");
          centerCol.style.setProperty("box-sizing", "border-box", "important");
          centerCol.style.setProperty("position", "relative", "important");
          centerCol.style.setProperty("clear", "none", "important");
        }
      } else {
        // Case B: Fixture / Inside #center_col Layout
        // AI Overview is inside centerCol. We keep centerCol on the left and relocate search results to #rhs on the right.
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

        const searchEl = doc.getElementById("search") ?? doc.getElementById("rso");
        if (searchEl && centerCol && centerCol.contains(searchEl)) {
          if (searchEl.contains(target)) {
            this.ledger.recordNodeRelocation(target);
            centerCol.insertBefore(target, searchEl);
          }
          this.ledger.recordNodeRelocation(searchEl);
          this.ledger.recordStyle(searchEl);
          searchEl.style.setProperty("width", "100%", "important");
          searchEl.style.setProperty("box-sizing", "border-box", "important");
          rhs.appendChild(searchEl);
        }

        // Left Column: #center_col (now containing AI Overview)
        if (centerCol) {
          this.ledger.recordStyle(centerCol);
          centerCol.style.setProperty("display", "block", "important");
          centerCol.style.setProperty("visibility", "visible", "important");
          centerCol.style.setProperty("opacity", "1", "important");
          centerCol.style.setProperty("grid-column", "2 / span 12", "important");
          centerCol.style.setProperty("grid-row", "1", "important");
          centerCol.style.setProperty("align-self", "start", "important");
          centerCol.style.setProperty("float", "left", "important");
          centerCol.style.setProperty("width", isGrid ? "100%" : "652px", "important");
          centerCol.style.setProperty("max-width", "652px", "important");
          centerCol.style.setProperty("padding-right", "24px", "important");
          centerCol.style.setProperty("box-sizing", "border-box", "important");
        }

        // Right Column: #rhs (containing search results)
        this.ledger.recordStyle(rhs);
        rhs.style.setProperty("display", "block", "important");
        rhs.style.setProperty("visibility", "visible", "important");
        rhs.style.setProperty("opacity", "1", "important");
        rhs.style.setProperty("grid-column", "14 / -1", "important");
        rhs.style.gridRow = "1";
        rhs.style.alignSelf = "start";
        rhs.style.float = "left";
        rhs.style.marginLeft = isGrid ? "0px" : "36px";
        rhs.style.width = isGrid ? "100%" : "360px";
        rhs.style.maxWidth = "652px";
        rhs.style.setProperty("border-left", "none", "important");
        rhs.style.setProperty(
          "background-image",
          `linear-gradient(to bottom, transparent, ${dividerColor} 8%, ${dividerColor} 92%, transparent)`,
          "important"
        );
        rhs.style.setProperty("background-repeat", "no-repeat", "important");
        rhs.style.setProperty("background-position", "0px 16px", "important");
        rhs.style.setProperty("background-size", `1px ${sepHeight}px`, "important");
        rhs.style.setProperty("padding-left", "24px", "important");
        rhs.style.setProperty("box-sizing", "border-box", "important");
        rhs.style.position = "relative";
        rhs.style.clear = "none";
      }

      // Trigger Google's native "Show more" button if present
      this.triggerShowMore(target);

      // Snapshot search results for AI Mode continuation
      this.captureAndCacheSearchResults(doc);
      this.attachFollowUpListeners(doc);

      this.transformed = true;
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
    if (!this.transformed && !this.ledger.isActive()) {
      return;
    }

    this.ledger.restore();
    this.transformed = false;
    this.currentTarget = null;
    if (typeof document !== "undefined") {
      document.documentElement.dataset.myspaceAdapterState = "restored";
    }
  }

  isTransformed(): boolean {
    return this.transformed;
  }

  private isValidAiOverview(element: HTMLElement): boolean {
    const hasKnownMarker =
      element.id === "Odp5De" ||
      element.id === "ai-overview-block" ||
      element.classList.contains("ai-overview-container") ||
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

    // Strategy 3: Dedicated classes / attributes on containers
    const containerSelectors = [
      ".ai-overview-container",
      '[data-attrid="AIOverview"]',
      '[data-component="uni-ai-generated-summary"]',
      ".hdzaWe",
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

  private isContainedOrContains(node: HTMLElement, list: HTMLElement[]): boolean {
    return list.some((item) => item.contains(node) || node.contains(item));
  }

  private deduplicateRoots(roots: HTMLElement[]): HTMLElement[] {
    const deduplicated: HTMLElement[] = [];
    for (const root of roots) {
      const idx = deduplicated.findIndex((item) => item.contains(root) || root.contains(item));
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

  private triggerShowMore(target: HTMLElement): void {
    const buttons = target.querySelectorAll<HTMLElement>(
      'button, [role="button"]',
    );
    for (const btn of Array.from(buttons)) {
      const text = (btn.textContent || "").trim().toLowerCase();
      const aria = (btn.getAttribute("aria-label") || "").trim().toLowerCase();
      if (
        text.includes("show more") ||
        aria.includes("show more") ||
        text === "more" ||
        aria === "more" ||
        text.includes("generate") ||
        aria.includes("generate")
      ) {
        btn.click();
        break;
      }
    }
  }

  private applyAiMode(doc: Document, target: HTMLElement): boolean {
    const centerCol = doc.getElementById("center_col") ?? target.closest("#center_col") ?? target;
    const rcnt =
      doc.getElementById("rcnt") ??
      centerCol.parentElement ??
      target.closest("#rcnt") ??
      doc.body;

    const win = doc.defaultView ?? (typeof window !== "undefined" ? window : null);
    const isGrid =
      win && typeof win.getComputedStyle === "function"
        ? win.getComputedStyle(rcnt)?.display === "grid"
        : false;

    // 1. Style center column / conversational chat container for left rail
    this.ledger.recordStyle(centerCol);
    centerCol.style.setProperty("display", "block", "important");
    centerCol.style.setProperty("visibility", "visible", "important");
    centerCol.style.setProperty("opacity", "1", "important");
    centerCol.style.setProperty("grid-column", "2 / span 12", "important");
    centerCol.style.setProperty("grid-row", "1", "important");
    centerCol.style.setProperty("align-self", "start", "important");
    centerCol.style.setProperty("float", "left", "important");
    centerCol.style.setProperty("width", isGrid ? "100%" : "652px", "important");
    centerCol.style.setProperty("max-width", "652px", "important");
    centerCol.style.setProperty("padding-right", "24px", "important");
    centerCol.style.setProperty("box-sizing", "border-box", "important");
    centerCol.style.setProperty("position", "relative", "important");
    centerCol.style.setProperty("clear", "none", "important");

    // 2. Locate or create right rail (#rhs)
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

    // Hide conflicting right-side divs (Knowledge Panels, ads) in #rhs
    const children = Array.from(rhs.children) as HTMLElement[];
    for (const child of children) {
      if (!child.classList.contains("myspace-ai-rail") && !child.classList.contains("myspace-cached-search-container")) {
        this.ledger.recordHiddenElement(child);
      }
    }

    const darkAttr =
      doc.documentElement.getAttribute("data-darkmode") ??
      doc.body.getAttribute("data-darkmode");
    const isDark =
      darkAttr === "true" ||
      (darkAttr !== "false" && Boolean(win?.matchMedia?.("(prefers-color-scheme: dark)")?.matches));
    const dividerColor = isDark ? "#3c4043" : "#dadce0";

    this.ledger.recordStyle(rhs);
    rhs.style.setProperty("display", "block", "important");
    rhs.style.setProperty("visibility", "visible", "important");
    rhs.style.setProperty("opacity", "1", "important");
    rhs.style.setProperty("grid-column", "14 / -1", "important");
    rhs.style.gridRow = "1";
    rhs.style.alignSelf = "start";
    rhs.style.float = "left";
    rhs.style.marginLeft = isGrid ? "0px" : "36px";
    rhs.style.width = isGrid ? "100%" : "360px";
    rhs.style.maxWidth = "652px";
    rhs.style.setProperty("border-left", `1px solid ${dividerColor}`, "important");
    rhs.style.setProperty("padding-left", "24px", "important");
    rhs.style.setProperty("box-sizing", "border-box", "important");
    rhs.style.position = "relative";
    rhs.style.clear = "none";

    // 3. Inject cached search results
    const cached = getCachedSearchState();
    const cachedContainer = doc.createElement("div");
    cachedContainer.id = "myspace-cached-search";
    cachedContainer.className = "myspace-cached-search-container";
    this.ledger.recordCreatedElement(cachedContainer);

    const currentQueryInput = doc.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      'input[name="q"], textarea[name="q"], .search-input',
    );
    const currentQuery = (currentQueryInput?.value || "").trim();

    if (cached && cached.resultsHtml) {
      const header = doc.createElement("div");
      header.className = "myspace-cached-header";
      header.style.marginBottom = "16px";
      header.style.paddingBottom = "12px";
      header.style.borderBottom = `1px solid ${isDark ? "#3c4043" : "#ebebeb"}`;
      header.innerHTML = `
        <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.6px; color: ${isDark ? "#9aa0a6" : "#70757a"}; font-weight: 600; margin-bottom: 4px;">
          Web Search Results
        </div>
        <div style="font-size: 14px; color: ${isDark ? "#8ab4f8" : "#1a0dab"}; font-weight: 600;">
          "${this.escapeHtml(cached.query)}"
        </div>
      `;
      cachedContainer.appendChild(header);

      const resultsWrapper = doc.createElement("div");
      resultsWrapper.className = "myspace-cached-results-body";
      resultsWrapper.innerHTML = cached.resultsHtml;
      cachedContainer.appendChild(resultsWrapper);

      if (currentQuery && currentQuery.toLowerCase() !== cached.query.toLowerCase()) {
        const searchLink = doc.createElement("a");
        searchLink.href = `https://www.google.com/search?q=${encodeURIComponent(currentQuery)}`;
        searchLink.target = "_blank";
        searchLink.rel = "noopener noreferrer";
        searchLink.className = "myspace-web-search-btn";
        searchLink.style.display = "inline-flex";
        searchLink.style.alignItems = "center";
        searchLink.style.gap = "6px";
        searchLink.style.marginTop = "16px";
        searchLink.style.padding = "8px 14px";
        searchLink.style.fontSize = "13px";
        searchLink.style.fontWeight = "500";
        searchLink.style.color = isDark ? "#8ab4f8" : "#1a73e8";
        searchLink.style.backgroundColor = isDark ? "#303134" : "#f1f3f4";
        searchLink.style.borderRadius = "16px";
        searchLink.style.textDecoration = "none";
        searchLink.innerHTML = `<span>🔍</span> Search web for "${this.escapeHtml(currentQuery)}"`;
        cachedContainer.appendChild(searchLink);
      }
    } else {
      cachedContainer.innerHTML = `
        <div style="font-size: 13px; color: ${isDark ? "#9aa0a6" : "#5f6368"}; line-height: 1.5; padding: 16px; background: ${isDark ? "#202124" : "#f8f9fa"}; border-radius: 8px; border: 1px solid ${isDark ? "#3c4043" : "#dadce0"};">
          <strong>Web Search Companion</strong><br/>
          Conversational AI active on the left.
          ${currentQuery ? `<br/><a href="https://www.google.com/search?q=${encodeURIComponent(currentQuery)}" target="_blank" rel="noopener noreferrer" style="color: #1a73e8; display: inline-block; margin-top: 8px;">Open web results for "${this.escapeHtml(currentQuery)}"</a>` : ""}
        </div>
      `;
    }

    rhs.appendChild(cachedContainer);
    this.attachFollowUpListeners(doc);

    this.transformed = true;
    this.currentTarget = centerCol;
    doc.documentElement.dataset.myspaceAdapterState = "transformed";
    return true;
  }

  captureAndCacheSearchResults(doc: Document): void {
    const searchEl = doc.getElementById("search") ?? doc.getElementById("rso");
    if (!searchEl) {
      return;
    }

    const searchInput = doc.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      'input[name="q"], textarea[name="q"], .search-input',
    );
    const win = doc.defaultView ?? (typeof window !== "undefined" ? window : null);
    let query = searchInput?.value || "";
    if (!query && win?.location) {
      try {
        query = new URL(win.location.href).searchParams.get("q") || "";
      } catch {}
    }

    if (query && searchEl.innerHTML.trim().length > 0) {
      setCachedSearchState({
        query,
        resultsHtml: searchEl.innerHTML,
        timestamp: Date.now(),
      });
    }
  }

  attachFollowUpListeners(doc: Document): void {
    const inputs = doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input[placeholder*="Ask" i], textarea[placeholder*="Ask" i], [aria-label*="Ask" i], .ai-followup-input',
    );

    const onEnterOrSubmit = () => {
      this.captureAndCacheSearchResults(doc);
    };

    for (const input of Array.from(inputs)) {
      input.addEventListener("keydown", (e: Event) => {
        if ((e as KeyboardEvent).key === "Enter") {
          onEnterOrSubmit();
        }
      });
      const form = input.closest("form");
      if (form) {
        form.addEventListener("submit", onEnterOrSubmit);
      }
    }
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }
}
