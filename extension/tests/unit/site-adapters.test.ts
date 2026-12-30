import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleSearchAdapter } from "../../src/content/adapters/google-search-adapter";
import { SiteAdapterRegistry } from "../../src/content/adapters/registry";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

// These tests cover the Tools row dropdown mode; the side column has its own tests.
const EDGE_PREFERENCES = { ...DEFAULT_PREFERENCES, googleSearchExtraSections: "edge" as const };
const SIDE_PREFERENCES = { ...DEFAULT_PREFERENCES, googleSearchExtraSections: "side" as const };

describe("GoogleSearchAdapter and SiteAdapterRegistry", () => {
  let adapter: GoogleSearchAdapter;

  const fixtureHtml = `
    <div id="rcnt">
      <div id="center_col">
        <div id="ai-overview-block" class="ai-overview-container">
          <h2>AI Overview</h2>
          <p>Generated answer</p>
          <button id="show-more-button" aria-expanded="false">Show more</button>
        </div>
        <div id="search">
          <div id="rso">
            <div class="g">Result 1</div>
          </div>
        </div>
      </div>
      <div id="rhs">
        <div id="knowledge-panel">Knowledge Panel Content</div>
        <div id="ad-panel">Ad Content</div>
      </div>
    </div>
  `;

  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
    document.body.innerHTML = fixtureHtml;
    // Retain coverage of the existing right-side layout alongside the default-left tests below.
    adapter = new GoogleSearchAdapter("right");
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right" });
  });

  afterEach(() => adapter.restore());

  it("expands a collapsed AI Overview with one click once the layout is active", () => {
    const button = document.getElementById("show-more-button") as HTMLButtonElement;
    const onClick = vi.fn(() => button.setAttribute("aria-expanded", "true"));
    button.addEventListener("click", onClick);
    vi.useFakeTimers();
    try {
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      vi.advanceTimersByTime(30000);
    } finally {
      vi.useRealTimers();
    }
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.myspaceAiOverviewExpanded).toBe("true");
    expect(adapter.isTransformed()).toBe(true);
    delete document.documentElement.dataset.myspaceAiOverviewExpanded;
  });

  it("stops after two clicks when Google ignores them, and dispatches nothing but clicks", () => {
    const button = document.getElementById("show-more-button") as HTMLButtonElement;
    const onClick = vi.fn();
    const onOther = vi.fn();
    document.addEventListener("click", onClick, true);
    for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup", "keydown"]) {
      document.addEventListener(type, onOther, true);
    }
    vi.useFakeTimers();
    try {
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      vi.advanceTimersByTime(60000);
      adapter.amend(document);
      vi.advanceTimersByTime(60000);
    } finally {
      vi.useRealTimers();
      document.removeEventListener("click", onClick, true);
    }
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(onOther).not.toHaveBeenCalled();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.documentElement.dataset.myspaceAiOverviewExpanded).toBeUndefined();
  });

  it("matches supported Google Search URLs", () => {
    expect(adapter.matches(new URL("https://www.google.com/search?q=photosynthesis"))).toBe(true);
    expect(adapter.matches(new URL("https://google.com/search"))).toBe(true);
    expect(adapter.matches(new URL("http://127.0.0.1:4173/tests/fixtures/google-search.html"))).toBe(true);

    expect(adapter.matches(new URL("https://www.google.com/maps"))).toBe(false);
    expect(adapter.matches(new URL("https://www.bing.com/search"))).toBe(false);
  });

  it.each(["block", "flex", "grid"])("defaults to AI left and preserves native result content in a %s layout", (display) => {
    adapter = new GoogleSearchAdapter();
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left" });
    const rcnt = document.getElementById("rcnt")!;
    rcnt.style.display = display;
    const results = document.getElementById("center_col")!;
    const search = document.getElementById("search")!;
    const nativeResult = search.firstElementChild!;
    const markup = search.innerHTML;
    const overview = document.getElementById("ai-overview-block")!;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const overviewPane = document.getElementById("rhs")!;
    expect(overviewPane.contains(overview)).toBe(false);
    expect(overview.hasAttribute("data-myspace-ai-pinned")).toBe(true);
    expect(overviewPane.firstElementChild!.classList.contains("myspace-ai-slot")).toBe(true);
    if (display === "block") {
      expect(overviewPane.nextElementSibling).toBe(results);
    } else {
      expect(results.nextElementSibling).toBe(overviewPane);
    }
    expect(overviewPane.style.gridColumn).toBe("2 / span 12");
    expect(results.style.gridColumn).toBe("14 / -1");
    expect(search.firstElementChild).toBe(nativeResult);
    expect(search.innerHTML).toBe(markup);
    expect(overview.hasAttribute("data-myspace-ai-pinned")).toBe(true);
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right" });
    if (display === "block") {
      // A block layout reorders the panes for the left side, so a side change restores and re-applies.
      expect(overview.parentElement).toBe(results);
      expect(results.hasAttribute("style")).toBe(false);
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    } else {
      // Grid and flex layouts switch sides in place.
      expect(adapter.isTransformed()).toBe(true);
      expect(overview.hasAttribute("data-myspace-ai-pinned")).toBe(true);
    }
    expect(document.getElementById("rhs")!.style.gridColumn).toBe("14 / -1");
    expect(results.style.gridColumn).toBe("2 / span 12");
    adapter.restore();
    expect(overview.nextElementSibling).toBe(search);
  });

  it.each(["flex", "grid"])("switches sides in place to the %s layout a fresh apply produces", (display) => {
    document.getElementById("rcnt")!.style.display = display;
    const results = document.getElementById("center_col")!;
    // jsdom expands and removes background-position inconsistently (Chrome does not); the e2e
    // side-switch test compares the panes exactly.
    const declarations = (pane: HTMLElement) => Object.fromEntries(Array.from(pane.style)
      .filter((name) => !name.startsWith("background-position"))
      .map((name) => [name, `${pane.style.getPropertyValue(name)} ${pane.style.getPropertyPriority(name)}`]));
    const panes = () => [results, document.getElementById("rhs")!].map(declarations);
    const freshLayout = (side: "left" | "right") => {
      const fresh = new GoogleSearchAdapter();
      fresh.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: side });
      expect(fresh.apply(document, fresh.probe(document))).toBe(true);
      const layout = panes();
      fresh.restore();
      return layout;
    };
    const left = freshLayout("left");
    const right = freshLayout("right");
    expect(left).not.toEqual(right);

    adapter = new GoogleSearchAdapter();
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right" });
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left" });
    expect(adapter.isTransformed()).toBe(true);
    expect(adapter.safetyStatus().state).toBe("active");
    expect(panes()).toEqual(left);
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right" });
    expect(panes()).toEqual(right);
    adapter.restore();
    expect(results.hasAttribute("style")).toBe(false);
    expect(document.getElementById("rhs")!.hasAttribute("style")).toBe(false);
  });

  it("places a direct grid overview on the left without changing its original sibling order", () => {
    document.body.innerHTML = `<div id="rcnt" style="display:grid">
      <div id="center_col"><div id="search">Results</div></div>
      <div id="ai-pane"><div id="Odp5De">AI Overview answer</div></div>
    </div>`;
    adapter = new GoogleSearchAdapter();
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left" });
    const pane = document.getElementById("ai-pane")!;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(pane.style.gridColumn).toBe("2 / span 12");
    expect(pane.previousElementSibling?.id).toBe("center_col");
    adapter.restore();
    expect(pane.previousElementSibling?.id).toBe("center_col");
    expect(pane.hasAttribute("style")).toBe(false);
  });

  it.each(["grid", "flex"])("keeps the live AI subtree connected when positioning its native %s pane", (display) => {
    let disconnected = 0;
    const tag = `test-native-${display}-overview`;
    customElements.define(tag, class extends HTMLElement {
      disconnectedCallback() {
        disconnected++;
        // Model a native component disposing its rendered answer when detached.
        this.replaceChildren();
      }
    });
    document.body.innerHTML = `<div id="rcnt" style="display:${display}">
      <${tag} id="native-ai"><div id="Odp5De"><h2>AI Overview</h2><p>Solar answer</p></div></${tag}>
      <div id="center_col"><div id="search">Native results</div></div>
    </div>`;
    adapter = new GoogleSearchAdapter();
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left" });
    const native = document.getElementById("native-ai")!;
    const answer = document.getElementById("Odp5De")!;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(disconnected).toBe(0);
    expect(native.contains(answer)).toBe(true);
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right" });
    expect(adapter.isTransformed()).toBe(true);
    expect(disconnected).toBe(0);
    expect(native.contains(answer)).toBe(true);
    adapter.restore();
  });

  it("returns an ineligible probe after a transformed page becomes narrow, allowing native restoration", () => {
    adapter = new GoogleSearchAdapter();
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left" });
    const originalWidth = window.innerWidth;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 900 });
      expect(adapter.probe(document).status).toBe("ineligible");
      adapter.restore();
      expect(document.querySelector("#center_col > #ai-overview-block")).not.toBeNull();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    }
  });

  it("waits for an answer instead of transforming an empty AI loading shell", () => {
    document.body.innerHTML = `<div id="rcnt">
      <div id="Odp5De"><div class="loading-shell"></div></div>
      <div id="center_col"><div id="search">Results</div></div>
    </div>`;
    expect(adapter.probe(document).status).toBe("ineligible");
    document.getElementById("Odp5De")!.textContent = "AI Overview Solar panels convert sunlight into electricity.";
    expect(adapter.probe(document).status).toBe("eligible");
  });

  it("ignores an AI preload inside a hidden ancestor until Google reveals it", () => {
    document.body.innerHTML = `<div id="rcnt">
      <div id="preload" style="display:none"><div id="Odp5De">AI Overview Solar answer</div></div>
      <div id="center_col"><div id="search">Results</div></div>
    </div>`;
    expect(adapter.probe(document).status).toBe("ineligible");
    document.getElementById("preload")!.style.display = "block";
    expect(adapter.probe(document).status).toBe("eligible");
  });

  it.each(["left", "right"] as const)("does not hide AI content nested in its own native RHS when AI is %s", (side) => {
    document.body.innerHTML = `<div id="rcnt" style="display:grid">
      <div class="M8OgIe" id="native-pane">
        <div id="rhs"><div id="answer-shell"><div id="Odp5De"><h2>AI Overview</h2><p>Solar answer</p></div></div></div>
      </div>
      <div id="center_col"><div id="search">Results</div></div>
    </div>`;
    adapter = new GoogleSearchAdapter(side);
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: side });
    const answer = document.getElementById("Odp5De")!;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(getComputedStyle(document.getElementById("answer-shell")!).display).not.toBe("none");
    expect(document.querySelector("#native-pane #Odp5De")).toBe(answer);
    adapter.restore();
    expect(document.getElementById("answer-shell")!.hasAttribute("style")).toBe(false);
  });

  it("restores the native page if layout styles make the AI answer hidden", () => {
    document.body.innerHTML = `<style>
      #native-pane[data-myspace-managed] #Odp5De { display:none; }
    </style><div id="rcnt" style="display:grid">
      <div id="native-pane"><div id="Odp5De">AI Overview Solar answer</div></div>
      <div id="center_col"><div id="search">Results</div></div>
    </div>`;
    adapter = new GoogleSearchAdapter();
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left" });
    expect(adapter.apply(document, adapter.probe(document))).toBe(false);
    expect(adapter.isTransformed()).toBe(false);
    expect(document.documentElement.dataset.myspaceAdapterState).toBe("restored");
    expect(getComputedStyle(document.getElementById("Odp5De")!).display).not.toBe("none");
    expect(document.getElementById("center_col")!.hasAttribute("style")).toBe(false);
  });

  it("invalidates a cached transformation when Google hides the answer", () => {
    document.body.innerHTML = `<div id="rcnt" style="display:grid">
      <div id="native-pane"><div id="Odp5De">AI Overview Solar answer</div></div>
      <div id="center_col"><div id="search">Results</div></div>
    </div>`;
    adapter = new GoogleSearchAdapter();
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left" });
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    document.getElementById("Odp5De")!.style.display = "none";
    expect(adapter.probe(document)).toMatchObject({ status: "ineligible", reason: "target-invalidated" });
    expect(adapter.isTransformed()).toBe(true);
    adapter.restore();
    expect(adapter.isTransformed()).toBe(false);
    expect(document.getElementById("center_col")!.hasAttribute("style")).toBe(false);
  });

  it("probes eligible when one AI Overview and search results are present", () => {
    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.reason).toBe("transformed");
    expect(probe.target?.id).toBe("ai-overview-block");
  });

  it("probes ineligible when AI Overview is missing", () => {
    document.getElementById("ai-overview-block")?.remove();
    const probe = adapter.probe(document);
    expect(probe.status).toBe("ineligible");
    expect(probe.reason).toBe("target-missing");
  });

  it("probes ambiguous when multiple AI Overviews exist", () => {
    const duplicate = document.getElementById("ai-overview-block")?.cloneNode(true) as HTMLElement;
    duplicate.id = "ai-overview-duplicate";
    document.getElementById("center_col")?.appendChild(duplicate);

    const probe = adapter.probe(document);
    expect(probe.status).toBe("ambiguous");
    expect(probe.reason).toBe("target-ambiguous");
  });

  it("applies restructuring: moves AI Overview to right rail and keeps search results on left", () => {
    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");

    const applied = adapter.apply(document, probe);
    expect(applied).toBe(true);
    expect(adapter.isTransformed()).toBe(true);

    // In canonical layout, the AI Overview stays in its native parent and is pinned over a slot
    // in #rhs on the right rail, so Google's AI Mode handoff always walks the native ancestors.
    const centerCol = document.getElementById("center_col");
    const aiOverview = document.getElementById("ai-overview-block");
    const rhs = document.getElementById("rhs");
    const search = document.getElementById("search");

    expect(rhs?.contains(aiOverview)).toBe(false);
    expect(centerCol?.contains(aiOverview)).toBe(true);
    expect(aiOverview?.hasAttribute("data-myspace-ai-pinned")).toBe(true);
    expect(rhs?.querySelector(":scope > .myspace-ai-slot")).not.toBeNull();
    // Search results remain in #center_col on the left
    expect(centerCol?.contains(search)).toBe(true);
    expect(rhs?.contains(search)).toBe(false);

    // Vertical divider and breathing room
    expect(rhs?.style.backgroundImage).toContain("linear-gradient");
    expect(rhs?.style.backgroundSize).toContain("1px");
    expect(rhs?.style.paddingLeft).toBe("40px");
    expect(centerCol?.style.paddingRight).toBe("40px");

    // Existing right-side divs should be hidden
    const kp = document.getElementById("knowledge-panel");
    const ad = document.getElementById("ad-panel");
    expect(kp?.style.display).toBe("none");
    expect(ad?.style.display).toBe("none");
  });

  it("restores exact initial DOM layout cleanly", () => {
    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    // Now restore
    adapter.restore();
    expect(adapter.isTransformed()).toBe(false);

    const centerCol = document.getElementById("center_col");
    const rhs = document.getElementById("rhs");
    const aiOverview = document.getElementById("ai-overview-block");
    const search = document.getElementById("search");

    // AI Overview returned to #center_col before #search
    expect(centerCol?.contains(aiOverview)).toBe(true);
    expect(centerCol?.contains(search)).toBe(true);
    expect(rhs?.contains(aiOverview)).toBe(false);
    expect(aiOverview?.nextElementSibling?.id).toBe("search");

    // Vertical divider and padding styles cleared
    expect(rhs?.style.backgroundImage).toBe("");
    expect(rhs?.style.backgroundSize).toBe("");
    expect(rhs?.style.paddingLeft).toBe("");
    expect(centerCol?.style.paddingRight).toBe("");

    // Right-side divs restored
    const kp = document.getElementById("knowledge-panel");
    const ad = document.getElementById("ad-panel");
    expect(kp?.style.display).toBe("");
    expect(ad?.style.display).toBe("");
  });

  it("applies dark mode divider color when darkmode attribute is present", () => {
    document.documentElement.setAttribute("data-darkmode", "true");
    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    const rhs = document.getElementById("rhs");
    expect(rhs?.style.backgroundImage).toMatch(/rgb\(60, 64, 67\)|#3c4043/);

    adapter.restore();
    document.documentElement.removeAttribute("data-darkmode");
  });

  it("applies vertical divider and padding in modern CSS grid layout (Case A)", () => {
    document.documentElement.setAttribute("data-darkmode", "false");
    // Setup Modern Google Search DOM
    document.body.innerHTML = `
      <div id="rcnt" style="display: grid;">
        <div class="bzXtMb M8OgIe dRpWwb">
          <div class="YNk70c EjQTId"><span>SafeSearch: Filter</span></div>
          <div id="Odp5De">
            <div class="Kevs9">AI Overview Content</div>
          </div>
        </div>
        <div id="center_col">
          <div id="search">Organic Search Results</div>
        </div>
      </div>
    `;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    const applied = adapter.apply(document, probe);
    expect(applied).toBe(true);

    const bz = document.querySelector(".bzXtMb") as HTMLElement;
    const centerCol = document.getElementById("center_col") as HTMLElement;

    expect(centerCol.style.paddingRight).toBe("40px");
    expect(bz.style.backgroundImage).toContain("linear-gradient");
    expect(bz.style.backgroundSize).toContain("1px");
    expect(bz.style.paddingLeft).toBe("40px");

    adapter.restore();
    expect(centerCol.style.paddingRight).toBe("");
    expect(bz.style.backgroundImage).toBe("");
    expect(bz.style.backgroundSize).toBe("");
    expect(bz.style.paddingLeft).toBe("");
    document.documentElement.removeAttribute("data-darkmode");
  });

  it("registry discovers adapter and respects enable/disable preference", () => {
    const registry = new SiteAdapterRegistry();
    const matching = registry.findMatchingAdapter(new URL("https://www.google.com/search?q=test"));
    expect(matching?.id).toBe("google-search-ai-overview");

    const enabled = registry.isAdapterEnabled(matching!, DEFAULT_PREFERENCES, "www.google.com");
    expect(enabled).toBe(true);

    const disabledPrefs = {
      ...DEFAULT_PREFERENCES,
      siteRestructuringEnabled: false,
    };
    expect(registry.isAdapterEnabled(matching!, disabledPrefs, "www.google.com")).toBe(false);

    const masterDisabledPrefs = {
      ...DEFAULT_PREFERENCES,
      enabled: false,
    };
    expect(registry.isAdapterEnabled(matching!, masterDisabledPrefs, "www.google.com")).toBe(false);

    const adapterDisabledPrefs = {
      ...DEFAULT_PREFERENCES,
      disabledSiteAdapters: ["google-search-ai-overview"],
    };
    expect(registry.isAdapterEnabled(matching!, adapterDisabledPrefs, "www.google.com")).toBe(false);
  });

  it("does not mutate #rcnt display or #center_col float when applied", () => {
    const rcnt = document.getElementById("rcnt")!;
    rcnt.style.display = "block";

    const centerCol = document.getElementById("center_col")!;
    centerCol.style.float = "left";

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");

    adapter.apply(document, probe);

    // #rcnt display should remain untouched ("block"), not forced to "flex"
    expect(rcnt.style.display).toBe("block");
    // #center_col float should remain untouched ("left"), not forced to "none"
    expect(centerCol.style.float).toBe("left");
  });

  it("probes ineligible (destination-unsafe) when viewport is narrower than 1000px", () => {
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 800,
    });

    const probe = adapter.probe(document);
    expect(probe.status).toBe("ineligible");
    expect(probe.reason).toBe("destination-unsafe");

    // Reset innerWidth
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 1440,
    });
  });

  it("ignores organic search results containing 'AI Overview' in their text", () => {
    // Remove the actual AI overview block
    document.getElementById("ai-overview-block")?.remove();

    // Add an organic search result containing the text "AI Overview"
    const rso = document.getElementById("rso")!;
    const organicResult = document.createElement("div");
    organicResult.className = "g";
    organicResult.innerHTML = `<h3>Everything about AI Overview in 2026</h3><p>Article about ai overview features</p>`;
    rso.appendChild(organicResult);

    const probe = adapter.probe(document);
    expect(probe.status).toBe("ineligible");
    expect(probe.reason).toBe("target-missing");
  });

  it("detects AI Overview located inside #search above #rso", () => {
    // Move overview inside #search above #rso (Google's live DOM structure)
    const overview = document.getElementById("ai-overview-block")!;
    const search = document.getElementById("search")!;
    const rso = document.getElementById("rso")!;
    search.insertBefore(overview, rso);

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.target?.id).toBe("ai-overview-block");
  });

  it("detects AI Overview with sparkle emoji and role=heading", () => {
    document.getElementById("ai-overview-block")?.remove();

    const search = document.getElementById("search")!;
    const rso = document.getElementById("rso")!;
    const customAiBlock = document.createElement("div");
    customAiBlock.className = "custom-ai-container";
    customAiBlock.innerHTML = `
      <div role="heading" aria-level="2" class="ai-header">
        <span>✨</span> AI Overview
      </div>
      <div>Detailed summary of MiroFish topic</div>
    `;
    search.insertBefore(customAiBlock, rso);

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.target).toBe(customAiBlock);
  });

  it("waits for an actual streamed answer after the #Odp5De title appears", () => {
    document.getElementById("ai-overview-block")?.remove();

    const centerCol = document.getElementById("center_col")!;
    const odp5de = document.createElement("div");
    odp5de.id = "Odp5De";
    odp5de.innerHTML = `<span class="sparkle">✨</span><span>AI Overview</span>`;
    centerCol.insertBefore(odp5de, centerCol.firstChild);

    const probe = adapter.probe(document);
    expect(probe.status).toBe("ineligible");
    odp5de.insertAdjacentHTML("beforeend", "<p>A short streamed answer.</p>");
    expect(adapter.probe(document).target?.id).toBe("Odp5De");
  });

  it("styles #rhs with float: left, margin-left: 36px, expanded width, and right padding when applied", () => {
    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");

    adapter.apply(document, probe);

    const rhs = document.getElementById("rhs")!;
    expect(rhs.style.display).toBe("block");
    expect(rhs.style.visibility).toBe("visible");
    expect(rhs.style.float).toBe("left");
    expect(rhs.style.marginLeft).toBe("36px");
    expect(rhs.style.width).toBe("calc(100% - 688px)");
    expect(rhs.style.minWidth).toBe("360px");
    expect(rhs.style.maxWidth).toBe("none");
    expect(rhs.style.paddingRight).toBe("40px");
    expect(rhs.style.clear).toBe("none");
  });

  it("detects #Odp5De when placed outside #center_col directly inside #rcnt wrapper", () => {
    document.getElementById("ai-overview-block")?.remove();

    const rcnt = document.getElementById("rcnt")!;
    const wrap = document.createElement("div");
    wrap.className = "bzXtMb M8OgIe dRpWwb";
    wrap.innerHTML = `
      <div class="YNk70c EjQTId">SafeSearch bar</div>
      <div>
        <div data-hveid="test">
          <div id="Odp5De">
            <div role="heading" aria-level="2">AI Overview</div>
            <div>Full live summary text here</div>
          </div>
        </div>
      </div>
    `;
    rcnt.insertBefore(wrap, rcnt.firstChild);

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.target?.id).toBe("Odp5De");
  });

  it("styles modern layout with search results on the left and SafeSearch + AI Overview on the right rail", () => {
    document.getElementById("ai-overview-block")?.remove();

    const rcnt = document.getElementById("rcnt")!;
    rcnt.style.display = "grid";

    const wrap = document.createElement("div");
    wrap.className = "bzXtMb M8OgIe dRpWwb";
    wrap.innerHTML = `
      <div class="YNk70c EjQTId">SafeSearch bar</div>
      <div>
        <div data-hveid="test">
          <div id="Odp5De">
            <div role="heading" aria-level="2">AI Overview</div>
            <div>Full live summary text here</div>
          </div>
        </div>
      </div>
    `;
    rcnt.insertBefore(wrap, rcnt.firstChild);

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");

    adapter.apply(document, probe);

    const centerCol = document.getElementById("center_col")!;
    // CenterCol (search results) is styled on the left
    expect(centerCol.style.gridColumn).toBe("2 / span 12");
    expect(centerCol.style.gridRow).toBe("1");
    // Wrap (SafeSearch + AI Overview) is styled on the right rail
    expect(wrap.style.gridColumn).toBe("14 / -1");
    expect(wrap.style.gridRow).toBe("1");
  });

  it("keeps the blocks Google stacks above the results, such as a stock chart, above both panes", () => {
    // Mirrors live q=broadcom+stock: the entity header and stock chart are #rcnt rows ahead of
    // #center_col, and the AI Overview is a card in #rso. Pinning the panes to row 1 pushed the
    // stock chart below every result.
    document.body.innerHTML = `
      <div id="rcnt" style="display: grid">
        <style>.SLPe5b {}</style>
        <div class="SLPe5b mNh24c"></div>
        <div class="SLPe5b" id="entity-header">Broadcom Inc</div>
        <div class="bzXtMb M8OgIe dRpWwb" id="stock-chart">
          <div class="YNk70c EjQTId"><div class="Kevs9 SLPe5b">355.14 USD</div></div>
        </div>
        <div id="center_col"><div id="search"><div id="rso">
          <div class="ULSxyf" id="ai-card"><div class="MjjYud"><div id="eKIzJc" class="SePcAf"><div class="hdzaWe">
            <p>Broadcom closed at $355.14.</p>
            <div class="Jzkafd" role="button" aria-label="Show more AI Overview"></div>
          </div></div></div></div>
          <div class="MjjYud"><div class="tF2Cxc">Broadcom Inc. (AVGO) Stock Price</div></div>
        </div></div></div>
        <div id="rhs"><div id="jOAHU">Overview</div></div>
      </div>
    `;

    const probe = adapter.probe(document);
    expect(probe.target?.id).toBe("eKIzJc");
    expect(adapter.apply(document, probe)).toBe(true);

    const rhs = document.getElementById("rhs")!;
    expect(rhs.contains(document.getElementById("eKIzJc"))).toBe(false);
    expect(document.getElementById("eKIzJc")!.hasAttribute("data-myspace-ai-pinned")).toBe(true);
    // Three rows stay above the panes: Google's empty spacer, the entity header and the stock chart
    expect(document.getElementById("center_col")!.style.gridRow).toBe("4");
    expect(rhs.style.gridRow).toBe("4");
    const stockChart = document.getElementById("stock-chart")!;
    expect(stockChart.parentElement?.id).toBe("rcnt");
    expect(stockChart.style.gridRow).toBe("");

    adapter.restore();
    expect(document.getElementById("center_col")!.style.gridRow).toBe("");
  });

  it("flattens Google's inner page grid inside the relocated overview even without #Odp5De", () => {
    document.getElementById("ai-overview-block")?.remove();
    const rcnt = document.getElementById("rcnt")!;
    rcnt.style.display = "grid";

    // Mirrors live q=how+do+solar+panels+work: no #Odp5De, the answer sits on .YNk70c > .Kevs9
    const wrap = document.createElement("div");
    wrap.className = "bzXtMb M8OgIe dRpWwb";
    wrap.innerHTML = `
      <div><div class="YNk70c EjQTId" id="inner-grid">
        <div class="Kevs9 SLPe5b"><div class="SePcAf" id="eKIzJc"><div class="hdzaWe">
          <p>Solar panels convert sunlight into electricity.</p>
          <div jsname="rPRdsc" role="button" aria-label="Show more AI Overview" aria-expanded="false"><span>Show more</span></div>
        </div></div></div>
      </div></div>
    `;
    rcnt.insertBefore(wrap, rcnt.firstChild);

    adapter.apply(document, adapter.probe(document));

    const innerGrid = document.getElementById("inner-grid")!;
    expect(wrap.style.gridColumn).toBe("14 / -1");
    expect(innerGrid.style.display).toBe("block");
    expect((wrap.querySelector(".Kevs9") as HTMLElement).style.maxWidth).toBe("100%");

    adapter.restore();
    expect(innerGrid.style.display).toBe("");
  });

  describe("spacing the right AI Overview rail", () => {
    // Live Google at >= 1660px: a 260px left gutter, 20 columns of 36px and the rest on the right
    const resolvedTracks = (first: number, last: number) => `${first}px ${"36px ".repeat(20)}${last}px`;
    const unresolvedTracks = "minmax(0px, 260px) repeat(20, 36px) minmax(0px, 1fr)";

    // jsdom has no layout: report boxes as Google lays them out in a viewport `width` wide
    const layout = { width: 1700 };
    const placeBox = (el: Element, box: () => { left: number; right: number }): void => {
      Object.defineProperty(el, "getBoundingClientRect", {
        configurable: true,
        value: () => {
          const { left, right } = box();
          return { left, right, width: right - left, top: 0, bottom: 0, height: 0, x: left, y: 0, toJSON: () => ({}) };
        },
      });
    };

    beforeEach(() => {
      layout.width = 1700;
      document.body.innerHTML = `
        <div id="searchform" class="YNk70c" style="grid-template-columns: ${resolvedTracks(260, 300)}">
          <a id="logo">Google</a>
        </div>
        <div id="tools-row" class="YNk70c" style="display: none; grid-template-columns: ${unresolvedTracks}"></div>
        <div id="rcnt" style="display: grid; grid-template-columns: ${resolvedTracks(260, 300)}">
          <div class="bzXtMb M8OgIe dRpWwb">
            <div id="Odp5De">
              <div class="YNk70c" id="inner-grid"><div class="Kevs9">AI Overview Content</div></div>
            </div>
          </div>
          <div id="center_col"><div id="search">Organic Search Results</div></div>
        </div>
      `;
      placeBox(document.getElementById("rcnt")!, () => ({ left: 0, right: layout.width }));
      placeBox(document.getElementById("center_col")!, () => ({ left: 280, right: 932 }));
      const rail = document.querySelector(".bzXtMb")!;
      placeBox(rail, () => ({ left: 952, right: layout.width }));
      Object.defineProperty(rail, "clientWidth", { get: () => layout.width - 952 });
      Object.defineProperty(document.getElementById("rcnt")!, "clientWidth", { get: () => layout.width });
      // On wide screens Google hangs the logo 156px left of the results column
      placeBox(document.getElementById("logo")!, () => ({ left: 124, right: 216 }));
    });

    it("keeps native left alignment and page grids untouched when Maximize content space is off", () => {
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);

      expect(document.getElementById("rcnt")!.style.gridTemplateColumns).toBe(resolvedTracks(260, 300));
      expect(document.getElementById("searchform")!.style.gridTemplateColumns).toBe(resolvedTracks(260, 300));
      expect(document.getElementById("tools-row")!.style.gridTemplateColumns).toBe(unresolvedTracks);
      expect((document.querySelector(".bzXtMb") as HTMLElement).style.gridColumn).toBe("14 / -1");
      expect((document.querySelector(".bzXtMb") as HTMLElement).style.paddingRight).toBe("40px");

      adapter.restore();
    });

    it("declines narrow right tracks when Maximize content space is off and succeeds once enabled", () => {
      const narrowTracks = `278px ${"36px ".repeat(12)}170px`;
      document.getElementById("rcnt")!.style.gridTemplateColumns = narrowTracks;
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1120 });
      try {
        const declined = adapter.probe(document);
        expect(declined.status).toBe("ineligible");
        expect(adapter.safetyStatus().reason).toBe("INSUFFICIENT_LAYOUT_SPACE");

        adapter.configure({ ...EDGE_PREFERENCES, googleSearchMaximizeContentSpace: true });
        const eligible = adapter.probe(document);
        expect(eligible.status).toBe("eligible");
        expect(adapter.apply(document, eligible)).toBe(true);
        adapter.restore();
      } finally {
        Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
      }
    });

    const shiftedTracks = (first: number) => `${first}px ${"36px ".repeat(20)}minmax(0px, 1fr)`;
    const narrowedRcntTracks = (first: number) =>
      `${first}px ${"31px ".repeat(12)}${"36px ".repeat(8)}minmax(0px, 1fr)`;

    it("adds space before the overview, shifts left by ~35%, narrows results by ~15%, and keeps page grids aligned", () => {
      adapter.configure({ ...EDGE_PREFERENCES, googleSearchMaximizeContentSpace: true });
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);

      expect(document.getElementById("rcnt")!.style.gridTemplateColumns).toBe(narrowedRcntTracks(162));
      expect(document.getElementById("searchform")!.style.gridTemplateColumns).toBe(shiftedTracks(162));
      expect(document.getElementById("tools-row")!.style.gridTemplateColumns).toBe(shiftedTracks(162));
      expect((document.querySelector(".bzXtMb") as HTMLElement).style.paddingLeft).toBe("106px");
      expect((document.querySelector(".bzXtMb") as HTMLElement).style.paddingRight).toBe("40px");
      // Grids inside the relocated overview are not page grids
      expect(document.getElementById("inner-grid")!.style.gridTemplateColumns).toBe("");

      adapter.restore();
      expect(document.getElementById("rcnt")!.style.gridTemplateColumns).toBe(resolvedTracks(260, 300));
      expect(document.getElementById("searchform")!.style.gridTemplateColumns).toBe(resolvedTracks(260, 300));
      expect(document.getElementById("tools-row")!.style.gridTemplateColumns).toBe(unresolvedTracks);
      expect((document.querySelector(".bzXtMb") as HTMLElement).style.paddingRight).toBe("");
    });

    it("keeps full-width blocks above the results aligned with the shifted page grid", () => {
      adapter.configure({ ...EDGE_PREFERENCES, googleSearchMaximizeContentSpace: true });
      // Mirrors live q=broadcom+stock: the stock chart is an #rcnt row laid out on its own page grid
      document.getElementById("rcnt")!.insertAdjacentHTML(
        "afterbegin",
        `<div id="stock-chart">
          <div class="YNk70c EjQTId" id="stock-grid" style="grid-template-columns: ${resolvedTracks(260, 300)}">
            <div class="Kevs9">355.14 USD</div>
          </div>
        </div>`,
      );

      adapter.apply(document, adapter.probe(document));

      expect(document.getElementById("stock-grid")!.style.gridTemplateColumns).toBe(shiftedTracks(162));
      expect(document.getElementById("inner-grid")!.style.gridTemplateColumns).toBe("");

      adapter.restore();
      expect(document.getElementById("stock-grid")!.style.gridTemplateColumns).toBe(resolvedTracks(260, 300));
    });

    it("caps the rail text on wide screens and reduces the extra gap when space gets tight", () => {
      adapter.configure({ ...EDGE_PREFERENCES, googleSearchMaximizeContentSpace: true });
      adapter.apply(document, adapter.probe(document));
      const rail = document.querySelector<HTMLElement>(".bzXtMb")!;

      layout.width = 2560;
      window.dispatchEvent(new Event("resize"));
      expect(rail.style.paddingLeft).toBe("228px");
      expect(rail.style.paddingRight).toBe("778px");
      expect(document.getElementById("searchform")!.style.gridTemplateColumns).toBe(shiftedTracks(162));

      layout.width = 1350;
      window.dispatchEvent(new Event("resize"));
      expect(rail.style.paddingLeft).toBe("53px");
      expect(rail.style.paddingRight).toBe("27px");

      adapter.restore();
      layout.width = 1700;
      window.dispatchEvent(new Event("resize"));
      expect(document.getElementById("searchform")!.style.gridTemplateColumns).toBe(resolvedTracks(260, 300));
    });

    it("shifts non-grid search bar and top tab bar containers left by ~35% and narrows results by ~15% on 5-track 2026-12 grids", () => {
      const tracks5 = "226.5px 708px 76px 428px 226.5px";
      document.body.innerHTML = `
        <div id="searchform"><div class="tsf" style="margin-left: 226.5px">Search bar</div></div>
        <div id="visible-navigation" style="margin-left: 226.5px">
          <a href="/search?q=solar">All</a><a href="/search?q=solar&udm=2">Videos</a><div id="hdtb-tls" role="button">Tools</div>
        </div>
        <div id="rcnt" class="YNk70c" style="display: grid; grid-template-columns: ${tracks5}">
          <div class="SLPe5b"><div id="Odp5De"><div id="eKIzJc">AI Overview Content</div></div></div>
          <div id="center_col"><div id="search">Organic Search Results</div></div>
        </div>
      `;
      placeBox(document.getElementById("rcnt")!, () => ({ left: 0, right: 1665 }));
      placeBox(document.getElementById("center_col")!, () => ({ left: 226.5, right: 934.5 }));
      const rail = document.querySelector(".SLPe5b")!;
      placeBox(rail, () => ({ left: 934.5, right: 1665 }));
      Object.defineProperty(rail, "clientWidth", { get: () => 730.5 });
      Object.defineProperty(document.getElementById("rcnt")!, "clientWidth", { get: () => 1665 });

      adapter.configure({ ...EDGE_PREFERENCES, googleSearchMaximizeContentSpace: true });
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);

      expect(document.getElementById("rcnt")!.style.gridTemplateColumns).toBe("147.5px 602px 76px 428px minmax(0px, 1fr)");
      expect((document.querySelector("#searchform .tsf") as HTMLElement).style.marginLeft).toBe("147.5px");
      expect(document.getElementById("visible-navigation")!.style.marginLeft).toBe("147.5px");

      adapter.restore();
      expect(document.getElementById("rcnt")!.style.gridTemplateColumns).toBe(tracks5);
      expect((document.querySelector("#searchform .tsf") as HTMLElement).style.marginLeft).toBe("226.5px");
      expect(document.getElementById("visible-navigation")!.style.marginLeft).toBe("226.5px");
    });

    it("attaches dual-edge resize handles to Google's AI Overview and applies remembered width", () => {
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1700 });
      try {
        adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewWidthPct: 580 / 17 });
        expect(adapter.apply(document, adapter.probe(document))).toBe(true);

        const rail = document.querySelector<HTMLElement>(".bzXtMb")!;
        expect(rail.style.width).toBe("580px");
        expect(rail.style.maxWidth).toBe("580px");
        expect(rail.querySelector('[data-altview-ai-resize="true"][data-edge="left"]')).not.toBeNull();
        expect(rail.querySelector('[data-altview-ai-resize="true"][data-edge="right"]')).not.toBeNull();

        adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewWidthPct: 680 / 17 });
        expect(rail.style.width).toBe("680px");
        expect(rail.style.getPropertyValue("--altview-resize-left")).toBe("40px");
        expect(rail.style.getPropertyValue("--altview-resize-right")).toBe("40px");

        // Simulate opening config side panel (narrowing viewport) and closing it again (restoring width)
        Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1200 });
        adapter.configure({ ...EDGE_PREFERENCES, googleSearchMaximizeContentSpace: true, googleSearchAiOverviewWidthPct: 680 / 17 });
        expect(adapter.apply(document, adapter.probe(document))).toBe(true);
        window.dispatchEvent(new Event("resize"));
        Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1700 });
        window.dispatchEvent(new Event("resize"));
        expect(rail.style.width).toBe("680px");

        adapter.restore();
        expect(rail.querySelector("[data-altview-ai-resize]")).toBeNull();
      } finally {
        Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
      }
    });
  });

  it("does not click button if already expanded (aria-expanded=true)", () => {
    const btn = document.getElementById("show-more-button") as HTMLButtonElement;
    btn.setAttribute("aria-expanded", "true");
    btn.textContent = "Show less";
    let clicks = 0;
    btn.addEventListener("click", () => {
      clicks++;
    });

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    expect(clicks).toBe(0);
    adapter.restore();
  });

  it("stops watching after 3 seconds without errors when no button appears", async () => {
    document.getElementById("show-more-button")?.remove();
    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    await new Promise((resolve) => setTimeout(resolve, 100));
    adapter.restore();
  });

  // Mirrors live Google for knowledge-card queries (q=jirachi+pokemon): the AI answer has no visible
  // "AI Overview" title and is embedded in a "Featured results" card inside #rso.
  const untitledAiAnswerHtml = `
    <div id="rcnt">
      <div id="center_col">
        <div id="search">
          <div id="rso">
            <div class="ULSxyf" id="knowledge-card"><div class="e8Ck0d" aria-label="Featured results">
              <div id="entity-header"><h2>Jirachi</h2></div>
              <div class="DyLH2">
                <div class="SePcAf" id="eKIzJc">
                  <div class="AQisZb">
                    <div class="hdzaWe">
                      <div jscontroller="AkrxPe">
                        <div class="h7Tj7e" style="height: 144px; max-height: 144px;">
                          <div id="m-x-content">
                            <p>Jirachi is a dual-type Steel/Psychic Mythical Pokemon.</p>
                            <div class="OS7YA" style="display: none;">
                              <textarea placeholder="Ask anything" aria-label="Ask anything"></textarea>
                            </div>
                          </div>
                          <div class="lACQkd"><div class="zNsLfb">
                            <div jsname="rPRdsc" class="Jzkafd" role="button" jsaction="trigger.OiPALb"
                                 aria-label="Show more AI Overview" aria-expanded="false">
                              <div class="in7vHe"><div class="niO4u"><span>Show more</span></div></div>
                            </div>
                          </div></div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div></div>
            <div class="MjjYud"><div class="tF2Cxc"><a href="#"><h3>Bulbapedia</h3></a><cite>bulbapedia</cite></div></div>
          </div>
        </div>
      </div>
      <div id="rhs"><div id="knowledge-panel">Type: Psychic, Steel</div></div>
    </div>
  `;

  it("moves only the untitled AI answer while keeping its native entity card in results", () => {
    document.body.innerHTML = untitledAiAnswerHtml;
    const card = document.getElementById("knowledge-card")!;
    const originalParent = card.parentElement!;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.target?.id).toBe("eKIzJc");

    adapter.apply(document, probe);

    // The answer is pinned in the rail without leaving its card; entity context stays with results.
    const rhs = document.getElementById("rhs")!;
    expect(rhs.contains(card)).toBe(false);
    expect(document.querySelector("#rso #entity-header")).not.toBeNull();
    expect(card.contains(document.getElementById("eKIzJc"))).toBe(true);
    expect(document.getElementById("eKIzJc")!.hasAttribute("data-myspace-ai-pinned")).toBe(true);
    expect(document.getElementById("knowledge-panel")!.style.display).toBe("none");
    expect(document.querySelector("#center_col #rso .tF2Cxc")).not.toBeNull();

    adapter.restore();
    expect(card.parentElement).toBe(originalParent);
    expect(card.contains(document.getElementById("eKIzJc"))).toBe(true);
    expect(originalParent.firstElementChild).toBe(card);
    expect(document.getElementById("knowledge-panel")!.style.display).toBe("");
  });

  // Live Google (q=flutter+vs+tauri): the expander is rendered before the answer streams in. A
  // click then is swallowed and the control stays dead, even for the user's own clicks.
  it("keeps a .hdzaWe block without an AI answer expander in its native position", () => {
    document.body.innerHTML = untitledAiAnswerHtml;
    document.querySelector(".lACQkd")!.remove();

    const probe = adapter.probe(document);
    expect(probe.status).toBe("ineligible");
    expect(probe.targets).toBeUndefined();
    expect(document.querySelector("#rso #knowledge-card")).not.toBeNull();
  });

  // Mirrors live Google for q=weather+tokyo / q=usd+to+inr: no AI Overview, custom answers are
  // .ULSxyf blocks (sometimes nested in a wrapper next to web results), web results are .MjjYud > .tF2Cxc.
  const customAnswersHtml = `
    <div id="rcnt">
      <div id="center_col">
        <div id="search">
          <div id="rso">
            <div class="ULSxyf" id="weather"><h2>Weather Result</h2><div>82°F Sunny</div></div>
            <div class="MjjYud" id="web-1"><div class="tF2Cxc"><a href="#"><h3>Weather.com</h3></a><cite>weather.com</cite></div></div>
            <div id="mixed-wrapper">
              <div class="ULSxyf" id="paa"><h2>People also ask</h2><div class="ULSxyf">Is it rainy season?</div></div>
              <div class="MjjYud" id="web-2"><div class="tF2Cxc"><a href="#"><h3>BBC Weather</h3></a><cite>bbc.com</cite></div></div>
            </div>
            <div class="ULSxyf" id="hidden-block" style="display: none;">Hidden module</div>
            <div class="ULSxyf" id="block-with-web-result"><div class="tF2Cxc"><a href="#"><h3>Odd</h3></a><cite>x</cite></div></div>
          </div>
        </div>
      </div>
    </div>
  `;

  const relatedSearchesHtml = `<section id="related-searches" style="margin-top:24px">
  <div><h2>People also search for</h2><button aria-label="More related search options">⋮</button></div>
  <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">
    <a href="/search?q=solar+batteries&amp;source=related" style="display:block;padding:12px;border-radius:20px;background:#f1f3f4">Solar batteries</a>
    <a href="/search?q=solar+panel+cost&amp;source=related" style="display:block;padding:12px;border-radius:20px;background:#f1f3f4">Solar panel cost</a>
    <a href="/search?q=home+solar+installation&amp;source=related" style="display:block;padding:12px;border-radius:20px;background:#f1f3f4">Home solar installation</a>
  </div>
</section>`;
  const relatedSearchPage = `<div id="rcnt"><div id="center_col"><div id="search"><div id="rso">
    <div class="MjjYud"><div class="tF2Cxc"><a href="https://www.energy.gov/solar"><h3>Solar energy</h3></a><p>Native result snippet.</p></div></div>
  </div></div><div id="botstuff"><div id="bres">${relatedSearchesHtml}</div>
    <nav id="pagination"><a href="/search?q=solar&amp;start=10">Next</a></nav>
  </div></div></div>`;

  it.each([
    { display: "block", side: "left" as const },
    { display: "flex", side: "left" as const },
    { display: "grid", side: "right" as const },
  ])("puts native related searches in their Tools row dropdown without AI in a $display layout (AI preference: $side)", ({ display, side }) => {
    adapter = new GoogleSearchAdapter(side);
    adapter.configure({ ...SIDE_PREFERENCES, googleSearchAiOverviewSide: side });
    document.body.innerHTML = relatedSearchPage;
    document.getElementById("rcnt")!.style.display = display;
    const nativeMarkup = document.body.innerHTML;
    const module = document.getElementById("related-searches")!;
    const moduleContent = module.innerHTML;
    const results = document.getElementById("rso")!;
    const resultContent = results.innerHTML;
    const firstLink = module.querySelector<HTMLAnchorElement>("a")!;
    const href = firstLink.getAttribute("href");
    const click = vi.fn((event: Event) => event.preventDefault());
    firstLink.addEventListener("click", click);
    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.targets).toEqual([module]);
    expect(adapter.apply(document, probe)).toBe(true);
    // Related searches are links, so they keep a dropdown even when a side column has room.
    expect(document.getElementById("myspace-google-related-panel")!.contains(module)).toBe(true);
    expect(document.getElementById("myspace-google-side")).toBeNull();
    expect(document.getElementById("center_col")!.hasAttribute("style")).toBe(false);
    expect(module.innerHTML).toBe(moduleContent);
    expect(results.innerHTML).toBe(resultContent);
    expect(firstLink.getAttribute("href")).toBe(href);
    expect(document.getElementById("pagination")!.parentElement!.id).toBe("botstuff");
    firstLink.click();
    expect(click).toHaveBeenCalledTimes(1);
    adapter.probe(document);
    expect(document.querySelectorAll("#myspace-google-related-panel #related-searches")).toHaveLength(1);
    adapter.restore();
    expect(document.body.innerHTML).toBe(nativeMarkup);
  });

  it("recognizes the Related searches label outside rso and keeps pagination out of the rail", () => {
    adapter.configure(SIDE_PREFERENCES);
    document.body.innerHTML = relatedSearchPage.replace("People also search for", "Related searches");
    // The section sits in #botstuff, outside #rso. (A results page without #rso at all is drift now: see google-roles.test.ts.)
    const probe = adapter.probe(document);
    expect(probe.targets?.map((node) => node.id)).toEqual(["related-searches"]);
    expect(adapter.apply(document, probe)).toBe(true);
    expect(document.querySelector("#myspace-google-related-panel #related-searches")).not.toBeNull();
    expect(document.querySelector("#myspace-google-related-panel #pagination")).toBeNull();
  });

  it("moves Questions to the side column and related searches to their dropdown, keeping other answers native", () => {
    adapter.configure(SIDE_PREFERENCES);
    document.body.innerHTML = customAnswersHtml;
    document.getElementById("rso")!.insertAdjacentHTML("beforeend", relatedSearchesHtml.replace("<section ", '<section class="ULSxyf" '));
    const probe = adapter.probe(document);
    expect(probe.targets?.map((node) => node.id)).toEqual(["paa", "related-searches"]);
    expect(adapter.apply(document, probe)).toBe(true);
    expect(Array.from(document.getElementById("myspace-google-side")!.children).map((node) => node.id)).toEqual(["paa"]);
    expect(document.querySelector("#myspace-google-related-panel #related-searches")).not.toBeNull();
    expect(document.querySelector("#rso #weather")).not.toBeNull();
    expect(document.querySelector("#rso #web-1")).not.toBeNull();
    expect(document.querySelector("#rso #web-2")).not.toBeNull();
    expect(document.getElementById("myspace-google-paa")).toBeNull();
  });

  it("puts related searches that arrive after Questions were placed in their dropdown", () => {
    adapter.configure(SIDE_PREFERENCES);
    document.body.innerHTML = customAnswersHtml;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    document.getElementById("center_col")!.insertAdjacentHTML("beforeend", `<div id="bres">${relatedSearchesHtml}</div>`);
    expect(adapter.probe(document)).toMatchObject({ status: "eligible", reason: "transformed" });
    adapter.amend(document);
    expect(Array.from(document.getElementById("myspace-google-side")!.children).map((node) => node.id)).toEqual(["paa"]);
    expect(document.querySelector("#myspace-google-related-panel #related-searches")).not.toBeNull();
    adapter.restore();
    expect(document.querySelector("#bres > #related-searches")).not.toBeNull();
    expect(document.querySelector("#mixed-wrapper > #paa")).not.toBeNull();
    expect(document.getElementById("myspace-google-side")).toBeNull();
  });

  it("gives a late AI Overview priority and falls back again when Google removes it", () => {
    adapter = new GoogleSearchAdapter("left");
    adapter.configure({ ...SIDE_PREFERENCES, googleSearchAiOverviewSide: "left" });
    document.body.innerHTML = relatedSearchPage;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    document.getElementById("center_col")!.insertAdjacentHTML("afterbegin",
      '<div id="Odp5De"><h2>AI Overview</h2><p>Generated solar energy explanation.</p></div>');
    const ai = document.getElementById("Odp5De")!;
    const aiProbe = (() => {
      expect(adapter.probe(document)).toMatchObject({ status: "ineligible", reason: "target-invalidated" });
      adapter.restore();
      return adapter.probe(document);
    })();
    expect(aiProbe.target).toBe(ai);
    expect(aiProbe.targets).toBeUndefined();
    expect(document.querySelector("#bres > #related-searches")).not.toBeNull();
    expect(adapter.apply(document, aiProbe)).toBe(true);
    expect(ai.hasAttribute("data-myspace-ai-pinned")).toBe(true);
    expect(document.querySelector("#rhs > .myspace-ai-slot")).not.toBeNull();
    expect(document.getElementById("rhs")!.style.gridColumn).toBe("2 / span 12");
    ai.remove();
    const fallbackProbe = (() => {
      expect(adapter.probe(document)).toMatchObject({ status: "ineligible", reason: "target-invalidated" });
      adapter.restore();
      return adapter.probe(document);
    })();
    expect(document.getElementById("Odp5De")).toBeNull();
    expect(fallbackProbe.target?.id).toBe("related-searches");
    expect(adapter.apply(document, fallbackProbe)).toBe(true);
    expect(document.getElementById("center_col")!.hasAttribute("style")).toBe(false);
    expect(document.querySelector("#myspace-google-related-panel #related-searches")).not.toBeNull();
  });

  it("moves related searches to the top-right hover menu before Any time when an AI Overview is present, and keeps them inline when disabled", () => {
    adapter.configure({ ...SIDE_PREFERENCES, googleSearchAiOverviewSide: "right", googleSearchRelatedSearchesPopup: true });
    document.getElementById("center_col")!.insertAdjacentHTML("beforeend", `<div id="bres">${relatedSearchesHtml}</div>`);
    const markup = document.body.innerHTML;
    expect(adapter.probe(document).targets).toBeUndefined();
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.querySelector("#myspace-google-related-panel #related-searches")).not.toBeNull();
    const toolbar = document.getElementById("myspace-google-search-options")!;
    const children = Array.from(toolbar.children).map((node) => node.id);
    expect(children.indexOf("myspace-google-related")).toBeGreaterThanOrEqual(0);
    expect(children.indexOf("myspace-google-time-filter")).toBeGreaterThan(children.indexOf("myspace-google-related"));
    expect(document.querySelector("#rhs #related-searches")).toBeNull();
    expect(document.getElementById("myspace-google-side")).toBeNull();
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);

    adapter.configure({ ...SIDE_PREFERENCES, googleSearchAiOverviewSide: "right", googleSearchRelatedSearchesPopup: false });
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.querySelector("#bres #related-searches")).not.toBeNull();
    expect(document.getElementById("myspace-google-related")).toBeNull();
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it("includes Find related products & services alongside People also search for in the Related searches menu", () => {
    adapter.configure({ ...SIDE_PREFERENCES, googleSearchAiOverviewSide: "right", googleSearchRelatedSearchesPopup: true });
    const relatedProductsHtml =
      '<div class="MjjYud" id="related-products"><div class="ULSxyf"><h2><style>.x{}</style>Find related products &amp; services</h2><p>Pipe wrench</p></div></div>';
    document.getElementById("rso")!.insertAdjacentHTML("beforeend", relatedProductsHtml);
    document.getElementById("center_col")!.insertAdjacentHTML("beforeend", `<div id="bres">${relatedSearchesHtml}</div>`);
    const markup = document.body.innerHTML;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const panel = document.getElementById("myspace-google-related-panel")!;
    expect(panel.querySelector("#related-products")).not.toBeNull();
    expect(panel.querySelector("#related-searches")).not.toBeNull();
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it.each(["hidden", "article", "external", "empty"])("does not create a related-search rail from a %s candidate", (kind) => {
    adapter.configure(SIDE_PREFERENCES);
    document.body.innerHTML = relatedSearchPage;
    const module = document.getElementById("related-searches")!;
    if (kind === "hidden") module.hidden = true;
    if (kind === "article") module.className = "g";
    if (kind === "external") module.querySelectorAll("a").forEach((link, i) => { link.href = `https://example.com/search?q=${i}`; });
    if (kind === "empty") module.querySelectorAll("a").forEach((link) => { link.href = "/search?q="; });
    const nativeMarkup = document.body.innerHTML;
    expect(adapter.probe(document).status).toBe("ineligible");
    expect(document.body.innerHTML).toBe(nativeMarkup);
    expect(document.getElementById("rhs")).toBeNull();
  });

  it("keeps related searches native on narrow screens", () => {
    document.body.innerHTML = relatedSearchPage;
    const width = window.innerWidth;
    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 900 });
      const nativeMarkup = document.body.innerHTML;
      expect(adapter.probe(document).status).toBe("ineligible");
      expect(document.body.innerHTML).toBe(nativeMarkup);
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it.each([false, true])("keeps native People also ask in results with AI Overview (direct grid rail: %s)", (direct) => {
    if (direct) {
      document.body.innerHTML = `
        <div id="rcnt" style="display: grid">
          <div id="overview-rail"><div id="Odp5De"><h2>AI Overview</h2><p>Answer</p></div></div>
          <div id="center_col"><div id="search"><div id="rso"><div class="g">Result</div></div></div></div>
        </div>`;
    }
    const rso = document.getElementById("rso")!;
    rso.insertAdjacentHTML("afterbegin", `
      <div class="ULSxyf" id="paa" style="margin-top: 7px">
        <h2 role="heading">People also ask</h2>
        <button id="question" aria-expanded="false">Show more</button><p id="answer" hidden>Because.</p>
      </div>`);
    const paa = document.getElementById("paa")!;
    const nextSibling = paa.nextSibling;
    const question = document.getElementById("question")!;
    let clicks = 0;
    question.addEventListener("click", () => {
      clicks++;
      question.setAttribute("aria-expanded", "true");
      document.getElementById("answer")!.hidden = false;
    });

    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const rail = document.getElementById(direct ? "overview-rail" : "rhs")!;
    expect(document.getElementById("myspace-google-paa")).toBeNull();
    expect(rail.contains(paa)).toBe(false);
    expect(paa.parentElement).toBe(rso);
    expect(paa.style.marginTop).toBe("7px");
    expect(clicks).toBe(0);
    question.click();
    expect(clicks).toBe(1);
    expect(document.getElementById("answer")!.hidden).toBe(false);

    adapter.probe(document);
    adapter.probe(document);
    expect(paa.parentElement).toBe(rso);
    adapter.restore();
    expect(paa.parentElement).toBe(rso);
    expect(paa.nextSibling).toBe(nextSibling);
    expect(paa.getAttribute("style")).toBe("margin-top: 7px");
    expect(document.getElementById("myspace-google-paa")).toBeNull();
  });

  it("keeps People also ask inline when it arrives after the overview was placed", () => {
    adapter.apply(document, adapter.probe(document));
    document.getElementById("rso")!.insertAdjacentHTML("beforeend", `
      <div class="ULSxyf" id="late-paa"><h2>People also ask</h2><button>Why?</button></div>`);

    expect(adapter.probe(document).status).toBe("eligible");
    expect(document.querySelector("#rso > #late-paa")).not.toBeNull();
    adapter.amend(document);
    expect(document.querySelector("#rso > #late-paa")).not.toBeNull();
    expect(document.getElementById("myspace-google-paa")).toBeNull();
    adapter.restore();
    expect(document.querySelector("#rso > #late-paa")).not.toBeNull();
  });

  it("keeps hidden modules and organic results mentioning People also ask in the results column", () => {
    document.getElementById("rso")!.insertAdjacentHTML("beforeend", `
      <div class="ULSxyf" id="hidden-paa" style="display:none"><h2>People also ask</h2></div>
      <div class="ULSxyf" id="paa-article"><div class="tF2Cxc"><h3>People also ask</h3></div></div>`);
    adapter.apply(document, adapter.probe(document));
    expect(document.querySelector("#rso #hidden-paa")).not.toBeNull();
    expect(document.querySelector("#rso #paa-article")).not.toBeNull();
    adapter.restore();
  });

  it("places People also ask alone in a popover without creating an empty rail", () => {
    document.body.innerHTML = customAnswersHtml;
    document.getElementById("weather")!.remove();
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.querySelector("#myspace-google-paa-panel > #paa")).not.toBeNull();
    expect(document.getElementById("rhs")).toBeNull();
    expect(document.getElementById("center_col")!.hasAttribute("style")).toBe(false);
    adapter.restore();
    expect(document.querySelector("#mixed-wrapper > #paa:first-child")).not.toBeNull();
    expect(document.getElementById("rhs")).toBeNull();
  });

  it("keeps unknown modules and weather native without creating an empty rail", () => {
    document.body.innerHTML = customAnswersHtml;
    const weather = document.getElementById("weather")!;
    const paa = document.getElementById("paa")!;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.targets).toEqual([paa]);

    expect(adapter.apply(document, probe)).toBe(true);

    expect(document.getElementById("rhs")).toBeNull();
    expect(document.querySelector("#rso #weather")).toBe(weather);
    expect(document.querySelector("#myspace-google-paa-panel > #paa")).toBe(paa);

    // Standard web results, and anything holding one, stay in the left column
    expect(document.querySelector("#rso #web-1")).not.toBeNull();
    expect(document.querySelector("#rso #mixed-wrapper #web-2")).not.toBeNull();
    expect(document.querySelector("#rso #block-with-web-result")).not.toBeNull();
    expect(document.querySelector("#rso #hidden-block")).not.toBeNull();

    adapter.restore();
    expect(document.getElementById("rhs")).toBeNull();
    expect(document.getElementById("rso")!.firstElementChild).toBe(weather);
    expect(document.getElementById("mixed-wrapper")!.firstElementChild).toBe(paa);
  });

  it("preserves existing right-rail content without mixing it with unknown answers", () => {
    document.body.innerHTML = customAnswersHtml;
    document
      .getElementById("rcnt")!
      .insertAdjacentHTML("beforeend", `<div id="rhs"><div id="knowledge-panel">Tokyo</div></div>`);

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    const rail = document.getElementById("rhs")!;
    const panel = document.getElementById("knowledge-panel")!;
    expect(panel.style.display).toBe("");
    expect(Array.from(rail.children).map((el) => el.id)).toEqual(["knowledge-panel"]);
    expect(document.querySelector("#rso #weather")).not.toBeNull();

    adapter.restore();
    expect(Array.from(rail.children)).toEqual([panel]);
  });

  it("recognizes a late AI Overview while keeping native weather in results", () => {
    document.body.innerHTML = customAnswersHtml;
    const weather = document.getElementById("weather")!;
    adapter.apply(document, adapter.probe(document));
    expect(document.getElementById("rhs")).toBeNull();
    expect(document.querySelector("#rso #weather")).toBe(weather);

    // AI Overview streams in above the results
    document.getElementById("rso")!.insertAdjacentHTML(
      "afterbegin",
      `<div class="ULSxyf" id="ai-card"><div class="hdzaWe"><p>Tokyo is sunny today.</p>
        <div jsname="rPRdsc" role="button" aria-label="Show more AI Overview" aria-expanded="false"><span>Show more</span></div>
      </div></div>`,
    );

    const probe = (() => {
      expect(adapter.probe(document)).toMatchObject({ status: "ineligible", reason: "target-invalidated" });
      adapter.restore();
      return adapter.probe(document);
    })();
    expect(probe.status).toBe("eligible");
    expect(probe.target?.classList.contains("hdzaWe")).toBe(true);
    expect(probe.targets).toBeUndefined();

    // Custom answers went back to the left column before the AI Overview takes the rail
    expect(document.querySelector("#rso #weather")).not.toBeNull();
    adapter.apply(document, probe);
    expect(probe.target?.hasAttribute("data-myspace-ai-pinned")).toBe(true);
    expect(document.querySelector("#rhs > .myspace-ai-slot")).not.toBeNull();
    expect(document.querySelector("#rso #weather")).not.toBeNull();

    adapter.restore();
  });

  it("preserves conversational 'Ask anything' follow-up input box and containers inside AI Overview without hiding them", () => {
    const aiOverview = document.getElementById("ai-overview-block")!;
    aiOverview.innerHTML = `
      <h2>AI Overview</h2>
      <div class="h7Tj7e" style="height: 383px; max-height: 383px;">
        <p>Overview summary text</p>
      </div>
      <div class="lACQkd">
        <div class="zNsLfb">
          <div jsname="follow" class="follow-up-bar" data-component="follow-up">
            <button aria-label="Add image">+</button>
            <input type="text" placeholder="Ask anything" aria-label="Ask anything" />
            <button aria-label="Microphone">mic</button>
          </div>
        </div>
      </div>
    `;

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    const input = aiOverview.querySelector('input[placeholder="Ask anything"]') as HTMLInputElement;
    const followUpBar = aiOverview.querySelector(".follow-up-bar") as HTMLElement;
    const wrapper = aiOverview.querySelector(".lACQkd") as HTMLElement;

    expect(input).not.toBeNull();
    expect(wrapper.style.display).not.toBe("none");
    expect(followUpBar.style.display).not.toBe("none");

    adapter.restore();
  });

  it("matches() returns false for AI Mode (udm=50) and Web Mode (udm=14)", () => {
    expect(adapter.matches(new URL("https://www.google.com/search?q=test&udm=50"))).toBe(false);
    expect(adapter.matches(new URL("https://www.google.com/search?q=test&udm=14"))).toBe(false);
    expect(adapter.matches(new URL("https://www.google.com/search?q=test"))).toBe(true);
  });

  it("probe() returns ineligible (route-mismatch) when page active tab indicates AI Mode", () => {
    const activeTab = document.createElement("div");
    activeTab.setAttribute("role", "tab");
    activeTab.setAttribute("aria-selected", "true");
    activeTab.textContent = "AI Mode";
    document.body.appendChild(activeTab);

    const probe = adapter.probe(document);
    expect(probe.status).toBe("ineligible");
    expect(probe.reason).toBe("route-mismatch");

    activeTab.remove();
  });

  it("does not move 'These are results for' or 'Search instead for' to right rail in modern grid layout (Case A)", () => {
    document.body.innerHTML = `
      <div id="rcnt" style="display: grid;">
        <div class="bzXtMb M8OgIe dRpWwb">
          <div id="taw">
            <div id="topstuff">
              <div class="card-section">
                <span>These are results for <b>react</b></span>
                <div>Search instead for <a href="/search?q=reacct">reacct</a></div>
              </div>
            </div>
          </div>
          <div class="YNk70c EjQTId"><span>SafeSearch: Filter</span></div>
          <div id="Odp5De">
            <div class="Kevs9">AI Overview Content</div>
          </div>
        </div>
        <div id="center_col">
          <div id="search">Organic Search Results</div>
        </div>
      </div>
    `;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    const applied = adapter.apply(document, probe);
    expect(applied).toBe(true);

    const bz = document.querySelector(".bzXtMb") as HTMLElement;
    const centerCol = document.getElementById("center_col") as HTMLElement;
    const taw = document.getElementById("taw") as HTMLElement;
    const topstuff = document.getElementById("topstuff") as HTMLElement;
    const odp = document.getElementById("Odp5De") as HTMLElement;

    // Search suggestions are kept on the left in #center_col
    expect(centerCol.contains(taw)).toBe(true);
    expect(centerCol.contains(topstuff)).toBe(true);
    expect(bz.contains(taw)).toBe(false);
    expect(bz.contains(topstuff)).toBe(false);

    // AI Overview remains on the right rail inside .bzXtMb
    expect(bz.contains(odp)).toBe(true);
    expect(centerCol.contains(odp)).toBe(false);

    // Whitespace padding is 40px on both sides of divider line
    expect(centerCol.style.paddingRight).toBe("40px");
    expect(bz.style.paddingLeft).toBe("40px");

    // Restore puts suggestions back into .bzXtMb before Odp5De
    adapter.restore();
    expect(bz.contains(taw)).toBe(true);
    expect(bz.contains(topstuff)).toBe(true);
    expect(centerCol.contains(taw)).toBe(false);
    expect(centerCol.style.paddingRight).toBe("");
    expect(bz.style.paddingLeft).toBe("");
  });

  it("excludes 'These are results for' and 'Search instead for' from custom answers and leaves them on left", () => {
    document.body.innerHTML = `
      <div id="rcnt">
        <div id="center_col">
          <div id="search">
            <div id="rso">
              <div class="ULSxyf" id="spell-block">
                <div id="topstuff">
                  <span>These are results for <b>react</b></span>
                  <div>Search instead for <a href="/search?q=reacct">reacct</a></div>
                </div>
              </div>
              <div class="ULSxyf" id="weather-block">
                <h2>Weather Result</h2>
                <div>82&deg;F Sunny</div>
              </div>
              <div class="MjjYud">
                <div class="tF2Cxc" data-snc="1">
                  <h3>React Documentation</h3>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("ineligible");
    expect(adapter.apply(document, probe)).toBe(false);

    const centerCol = document.getElementById("center_col") as HTMLElement;
    const spellBlock = document.getElementById("spell-block") as HTMLElement;
    const weatherBlock = document.getElementById("weather-block") as HTMLElement;

    expect(document.getElementById("rhs")).toBeNull();
    expect(centerCol.contains(weatherBlock)).toBe(true);
    expect(centerCol.contains(spellBlock)).toBe(true);
    expect(centerCol.hasAttribute("style")).toBe(false);

    adapter.restore();
    expect(document.getElementById("rso")?.contains(weatherBlock)).toBe(true);
  });

  it("does not treat a lone search suggestion block as a custom answer (avoids unwanted two-column split)", () => {
    document.body.innerHTML = `
      <div id="rcnt">
        <div id="center_col">
          <div id="search">
            <div id="rso">
              <div class="ULSxyf" id="spell-block">
                <div class="card-section">
                  <span>These are results for <b>react</b></span>
                  <div>Search instead for <a href="/search?q=reacct">reacct</a></div>
                </div>
              </div>
              <div class="MjjYud">
                <div class="tF2Cxc" data-snc="1">
                  <h3>React Documentation</h3>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const probe = adapter.probe(document);
    // Since the only non-web block is a search suggestion, no custom answers exist
    expect(probe.status).toBe("ineligible");
    expect(probe.reason).toBe("target-missing");
    expect(document.getElementById("rhs")).toBeNull();
  });

  it("relocates direct #rcnt search suggestion children to #center_col", () => {
    document.body.innerHTML = `
      <div id="rcnt" style="display: grid;">
        <div id="topstuff">
          <span>These are results for <b>react</b></span>
          <div>Search instead for <a href="/search?q=reacct">reacct</a></div>
        </div>
        <div class="bzXtMb M8OgIe dRpWwb">
          <div id="Odp5De">AI Overview Content</div>
        </div>
        <div id="center_col">
          <div id="search">Organic Results</div>
        </div>
      </div>
    `;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    const applied = adapter.apply(document, probe);
    expect(applied).toBe(true);

    const centerCol = document.getElementById("center_col") as HTMLElement;
    const topstuff = document.getElementById("topstuff") as HTMLElement;
    const rcnt = document.getElementById("rcnt") as HTMLElement;

    expect(centerCol.contains(topstuff)).toBe(true);
    expect(Array.from(rcnt.children).includes(topstuff)).toBe(false);

    adapter.restore();
    expect(Array.from(rcnt.children).includes(topstuff)).toBe(true);
  });

  it("increases AI overview width and expands the right links panel by 50% of available right whitespace", () => {
    adapter = new GoogleSearchAdapter("left");
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left" });
    document.body.innerHTML = `
      <div id="searchform" class="YNk70c">
        <a id="logo">Google</a>
      </div>
      <div id="rcnt" style="display: grid; width: 1600px; grid-template-columns: 260px 700px 36px 400px 100px;">
        <div class="bzXtMb M8OgIe dRpWwb">
          <div id="Odp5De">
            <h2>AI Overview</h2>
            <p>A usable generated answer.</p>
          </div>
        </div>
        <div id="center_col">
          <div id="search">
            <div class="MjjYud"><div class="tF2Cxc"><h3>Result 1</h3></div></div>
          </div>
        </div>
      </div>
    `;

    const rcnt = document.getElementById("rcnt")!;
    const centerCol = document.getElementById("center_col")!;
    const bz = document.querySelector(".bzXtMb") as HTMLElement;

    // Simulate 1600px frame layout
    Object.defineProperty(rcnt, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, right: 1600, width: 1600, top: 0, bottom: 800, height: 800 }),
    });
    // AI Overview (left pane): starts at left=160, right=880 (width=720)
    Object.defineProperty(bz, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 160, right: 880, width: 720, top: 0, bottom: 800, height: 800 }),
    });
    // Links panel (right pane): starts at left=920, right=1572 (base width=652)
    // Whitespace on right = 1600 - (1572 - 40 paddingRight) = 68px (or 1600 - 1532)
    Object.defineProperty(centerCol, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 920, right: 1572, width: 652, top: 0, bottom: 800, height: 800 }),
    });

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    const applied = adapter.apply(document, probe);
    expect(applied).toBe(true);

    // AI Overview max-width increased to 720px
    expect(bz.style.maxWidth).toBe("720px");

    // Right links panel (centerCol) has max-width set beyond 652px by using 50% of available whitespace
    const centerColMaxWidth = Number.parseInt(centerCol.style.maxWidth, 10);
    expect(centerColMaxWidth).toBeGreaterThan(652);

    adapter.restore();
    expect(centerCol.style.maxWidth).toBe("");
  });

  it("positions AI overview on the right side and search results on the left side when aiOverviewSide is right", () => {
    adapter = new GoogleSearchAdapter("right");
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right" });
    document.body.innerHTML = `
      <div id="rcnt" style="display: grid; width: 1440px; grid-template-columns: 260px 700px 36px 400px 100px;">
        <div class="bzXtMb M8OgIe dRpWwb">
          <div id="Odp5De">
            <h2>AI Overview</h2>
            <p>Answer text</p>
          </div>
        </div>
        <div id="center_col">
          <div id="search">
            <div class="MjjYud"><div class="tF2Cxc"><h3>Result 1</h3></div></div>
          </div>
        </div>
      </div>
    `;
    const rcnt = document.getElementById("rcnt")!;
    const centerCol = document.getElementById("center_col")!;
    const bz = document.querySelector(".bzXtMb") as HTMLElement;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    const applied = adapter.apply(document, probe);
    expect(applied).toBe(true);

    expect(centerCol.style.gridColumn).toBe("2");
    expect(bz.style.gridColumn).toBe("3 / -1");
  });

  const extraSourceCardsHtml = `<div id="extra-sources" style="display:grid!important">
  <div><a href="https://www.reddit.com/r/explainlikeimfive/solar"><img src="/reddit.png">How solar panels work</a><p>Silicon doping and electron flow.</p></div>
  <div><a href="https://www.energysage.com/solar/how-solar-panels-work/"><img src="/solar.png">Solar power explained</a><p>How panels generate electricity.</p></div>
  <div><a href="https://www.youtube.com/watch?v=solar"><img src="/video.png">From sunlight to power</a><p>How solar panels work.</p></div>
  <div role="button" tabindex="0">Show all</div>
</div>`;
  const videoModuleHtml = `<div class="ULSxyf" id="videos-module"><h2 style="color:blue">Videos</h2>
  <div><a href="https://www.youtube.com/watch?v=one"><img width="180" src="/one.jpg"><h3>How solar panels work</h3></a><span>Engineering channel · Oct 8, 2023</span><p>Solar panel explanation.</p></div>
  <div><a href="https://www.youtube.com/watch?v=two"><img width="180" src="/two.jpg"><h3>Solar energy explained</h3></a><span>Science channel · Sep 28, 2024</span></div>
  <div><a href="https://www.youtube.com/watch?v=three"><img width="180" src="/three.jpg"><h3>The science of solar panels</h3></a><span>Learning channel · Jan 25, 2024</span></div>
</div>`;

  it.each(["left", "right"] as const)("hides separate AI source cards on the %s while preserving answer links and restoring exactly", (side) => {
    adapter = new GoogleSearchAdapter(side);
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: side });
    const overview = document.getElementById("ai-overview-block")!;
    overview.insertAdjacentHTML("beforeend", `
      <div class="h7Tj7e" id="native-answer"><p>Read about <a id="citation" href="https://www.energy.gov/solar">solar cells</a>.</p>
        <a href="/search?q=solar+batteries">Solar batteries</a>
        <input placeholder="Ask anything">
      </div>${extraSourceCardsHtml}`);
    const cards = document.getElementById("extra-sources")!;
    const originalStyle = cards.getAttribute("style");
    const citation = document.getElementById("citation")!;
    const nativeAnswer = document.getElementById("native-answer")!;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(cards.style.getPropertyValue("display")).toBe("none");
    expect(cards.style.getPropertyPriority("display")).toBe("important");
    expect(document.getElementById("citation")).toBe(citation);
    expect(citation.closest('[style*="display: none"]')).toBeNull();
    expect(nativeAnswer.style.display).not.toBe("none");
    expect(overview.style.display).not.toBe("none");
    adapter.restore();
    expect(cards.getAttribute("style")).toBe(originalStyle);
    expect(document.getElementById("ai-overview-block")!.parentElement!.id).toBe("center_col");
  });

  it("keeps inline citations, answer images and the native expander visible when there is no separate source group", () => {
    const overview = document.getElementById("ai-overview-block")!;
    overview.insertAdjacentHTML("beforeend", `
      <div class="h7Tj7e"><p>Answer with <a href="https://www.energy.gov/solar">citation one</a> and
      <a href="https://www.nasa.gov/solar">citation two</a></p><img src="/one.jpg"><img src="/two.jpg">
      <button id="gallery-show-all">Show all</button></div>`);
    const answer = overview.querySelector<HTMLElement>(".h7Tj7e")!;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(answer.style.display).not.toBe("none");
    expect(overview.querySelector("p")!.style.display).not.toBe("none");
    expect(document.getElementById("gallery-show-all")!.style.display).not.toBe("none");
    adapter.restore();
  });

  it("moves native videos into an edge panel while preserving handlers, metadata and exact restoration", () => {
    document.getElementById("ai-overview-block")!.remove();
    const rso = document.getElementById("rso")!;
    rso.innerHTML = '<div class="g" id="web-one"><h3>First web result</h3><p>Useful snippet.</p></div>' +
      videoModuleHtml + '<div class="g" id="web-two"><h3>Second web result</h3></div>';
    const nativeMarkup = rso.innerHTML;
    const block = document.getElementById("videos-module")!;
    const moduleMarkup = block.innerHTML;
    const link = block.querySelector<HTMLAnchorElement>("a")!;
    const clicked = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener("click", clicked);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const host = document.getElementById("myspace-google-videos")!;
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="Videos"]')!;
    const panel = document.getElementById("myspace-google-videos-panel")!;
    expect(panel.contains(block)).toBe(true);
    expect(panel.style.display).toBe("none");
    expect(button.textContent).toContain("Videos · 3");
    expect(block.innerHTML).toBe(moduleMarkup);
    expect(document.querySelector("details[data-myspace-google-videos]")).toBeNull();
    button.click();
    link.click();
    expect(clicked).toHaveBeenCalledTimes(1);
    adapter.probe(document);
    expect(document.querySelectorAll("#myspace-google-videos-panel #videos-module")).toHaveLength(1);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    adapter.restore();
    expect(rso.innerHTML).toBe(nativeMarkup);
    expect(document.getElementById("myspace-google-videos")).toBeNull();
    expect(document.getElementById("myspace-google-result-styles")).toBeNull();
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.querySelectorAll("#myspace-google-videos-panel #videos-module")).toHaveLength(1);
    adapter.restore();
  });

  it("handles late AI source cards, keeps late videos inline and stops observing on restore", async () => {
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const overview = document.getElementById("ai-overview-block")!;
    const rso = document.getElementById("rso")!;
    overview.insertAdjacentHTML("beforeend", extraSourceCardsHtml);
    rso.insertAdjacentHTML("beforeend", videoModuleHtml);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.getElementById("extra-sources")!.style.display).toBe("none");
    document.getElementById("extra-sources")!.style.setProperty("display", "grid", "important");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.getElementById("extra-sources")!.style.display).toBe("none");
    expect(rso.querySelector("#videos-module")).not.toBeNull();
    expect(document.getElementById("myspace-google-videos")).toBeNull();
    adapter.restore();
    document.getElementById("extra-sources")!.remove();
    document.getElementById("videos-module")!.remove();
    overview.insertAdjacentHTML("beforeend", extraSourceCardsHtml);
    rso.insertAdjacentHTML("beforeend", videoModuleHtml);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.getElementById("extra-sources")!.style.display).toBe("grid");
    expect(document.getElementById("myspace-google-videos")).toBeNull();
  });

  it("does not hide unwrapped answer text surrounding a separate source-card group", () => {
    const overview = document.getElementById("ai-overview-block")!;
    overview.insertAdjacentHTML("beforeend", `<div id="answer-with-sources">Generated explanation before the cards.
      ${extraSourceCardsHtml}</div>`);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.getElementById("extra-sources")!.style.display).toBe("none");
    expect(document.getElementById("answer-with-sources")!.style.display).not.toBe("none");
    adapter.restore();
  });

  it("uses the Videos edge panel while keeping other native answers in results", () => {
    document.getElementById("ai-overview-block")!.remove();
    const rso = document.getElementById("rso")!;
    rso.insertAdjacentHTML("beforeend", '<div class="ULSxyf" id="weather-module"><h2>Weather</h2><p>Sunny</p></div>' + videoModuleHtml);
    const probe = adapter.probe(document);
    expect(probe.targets?.map((block) => block.id)).toEqual(["videos-module"]);
    expect(adapter.apply(document, probe)).toBe(true);
    expect(document.querySelector("#rso #weather-module")).not.toBeNull();
    expect(document.querySelector("#myspace-google-videos-panel #videos-module")).not.toBeNull();
  });

  it("waits for late video cards and extracts their complete section rather than only the heading bar", async () => {
    document.getElementById("ai-overview-block")!.remove();
    const rso = document.getElementById("rso")!;
    rso.insertAdjacentHTML("beforeend", relatedSearchesHtml);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    rso.insertAdjacentHTML("beforeend", '<section id="late-videos"><div><h2>Videos</h2></div></section>');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.getElementById("myspace-google-videos")).toBeNull();
    const section = document.getElementById("late-videos")!;
    section.insertAdjacentHTML("beforeend", '<a href="https://www.youtube.com/watch?v=one"><img width="180" src="/video.jpg"><h3>Native video</h3></a>');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const button = document.querySelector<HTMLButtonElement>('#myspace-google-videos > button')!;
    expect(button.textContent).toBe("Videos · 1");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("#myspace-google-videos-panel #late-videos")).toBe(section);
    expect(rso.querySelector(".g")!.closest("#myspace-google-videos-panel")).toBeNull();
  });

  it("does not hide Google search suggestions that have images and a Show all control", () => {
    const overview = document.getElementById("ai-overview-block")!;
    overview.insertAdjacentHTML("beforeend", extraSourceCardsHtml
      .replace('https://www.reddit.com/r/explainlikeimfive/solar', 'https://www.google.com/search?q=solar')
      .replace('https://www.energysage.com/solar/how-solar-panels-work/', 'https://www.google.co.uk/search?q=panels')
      .replace('https://www.youtube.com/watch?v=solar', 'https://www.google.com/search?q=batteries'));
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.getElementById("extra-sources")!.style.display).toBe("grid");
    adapter.restore();
  });

  it("leaves ambiguous mixed wrappers and ordinary articles named Videos in results", () => {
    const rso = document.getElementById("rso")!;
    rso.innerHTML = '<div class="g"><h3>Videos</h3><img src="/article.jpg"><p>A web article</p></div>' +
      '<div class="MjjYud" id="mixed"><h2>Videos</h2><img src="/thumb.jpg"><div class="g">Unrelated organic result</div></div>';
    const markup = rso.innerHTML;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.getElementById("myspace-google-videos")).toBeNull();
    expect(rso.innerHTML).toBe(markup);
  });

  it("restores both native modules exactly across repeated preference changes", () => {
    document.getElementById("ai-overview-block")!.remove();
    const rso = document.getElementById("rso")!;
    rso.insertAdjacentHTML("beforeend", videoModuleHtml +
      '<div class="ULSxyf" id="paa-choice"><h2>People also ask</h2><button>Question?</button></div>');
    const markup = rso.innerHTML;
    const nativePaa = document.getElementById("paa-choice");
    for (let cycle = 0; cycle < 3; cycle++) {
      adapter.configure(EDGE_PREFERENCES);
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      expect(document.querySelectorAll("#myspace-google-videos")).toHaveLength(1);
      expect(document.querySelectorAll("#myspace-google-paa")).toHaveLength(1);
      adapter.configure({ ...EDGE_PREFERENCES, googleSearchExtraSections: "results" });
      expect(rso.innerHTML).toBe(markup);
      expect(document.getElementById("paa-choice")).toBe(nativePaa);
      expect(adapter.probe(document).status).toBe("ineligible");
      expect(document.getElementById("myspace-google-videos")).toBeNull();
      expect(document.getElementById("myspace-google-paa")).toBeNull();
    }
  });

  it("removes an empty Questions panel without resurrecting a deleted native module", async () => {
    document.getElementById("ai-overview-block")!.remove();
    document.getElementById("rso")!.insertAdjacentHTML("beforeend",
      '<div class="ULSxyf" id="removed-paa"><h2>People also ask</h2><button>Question?</button></div>');
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.getElementById("myspace-google-paa")).not.toBeNull();
    document.getElementById("removed-paa")!.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.getElementById("myspace-google-paa")).toBeNull();
    adapter.restore();
    expect(document.getElementById("removed-paa")).toBeNull();
  });

  it("extracts videos on a video-only page without creating an empty second column", () => {
    document.body.innerHTML = '<div id="rcnt"><div id="center_col"><div id="search"><div id="rso">' +
      '<div class="g">A web result</div>' + videoModuleHtml + '</div></div></div></div>';
    const markup = document.body.innerHTML;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.querySelector("#myspace-google-videos-panel #videos-module")).not.toBeNull();
    expect(document.getElementById("rhs")).toBeNull();
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it("keeps videos, Questions, related searches, and time filter native when configured while always hiding AI source cards", () => {
    const rso = document.getElementById("rso")!;
    rso.insertAdjacentHTML("beforeend", videoModuleHtml + '<div class="ULSxyf" id="native-paa"><h2>People also ask</h2><button>Why?</button></div>');
    document.getElementById("ai-overview-block")!.insertAdjacentHTML("beforeend", extraSourceCardsHtml);
    adapter.configure({
      ...EDGE_PREFERENCES,
      googleSearchExtraSections: "results",
      googleSearchRelatedSearchesPopup: false,
      googleSearchTimeFilter: false,
      googleSearchAutoExpandAiOverview: false,
      googleSearchResultDensity: "native",
    });
    const markup = rso.innerHTML;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(rso.innerHTML).toBe(markup);
    expect(document.getElementById("myspace-google-videos")).toBeNull();
    expect(document.getElementById("myspace-google-paa")).toBeNull();
    expect(document.getElementById("myspace-google-related")).toBeNull();
    expect(document.getElementById("myspace-google-time-filter")).toBeNull();
    expect(document.getElementById("extra-sources")!.style.display).toBe("none");
    expect(document.getElementById("myspace-google-result-styles")).toBeNull();
  });

  it("keeps explicitly requested video content visible in results", () => {
    const previous = window.location.href;
    try {
      window.history.replaceState(null, "", "?q=video+tutorial+how+to+tie+a+tie");
      document.getElementById("rso")!.insertAdjacentHTML("beforeend", videoModuleHtml);
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      expect(document.querySelector("#rso #videos-module")).not.toBeNull();
      expect(document.getElementById("myspace-google-videos")).toBeNull();
    } finally {
      window.history.replaceState(null, "", previous);
    }
  });

  it.each(["2", "7", "14", "39", "50"])("preserves the specialist udm=%s page", (udm) => {
    expect(adapter.matches(new URL("https://www.google.com/search?q=solar&udm=" + udm))).toBe(false);
  });

  it.each(["12", "18", "28", "37"])("matches AI-supported tab udm=%s while preserving it when Local AI is disabled", (udm) => {
    expect(adapter.matches(new URL("https://www.google.com/search?q=solar&udm=" + udm))).toBe(true);
    const previous = window.location.href;
    try {
      window.history.replaceState(null, "", `?q=solar&udm=${udm}`);
      adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: false });
      expect(adapter.probe(document).status).toBe("ineligible");
    } finally {
      window.history.replaceState(null, "", previous);
    }
  });

  it("uses native presentation on RTL pages", () => {
    document.documentElement.dir = "rtl";
    try {
      const markup = document.body.innerHTML;
      expect(adapter.probe(document).status).toBe("ineligible");
      expect(document.body.innerHTML).toBe(markup);
    } finally {
      document.documentElement.removeAttribute("dir");
    }
  });

  it("does not resurrect a video module Google removed while AI remains", async () => {
    document.getElementById("rso")!.insertAdjacentHTML("beforeend", videoModuleHtml);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    document.getElementById("videos-module")!.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.getElementById("myspace-google-videos")).toBeNull();
    adapter.restore();
    expect(document.getElementById("videos-module")).toBeNull();
  });

  it("positions the time filter below profile/options without stretching the native tab row", () => {
    document.body.innerHTML = `
      <div id="searchform">
        <div class="crJ18e" role="navigation" style="display:block;width:720px">
          <div role="tablist"><div role="tab">All</div><div role="tab">Images</div></div>
          <button id="native-tools">Tools</button>
        </div>
      </div>
      <div id="rcnt">
        <div class="bzXtMb M8OgIe dRpWwb"><div id="Odp5De">AI Overview Content</div></div>
        <div id="center_col"><div id="search">Organic Results</div></div>
      </div>`;
    const row = document.querySelector<HTMLElement>(".crJ18e")!;
    const originalStyle = row.getAttribute("style");
    let rowTop = 180;
    row.getBoundingClientRect = () => ({ top: rowTop, width: 720, height: 40 }) as DOMRect;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);

    const host = document.getElementById("myspace-google-search-options")!;
    const button = document.getElementById("myspace-time-filter-button")!;
    const menu = document.getElementById("myspace-time-filter-menu")!;
    expect(host.parentElement).toBe(document.body);
    expect(document.getElementById("myspace-google-time-filter")!.parentElement).toBe(host);
    expect(host.style.position).toBe("absolute");
    expect(host.style.right).toBe("24px");
    expect(host.style.top).toBe("200px");
    expect(row.getAttribute("style")).toBe(originalStyle);
    expect(document.getElementById("native-tools")!.style.display).not.toBe("none");

    button.click();
    expect(menu.style.display).toBe("flex");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(7);
    const firstItem = menu.querySelector<HTMLElement>('[role="menuitem"]')!;
    firstItem.dispatchEvent(new MouseEvent("mouseenter"));
    expect(firstItem.style.backgroundColor).not.toBe("transparent");
    firstItem.dispatchEvent(new MouseEvent("mouseleave"));
    expect(firstItem.style.backgroundColor).toBe("transparent");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(menu.style.display).toBe("none");
    expect(document.activeElement).toBe(button);
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(firstItem);
    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(document.activeElement).toBe(menu.lastElementChild);

    rowTop = 220;
    window.dispatchEvent(new Event("resize"));
    expect(host.style.top).toBe("240px");
    document.body.click();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    adapter.restore();
    rowTop = 300;
    window.dispatchEvent(new Event("resize"));
    expect(host.style.top).toBe("240px");
    expect(document.getElementById(host.id)).toBeNull();
    expect(row.getAttribute("style")).toBe(originalStyle);
  });

  it.each([0, 240])("aligns Any time with visible tabs inside a %ipx wrapper", (wrapperHeight) => {
    document.body.innerHTML = `
      <div id="top_nav">
        <div id="hdtb">
          <nav class="crJ18e">
            <a id="hidden-tab" role="tab" hidden>Hidden</a>
            <a id="all-tab" role="tab" aria-selected="true">All</a>
            <a role="tab">Images</a>
          </nav>
        </div>
      </div>
      <div id="rcnt">
        <div id="overview-rail"><div id="Odp5De">AI Overview Content</div></div>
        <div id="center_col"><div id="search">Organic Results</div></div>
      </div>`;
    const wrapper = document.getElementById("top_nav")!;
    wrapper.getBoundingClientRect = () => ({
      top: 241, width: 1440, height: wrapperHeight,
    }) as DOMRect;
    let tabTop = 188;
    const tab = document.getElementById("all-tab")!;
    tab.getBoundingClientRect = () => new DOMRect(200, tabTop, 30, 34);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const host = document.getElementById("myspace-google-search-options")!;
    expect(host.style.position).toBe("absolute");
    expect(host.style.top).toBe("205px");
    expect(host.style.right).toBe("24px");
    tabTop = 108;
    window.dispatchEvent(new Event("scroll"));
    expect(host.style.top).toBe("125px");
    tabTop = 196;
    window.dispatchEvent(new Event("resize"));
    expect(host.style.top).toBe("213px");
    adapter.restore();
  });

  it("removes display:none before opening the native popover and resets state after light dismissal", () => {
    document.body.innerHTML = `
      <div id="searchform">
        <div class="crJ18e" role="navigation" style="display:block;width:720px">
          <div role="tablist"><div role="tab">All</div><div role="tab">Images</div></div>
          <button id="native-tools">Tools</button>
        </div>
      </div>
      <div id="rcnt">
        <div class="bzXtMb M8OgIe dRpWwb"><div id="Odp5De">AI Overview Content</div></div>
        <div id="center_col"><div id="search">Organic Results</div></div>
      </div>`;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const button = document.getElementById("myspace-time-filter-button")!;
    const menu = document.getElementById("myspace-time-filter-menu")!;
    const show = vi.fn(() => {
      expect(menu.style.display).not.toBe("none");
    });
    menu.showPopover = show;
    menu.hidePopover = vi.fn();
    expect(menu.style.display).toBe("none");
    expect(menu.style.inset).toBe("auto");
    button.click();
    expect(show).toHaveBeenCalledTimes(1);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const closed = new Event("toggle");
    Object.defineProperty(closed, "newState", { value: "closed" });
    menu.dispatchEvent(closed);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    button.click();
    expect(show).toHaveBeenCalledTimes(2);
    adapter.restore();
  });

  it.each([
    "li:1,qdr:d",
    "li:1,cdr:1,cd_min:10/1/2026,cd_max:10/31/2026",
  ])("uses real filter URLs and clears only time restrictions from %s", (tbs) => {
    const previousUrl = window.location.href;
    try {
      const url = new URL(previousUrl);
      url.search = "";
      url.searchParams.set("q", "solar panels");
      url.searchParams.set("ie", "UTF-8");
      url.searchParams.set("tbs", tbs);
      url.searchParams.set("start", "20");
      window.history.replaceState(null, "", url);
      document.body.innerHTML = `
      <div id="searchform">
        <div class="crJ18e" role="navigation" style="display:block;width:720px">
          <div role="tablist"><div role="tab">All</div><div role="tab">Images</div></div>
          <button id="native-tools">Tools</button>
        </div>
      </div>
      <div id="rcnt">
        <div class="bzXtMb M8OgIe dRpWwb"><div id="Odp5De">AI Overview Content</div></div>
        <div id="center_col"><div id="search">Organic Results</div></div>
      </div>`;
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      const menu = document.getElementById("myspace-time-filter-menu")!;
      const anyTime = menu.querySelector<HTMLAnchorElement>('[data-param=""]')!;
      expect(anyTime.tagName).toBe("A");
      const anyUrl = new URL(anyTime.href);
      expect(anyUrl.searchParams.get("q")).toBe("solar panels");
      expect(anyUrl.searchParams.get("ie")).toBe("UTF-8");
      expect(anyUrl.searchParams.get("tbs")).toBe("li:1");
      expect(anyUrl.searchParams.has("start")).toBe(false);
      const month = menu.querySelector<HTMLAnchorElement>('[data-param="qdr:m"]')!;
      expect(new URL(month.href).searchParams.get("tbs")).toBe("li:1,qdr:m");
    } finally {
      adapter.restore();
      window.history.replaceState(null, "", previousUrl);
    }
  });

  it("opens Any time instantly on hover and closes 500ms after hover-out unless re-entered or pinned", () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = `
        <div id="searchform">
          <div class="crJ18e" role="navigation" style="display:block;width:720px">
            <div role="tablist"><div role="tab">All</div><div role="tab">Images</div></div>
          </div>
        </div>
        <div id="rcnt">
          <div class="bzXtMb M8OgIe dRpWwb"><div id="Odp5De">AI Overview Content</div></div>
          <div id="center_col"><div id="search">Organic Results</div></div>
        </div>`;
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      const button = document.getElementById("myspace-time-filter-button")!;
      const menu = document.getElementById("myspace-time-filter-menu")!;
      const expanded = () => button.getAttribute("aria-expanded");

      button.dispatchEvent(new MouseEvent("mouseenter"));
      expect(expanded()).toBe("true");

      button.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: menu }));
      vi.advanceTimersByTime(2000);
      expect(expanded()).toBe("true");

      menu.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body }));
      vi.advanceTimersByTime(499);
      expect(expanded()).toBe("true");
      menu.dispatchEvent(new MouseEvent("mouseenter"));
      vi.advanceTimersByTime(2000);
      expect(expanded()).toBe("true");

      menu.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body }));
      vi.advanceTimersByTime(500);
      expect(expanded()).toBe("false");

      button.click();
      expect(expanded()).toBe("true");
      button.blur();
      button.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body }));
      vi.advanceTimersByTime(2000);
      expect(expanded()).toBe("true");
      button.click();
      expect(expanded()).toBe("false");
    } finally {
      adapter.restore();
      vi.useRealTimers();
    }
  });

  it("opens People also ask instantly, delays hover-out by 500ms and cancels closing on re-entry or restore", () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = `
        <div id="rcnt" style="display: grid">
          <div id="center_col">
            <div id="search">
              <div id="rso">
                <div class="ULSxyf" id="paa">
                  <h2>People also ask</h2>
                  <button>Question 1</button>
                </div>
                <div class="g">Result</div>
              </div>
            </div>
          </div>
        </div>
      `;

      expect(adapter.apply(document, adapter.probe(document))).toBe(true);

      const paaHost = document.getElementById("myspace-google-paa");
      expect(paaHost).not.toBeNull();

      const button = paaHost!.querySelector("button") as HTMLButtonElement;
      expect(button).not.toBeNull();
      // A caret marks the dropdown control.
      const svgIcon = button.querySelector("svg");
      expect(svgIcon).not.toBeNull();
      expect(button.textContent).toContain("People also ask");

      const panel = document.getElementById("myspace-google-paa-panel") as HTMLElement;
      expect(panel).not.toBeNull();

      // Close button has X icon
      const closeBtn = panel.querySelector('button[aria-label="Close People also ask"]') as HTMLButtonElement;
      expect(closeBtn).not.toBeNull();
      const closeSvg = closeBtn.querySelector("svg");
      expect(closeSvg).not.toBeNull();

      // Show panel on mouseenter
      button.dispatchEvent(new MouseEvent("mouseenter"));
      expect(panel.style.display).not.toBe("none");

      // Both the panel and trigger allow 500ms to cross the gap.
      panel.dispatchEvent(new MouseEvent("mouseleave"));
      vi.advanceTimersByTime(499);
      expect(panel.style.display).not.toBe("none");
      vi.advanceTimersByTime(1);
      expect(panel.style.display).toBe("none");

      button.dispatchEvent(new MouseEvent("mouseenter"));
      button.dispatchEvent(new MouseEvent("mouseleave"));
      vi.advanceTimersByTime(250);
      panel.dispatchEvent(new MouseEvent("mouseenter"));
      vi.advanceTimersByTime(1000);
      expect(panel.style.display).not.toBe("none");

      panel.dispatchEvent(new MouseEvent("mouseleave"));
      vi.advanceTimersByTime(250);
      button.dispatchEvent(new MouseEvent("mouseenter"));
      vi.advanceTimersByTime(1000);
      expect(panel.style.display).not.toBe("none");

      button.dispatchEvent(new MouseEvent("mouseleave"));
      vi.advanceTimersByTime(500);
      expect(panel.style.display).toBe("none");
      button.dispatchEvent(new MouseEvent("mouseenter"));
      vi.advanceTimersByTime(250);
      panel.dispatchEvent(new MouseEvent("mouseleave"));
      closeBtn.click();
      expect(panel.style.display).toBe("none");

      button.dispatchEvent(new MouseEvent("mouseenter"));
      vi.advanceTimersByTime(250);
      panel.dispatchEvent(new MouseEvent("mouseleave"));
      adapter.restore();
      expect(panel.style.display).toBe("none");
      vi.advanceTimersByTime(1000);
      expect(panel.style.display).toBe("none");
      expect(document.getElementById("myspace-google-paa")).toBeNull();
    } finally {
      adapter.restore();
      vi.useRealTimers();
    }
  });

  it("closes Related searches immediately when Any time opens and vice versa, with transparent buttons", () => {
    document.body.innerHTML = `
      <div id="top_nav"><nav><a id="all-tab" role="tab">All</a><button id="tools">Tools</button></nav></div>
      <div id="rcnt" style="display: grid">
        <div id="center_col">
          <div id="search">
            <div id="rso">
              <div class="g">Result</div>
              <section id="related"><h2>Related searches</h2><a href="/search?q=one">One</a><a href="/search?q=two">Two</a></section>
            </div>
          </div>
        </div>
      </div>`;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);

    const relatedButton = document.querySelector<HTMLButtonElement>("#myspace-google-related > button")!;
    const relatedPanel = document.getElementById("myspace-google-related-panel")!;
    const timeButton = document.getElementById("myspace-time-filter-button") as HTMLButtonElement;
    const timeMenu = document.getElementById("myspace-time-filter-menu")!;

    relatedButton.click();
    expect(relatedButton.getAttribute("aria-expanded")).toBe("true");
    expect(relatedPanel.style.display).not.toBe("none");
    expect(relatedButton.style.backgroundColor).toBe("transparent");

    timeButton.click();
    expect(timeButton.getAttribute("aria-expanded")).toBe("true");
    expect(timeMenu.style.display).toBe("flex");
    expect(timeButton.style.backgroundColor).toBe("transparent");
    expect(relatedButton.getAttribute("aria-expanded")).toBe("false");
    expect(relatedPanel.style.display).toBe("none");

    relatedButton.dispatchEvent(new MouseEvent("mouseenter"));
    expect(relatedButton.getAttribute("aria-expanded")).toBe("true");
    expect(relatedPanel.style.display).not.toBe("none");
    expect(timeButton.getAttribute("aria-expanded")).toBe("false");
    expect(timeMenu.style.display).toBe("none");

    adapter.restore();
  });

  it("keeps AI Overview on the rail and relocates #taw spell correction with .YNk70c grid into #center_col without clipping", () => {
    document.body.innerHTML = `
      <div id="rcnt" style="display: grid; grid-template-columns: 260px repeat(12, 36px) minmax(0, 1fr);">
        <div class="bzXtMb M8OgIe dRpWwb" id="ai-unit">
          <div id="taw" class="YNk70c">
            <div class="ULSxyf">
              <div class="MjjYud">
                <h2 style="display: none">Search Results</h2>
                <div id="topstuff">
                  <span>Showing results for <b>cortex</b> code search</span>
                  <div>Search instead for <a href="/search?q=gortex+code+search">gortex code search</a></div>
                </div>
              </div>
            </div>
          </div>
          <div id="eKIzJc" class="SePcAf">
            <div class="hdzaWe">
              <div class="Kevs9">
                <h2>AI Overview · AI-generated</h2>
                <p>High memory and CPU usage in code search indexers usually stems from large monorepo indexing.</p>
              </div>
            </div>
          </div>
        </div>
        <div id="center_col">
          <div id="search"><div id="rso"><div class="g"><h3>Result</h3></div></div></div>
        </div>
      </div>`;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(adapter.apply(document, probe)).toBe(true);
    expect(adapter.safetyStatus().state).toBe("active");

    const aiUnit = document.getElementById("ai-unit")!;
    const ekizjc = document.getElementById("eKIzJc")!;
    const taw = document.getElementById("taw")!;
    const centerCol = document.getElementById("center_col")!;

    expect(aiUnit.contains(ekizjc)).toBe(true);
    expect(centerCol.contains(taw)).toBe(true);
    expect(aiUnit.contains(taw)).toBe(false);
    expect(taw.style.maxWidth).toBe("100%");
    expect(taw.style.display).toBe("block");

    adapter.restore();
    expect(aiUnit.contains(taw)).toBe(true);
    expect(centerCol.contains(taw)).toBe(false);
  });

  it("does not detect a false AI Overview or move links right when .bzXtMb holds only a spell correction and hidden/empty AI markers", () => {
    document.body.innerHTML = `
      <div id="rcnt" style="display: grid; grid-template-columns: 260px repeat(12, 36px) minmax(0, 1fr);">
        <div class="bzXtMb M8OgIe dRpWwb" id="top-notice">
          <div id="taw" class="YNk70c">
            <div id="topstuff">
              <span>Showing results for <b>cortex</b> code search</span>
              <div>Search instead for <a href="/search?q=gortex+code+search">gortex code search</a></div>
            </div>
          </div>
          <div id="Odp5De"><div id="eKIzJc"><div class="hdzaWe" style="display: none"><p>Hidden placeholder</p></div></div></div>
        </div>
        <div id="center_col">
          <div id="search"><div id="rso"><div class="g"><h3>Result</h3></div></div></div>
        </div>
      </div>`;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("ineligible");
    expect(adapter.apply(document, probe)).toBe(false);

    const centerCol = document.getElementById("center_col")!;
    expect(centerCol.style.gridColumn).toBe("");
    expect(document.getElementById("top-notice")!.contains(document.getElementById("taw")!)).toBe(true);
  });
});
