import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GoogleSearchAdapter } from "../../src/content/adapters/google-search-adapter";
import { checkBaseline } from "../../src/content/adapters/google-roles";
import { boxesOverlap, toBox } from "../../src/content/adapters/google-search-safety";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

// Google's markup as observed 2026-12-15/16 (Chrome 159, 1665x996, "how solar panels work"): a
// five-track page grid, an AI unit that spans tracks 2 / -2 (1212px) above the results, and an
// overview that carries its own sources column. See tests/fixtures/google-search-2026-12-15.html.
const fixture = readFileSync("tests/fixtures/google-search-2026-12-15.html", "utf8");

const VIEWPORT_WIDTH = 1665;
const LINES = [0, 226.5, 934.5, 1010.5, 1438.5, 1665]; // x of grid lines 1..6 (tracks 226.5 708 76 428 226.5)
const ROW_TOP = 186;
const ADS_HEIGHT = 40;
const AI_HEIGHT = 1984;
const RESULTS_HEIGHT = 1000;
const NATIVE_RESULTS_WIDTH = 708;
const SOURCES_RAIL_WIDTH = 428 + 24;

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const px = (value: string | null | undefined) => Number.parseFloat(value ?? "") || 0;
const shown = (element: HTMLElement) => getComputedStyle(element).display !== "none";

interface Rect { left: number; top: number; right: number; bottom: number }

/**
 * jsdom has no layout, so this answers getBoundingClientRect/clientWidth the way the browser would
 * for the grid placement the adapter writes (inline grid-column, grid-row, width, padding), starting
 * from the native geometry observed live. It only models what the adapter's checks read.
 */
function gridArea(element: HTMLElement, native: string): { left: number; right: number } {
  const [from = "", to = ""] = (element.style.getPropertyValue("grid-column") || native).split("/").map((part) => part.trim());
  const line = (text: string) => (Number(text) < 0 ? LINES.length + 1 + Number(text) : Number(text));
  const start = line(from);
  const end = to.startsWith("span") ? start + Number(to.slice(4)) : to ? line(to) : start + 1;
  return { left: LINES[start - 1]!, right: LINES[end - 1]! };
}

function unitHeight(): number {
  const overview = $("#Odp5De");
  const inFlow = shown(overview) && !overview.hasAttribute("data-myspace-ai-pinned");
  return ($(".SLPe5b").contains($(".NmCNL")) ? ADS_HEIGHT : 0) + (inFlow ? AI_HEIGHT : 0);
}

function rowTop(element: HTMLElement, nativeRow: number): number {
  const row = Number(element.style.getPropertyValue("grid-row")) || nativeRow;
  return row === 1 ? ROW_TOP : ROW_TOP + unitHeight();
}

const content = (rect: Rect, element: HTMLElement): Rect => ({
  ...rect, left: rect.left + px(element.style.paddingLeft), right: rect.right - px(element.style.paddingRight),
});

function boxOf(element: HTMLElement): Rect | null {
  const unit = $(".SLPe5b");
  if (element === unit) {
    const { left, right } = gridArea(unit, "2 / -2");
    const top = rowTop(unit, 1);
    return { left: left + px(unit.style.marginLeft), right, top, bottom: top + unitHeight() };
  }
  if (element.id === "center_col") {
    const { left, right } = gridArea(element, "2 / -2");
    const full = element.style.width === "100%" ? right - left : NATIVE_RESULTS_WIDTH;
    const cap = element.style.maxWidth.endsWith("px") ? px(element.style.maxWidth) : Infinity;
    const top = rowTop(element, 2);
    return { left, top, right: left + Math.min(right - left, full, cap), bottom: top + RESULTS_HEIGHT };
  }
  if (element.id === "rhs") {
    const { left, right } = gridArea(element, "3 / -1");
    const top = rowTop(element, 2);
    return { left: left + px(element.style.marginLeft), top, right, bottom: top + Math.max(px($(".myspace-ai-slot")?.style.height), 1) };
  }
  if (element.classList.contains("myspace-ai-slot")) {
    const rail = boxOf($("#rhs"))!;
    const inner = content(rail, $("#rhs"));
    return { ...inner, bottom: inner.top + px(element.style.height) };
  }
  if (element.id === "Odp5De" || element.id === "eKIzJc") {
    const overview = $("#Odp5De");
    if (overview.hasAttribute("data-myspace-ai-pinned") && $(".myspace-ai-slot")) {
      const slot = boxOf($(".myspace-ai-slot"))!;
      return { ...slot, bottom: slot.top + AI_HEIGHT };
    }
    const inner = content(boxOf(unit)!, unit);
    const top = inner.top + (unit.contains($(".NmCNL")) ? ADS_HEIGHT : 0);
    return { ...inner, top, bottom: top + AI_HEIGHT };
  }
  if (element.classList.contains("NmCNL")) {
    const host = element.parentElement === unit ? content(boxOf(unit)!, unit) : content(boxOf($("#center_col"))!, $("#center_col"));
    const width = element.style.maxWidth === "100%" ? Math.min(NATIVE_RESULTS_WIDTH, host.right - host.left) : NATIVE_RESULTS_WIDTH;
    return { left: host.left, top: host.top, right: host.left + width, bottom: host.top + ADS_HEIGHT };
  }
  if (element.matches(".hdzaWe")) {
    // The answer fills the overview, minus its own sources column while that column is shown.
    const overview = boxOf($("#Odp5De"))!;
    const sources = shown($("#aio-sources")) ? SOURCES_RAIL_WIDTH : 0;
    return { ...overview, right: overview.right - sources, bottom: overview.top + 100 };
  }
  if (element.matches(".MjjYud, .tF2Cxc") && $("#center_col").contains(element)) {
    const results = boxOf($("#center_col"))!;
    const index = Array.from($("#rso").children).findIndex((child) => child.contains(element));
    return { ...results, top: results.top + index * 120, bottom: results.top + index * 120 + 100 };
  }
  return null;
}

describe("Google 2026-12-15 markup: wide AI unit above the five-track grid", () => {
  const originals = {
    rect: HTMLElement.prototype.getBoundingClientRect,
    clientWidth: Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!,
  };
  let adapter: GoogleSearchAdapter;
  let head: string;
  let width: number;
  let scrollY = 0;
  let scrollTop = 0;

  const install = (hideOverview = false) => {
    const parsed = new DOMParser().parseFromString(fixture, "text/html");
    document.head.innerHTML = parsed.head.innerHTML;
    document.body.innerHTML = parsed.body.innerHTML;
    document.body.className = "srp";
    if (hideOverview) $("#Odp5De").style.display = "none"; // Google's own state when it shows no overview
    document.body.getBoundingClientRect = () => new DOMRect(0, 0, VIEWPORT_WIDTH, 996);
    $("#hdtb-tls").getBoundingClientRect = () => new DOMRect(700, 24, 80, 48);
  };

  beforeEach(() => {
    head = document.head.innerHTML;
    width = innerWidth;
    scrollY = 0;
    scrollTop = 0;
    delete document.documentElement.dataset.myspaceAdapterState;
    window.history.replaceState({}, "", "/search?q=how+solar+panels+work");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: VIEWPORT_WIDTH });
    Object.defineProperty(window, "scrollY", { configurable: true, get: () => scrollY });
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const box = boxOf(this);
      return box ? new DOMRect(box.left, box.top - scrollY, box.right - box.left, box.bottom - box.top) : originals.rect.call(this);
    };
    Object.defineProperty(Element.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        const box = this === document.documentElement ? null : boxOf(this);
        return this === document.documentElement ? VIEWPORT_WIDTH : box ? Math.round(box.right - box.left) : 0;
      },
    });
    Object.defineProperty(document.documentElement, "scrollWidth", {
      configurable: true,
      get: () => Math.ceil(Math.max(VIEWPORT_WIDTH, ...[$(".SLPe5b"), $("#center_col"), $(".NmCNL"), $("#rhs")]
        .filter(Boolean).map((element) => boxOf(element)?.right ?? 0))),
    });
    Object.defineProperty(document, "scrollingElement", { configurable: true, get: () => document.documentElement });
    Object.defineProperty(document.documentElement, "scrollTop", {
      configurable: true, get: () => scrollTop, set: (value: number) => { scrollTop = value; },
    });
    install();
    adapter = new GoogleSearchAdapter();
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchAiOverviewSide: "right" });
  });
  afterEach(() => {
    adapter.restore();
    HTMLElement.prototype.getBoundingClientRect = originals.rect;
    Object.defineProperty(Element.prototype, "clientWidth", originals.clientWidth);
    delete (document as unknown as Record<string, unknown>).scrollingElement;
    for (const property of ["scrollWidth", "scrollTop"]) delete (document.documentElement as unknown as Record<string, unknown>)[property];
    delete (window as unknown as Record<string, unknown>).scrollY;
    delete document.documentElement.dataset.myspaceAdapterState;
    document.head.innerHTML = head;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  });

  it("matches the observed page: one grid unit above the results, no .g results, no #rhs", () => {
    expect(getComputedStyle($("#rcnt")).gridTemplateColumns).toBe("226.5px 708px 76px 428px 226.5px");
    expect($(".SLPe5b").parentElement!.getAttribute("role")).toBe("main");
    expect(document.querySelectorAll("#rso .g")).toHaveLength(0);
    expect(document.querySelectorAll("#rso .tF2Cxc")).toHaveLength(8);
    expect(document.getElementById("rhs")).toBeNull();
    expect(boxOf($("#Odp5De"))!.right - boxOf($("#Odp5De"))!.left).toBe(1212);
    expect(boxOf($("#center_col"))!.top).toBeGreaterThan(2000);
  });

  it("recognizes the AI Overview exactly once, with its wrapper and its follow-up bar as one component", () => {
    const probe = adapter.probe(document);
    expect(probe).toMatchObject({ status: "eligible", reason: "transformed" });
    expect(probe.target).toBe($("#Odp5De"));
    expect(probe.target!.contains($("#eKIzJc"))).toBe(true);
    expect(probe.target!.contains($("#ask-anything"))).toBe(true);
    expect(probe.targets).toBeUndefined();
    expect(adapter.safetyStatus()).toEqual({ state: "idle", reason: null });
  });

  // Layout decision. The overview is 1212px wide with its own answer + sources columns, so it cannot
  // shrink into the rail unless its sources column goes away. Results keep track 2 (708px, as Google
  // draws them); the overview takes tracks 3 / -1 (76px + 428px + the right margin = 730.5px, 650.5px
  // of text) so its own divider padding does not double Google's gutter track. Google's "hide AI source
  // cards" default hides the overview's internal sources column in place (it is never moved out of the
  // overview), which leaves the answer the whole rail.
  it("puts the results on track 2 and the overview on tracks 3 / -1 beside them, ads staying with the results", () => {
    const original = document.body.innerHTML;
    const probe = adapter.probe(document);
    expect(adapter.apply(document, probe)).toBe(true);
    expect(adapter.safetyStatus()).toEqual({ state: "active", reason: null });

    const results = $("#center_col");
    const rail = $("#rhs");
    expect(results.style.getPropertyValue("grid-column")).toBe("");
    expect(rail.style.getPropertyValue("grid-column")).toBe("3 / -1");
    expect(rail.style.getPropertyValue("grid-row")).toBe(results.style.getPropertyValue("grid-row") || "2");
    // Google's ads module is not part of the overview: it stays above the results, not in the rail.
    expect(results.contains($(".NmCNL"))).toBe(true);
    expect(rail.contains($(".NmCNL"))).toBe(false);
    // The overview keeps its native parents (Google's AI Mode handoff walks them).
    expect($(".SLPe5b").contains($("#Odp5De"))).toBe(true);
    // Ads present: the pinned-overview path ran (rail slot), not the whole-unit move.
    expect($("#Odp5De").hasAttribute("data-myspace-ai-pinned")).toBe(true);
    expect($(".SLPe5b").style.getPropertyValue("grid-column")).toBe("");

    // The checks the adapter ran, restated: side by side, inside the viewport, no sideways scroll.
    const resultsBox = toBox(results.getBoundingClientRect());
    const overviewBox = toBox($("#Odp5De").getBoundingClientRect());
    expect(boxesOverlap(resultsBox, overviewBox, 2)).toBe(false);
    expect(overviewBox.left).toBeGreaterThanOrEqual(resultsBox.right);
    expect(overviewBox.right).toBeLessThanOrEqual(VIEWPORT_WIDTH);
    expect(Math.abs(overviewBox.top - resultsBox.top)).toBeLessThan(2);
    expect(document.documentElement.scrollWidth).toBe(VIEWPORT_WIDTH);
    expect(overviewBox.right - overviewBox.left).toBeGreaterThanOrEqual(574);

    adapter.restore();
    expect(document.body.innerHTML).toBe(original);
    expect(document.documentElement.dataset.myspaceAdapterState).toBe("restored");
  });

  it("still applies on standard All search pages when body carries Google's I4P0zd class", () => {
    document.body.className = "srp I4P0zd";
    const probe = adapter.probe(document);
    expect(probe).toMatchObject({ status: "eligible", reason: "transformed" });
    expect(adapter.apply(document, probe)).toBe(true);
    expect(adapter.safetyStatus()).toEqual({ state: "active", reason: null });
    expect($("#Odp5De").hasAttribute("data-myspace-ai-pinned")).toBe(true);
    expect(getComputedStyle($("#Odp5De")).position).toBe("absolute");
    expect(getComputedStyle($(".myspace-ai-slot")).display).not.toBe("none");

    // In-place AI Mode entry still restores when Google marks #rcnt / #eKIzJc with Dylz0d / OEFRze.
    $("#rcnt").classList.add("Dylz0d");
    $("#eKIzJc").classList.add("Dylz0d", "OEFRze");
    expect(adapter.probe(document)).toEqual({ status: "ineligible", reason: "route-mismatch" });
  });

  // Google's own #rso is trusted as the list whatever else the column shows (see google-roles.ts).
  it.each([
    ["a stray result block in #botstuff", () => {
      $("#bres").insertAdjacentHTML("beforeend", '<div class="tF2Cxc"><a href="https://example.com/x"><h3>Stray</h3></a></div>');
    }],
    ["a linked title inside the AI Overview", () => {
      $("#aio-answer-text").insertAdjacentHTML("beforeend", '<a href="https://example.com/aio"><h3>Cited page</h3></a>');
    }],
    ["no linked titles in #rso but one elsewhere in the column", () => {
      for (const link of Array.from(document.querySelectorAll<HTMLAnchorElement>("#rso a"))) link.replaceWith(...Array.from(link.childNodes));
      $("#bres").insertAdjacentHTML("beforeend", '<a href="https://example.com/more"><h3>More results</h3></a>');
    }],
  ])("keeps the baseline and applies with %s", (_label, mutate) => {
    mutate();
    expect(checkBaseline(document, {})).toMatchObject({ ok: true, elements: { resultsList: $("#rso") } });
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(adapter.safetyStatus()).toEqual({ state: "active", reason: null });
  });

  it("also fits when there are no ads: the empty ads wrapper must not push the unit past the viewport", () => {
    $("#tads").innerHTML = "";
    const original = document.body.innerHTML;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(adapter.safetyStatus()).toEqual({ state: "active", reason: null });
    expect(document.documentElement.scrollWidth).toBe(VIEWPORT_WIDTH);
    // An empty ads wrapper is not a module: the whole unit moved (Case A), nothing was pinned or relocated.
    expect($(".SLPe5b").style.getPropertyValue("grid-column")).toBe("3 / -1");
    expect($("#Odp5De").hasAttribute("data-myspace-ai-pinned")).toBe(false);
    expect(document.getElementById("rhs")).toBeNull();
    expect($(".SLPe5b").contains($(".NmCNL"))).toBe(true);
    expect($("#center_col").contains($(".NmCNL"))).toBe(false);
    adapter.restore();
    expect(document.body.innerHTML).toBe(original);
  });

  it("pulls the right rail closer when #center_col is narrower than its grid track", () => {
    $("#center_col").style.maxWidth = "652px";
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(adapter.safetyStatus()).toEqual({ state: "active", reason: null });

    const resultsBox = toBox($("#center_col").getBoundingClientRect());
    const railBox = toBox($("#rhs").getBoundingClientRect());
    expect(resultsBox.right - resultsBox.left).toBe(652);
    expect(railBox.left - resultsBox.right).toBe(24);
    expect(boxesOverlap(resultsBox, railBox, 2)).toBe(false);
    expect(document.documentElement.scrollWidth).toBe(VIEWPORT_WIDTH);
  });

  it.each([
    ["an iframe", '<iframe title="ad" src="about:blank"></iframe>'],
    ["a link", '<a href="https://ads.example/solar">Solar quotes</a>'],
  ])("keeps ads that consist only of %s with the results", (_label, ad) => {
    $("#tads").innerHTML = ad;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect($("#center_col").contains($(".NmCNL"))).toBe(true);
    expect($("#Odp5De").hasAttribute("data-myspace-ai-pinned")).toBe(true);
  });

  it("re-plans when ads render after the unit was moved with an empty ads wrapper", () => {
    $("#tads").innerHTML = "";
    const invalidated: number[] = [];
    adapter.setInvalidationHandler(() => invalidated.push(1));
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect($(".SLPe5b").style.getPropertyValue("grid-column")).toBe("3 / -1");
    expect(adapter.probe(document)).toMatchObject({ status: "eligible", reason: "transformed" });

    $("#tads").innerHTML = '<div class="uEierd" data-text-ad="1"><a href="https://ads.example/late">Late ad</a></div>';
    // The plan no longer holds: the runtime restores, then plans again with the ads kept in the results.
    expect(adapter.probe(document)).toEqual({ status: "ineligible", reason: "target-invalidated" });
    adapter.restore();
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect($("#center_col").firstElementChild).toBe($(".NmCNL"));
    expect($("#Odp5De").hasAttribute("data-myspace-ai-pinned")).toBe(true);
    expect($("#rhs")).not.toBeNull();
  });

  it("asks the runtime to re-plan on its own when late ads arrive", async () => {
    $("#tads").innerHTML = "";
    const invalidated: number[] = [];
    adapter.setInvalidationHandler(() => invalidated.push(1));
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    $("#tads").innerHTML = '<div class="uEierd"><a href="https://ads.example/late">Late ad</a></div>';
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(invalidated.length).toBeGreaterThan(0);
  });

  it("keeps the overview's own sources rail inside the overview, hidden in place rather than moved", () => {
    const sources = $("#aio-sources");
    const parent = sources.parentElement;
    const cards = Array.from(sources.querySelectorAll("a")).map((card) => card.getAttribute("href"));
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(sources.parentElement).toBe(parent);
    expect($("#eKIzJc").contains(sources)).toBe(true);
    expect(Array.from(sources.querySelectorAll("a")).map((card) => card.getAttribute("href"))).toEqual(cards);
    expect(sources.style.getPropertyValue("display")).toBe("none");
    // Nothing from the overview was copied into the rail or the results.
    expect($("#rhs").querySelector("a[href^='https://example.com/energy']")).toBeNull();
    adapter.restore();
    expect(sources.style.getPropertyValue("display")).toBe("");
  });

  it("leaves the sticky Ask anything bar where Google put it and usable", () => {
    const bar = $(".eYq7id");
    const field = $("#ask-anything") as HTMLTextAreaElement;
    const chain = (node: HTMLElement) => { const ids: string[] = []; for (let n = node.parentElement; n; n = n.parentElement) ids.push(n.id || n.className); return ids; };
    const before = chain(field);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(chain(field)).toEqual(before);
    expect(getComputedStyle(bar).position).toBe("sticky");
    expect(bar.style.getPropertyValue("bottom")).toBe("");
    expect(shown(bar)).toBe(true);
    expect($("#Odp5De").contains(field)).toBe(true);

    // Typing and a Shift+Enter keep the layout and the focus: nothing re-plans around the user.
    field.focus();
    field.value = "how long do panels last?";
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
    field.dispatchEvent(new Event("input", { bubbles: true }));
    adapter.amend(document);
    expect(adapter.isTransformed()).toBe(true);
    expect(adapter.probe(document)).toMatchObject({ status: "eligible", reason: "transformed" });
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("how long do panels last?");
  });

  it("declines with INSUFFICIENT_LAYOUT_SPACE and leaves Google's layout when the sources column stays visible", () => {
    // With "hide AI source cards" off the answer would be 574 - 452 = 122px wide beside the sources
    // column: not readable, so the safe result is Google's own page.
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchAiOverviewSide: "right", googleSearchHideAiSourceCards: false });
    const original = document.body.innerHTML;
    expect(adapter.apply(document, adapter.probe(document))).toBe(false);
    expect(adapter.safetyStatus()).toEqual({ state: "declined", reason: "INSUFFICIENT_LAYOUT_SPACE" });
    expect(adapter.isTransformed()).toBe(false);
    expect(document.body.innerHTML).toBe(original);
    expect(document.querySelector("[data-myspace-managed]")).toBeNull();
    expect(document.documentElement.dataset.myspaceAdapterState).not.toBe("transformed");
  });

  it("declines before writing when the window is too narrow for two columns", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    const original = document.body.innerHTML;
    const probe = adapter.probe(document);
    expect(probe.status).toBe("ineligible");
    expect(document.body.innerHTML).toBe(original);
  });

  it("keeps the first visible result under the reader's eyes without relying on .g", () => {
    // Scrolled down the native page, the results are in view; after the layout they sit near the top.
    scrollY = 2000;
    scrollTop = 2000;
    expect($("#rso .tF2Cxc").getBoundingClientRect().top).toBeGreaterThan(0);
    const first = $("#rso .MjjYud");
    const before = first.getBoundingClientRect().top;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const displacement = first.getBoundingClientRect().top - before;
    expect(Math.abs(displacement)).toBeGreaterThan(1000);
    // The adapter scrolled by exactly the distance the result moved.
    expect(scrollTop).toBe(2000 + displacement);
  });

  describe("when Google shows no AI Overview (#Odp5De is display:none)", () => {
    beforeEach(() => {
      adapter.restore();
      install(true);
      adapter = new GoogleSearchAdapter();
      adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchAiOverviewSide: "right" });
    });

    it("finds no overview, whatever the hidden markup still holds", () => {
      expect(shown($("#Odp5De"))).toBe(false);
      expect($("#Odp5De").querySelectorAll(".hdzaWe")).toHaveLength(5);
      const probe = adapter.probe(document);
      expect(probe.target?.id).not.toBe("Odp5De");
      expect(probe.target && $("#Odp5De").contains(probe.target)).toBeFalsy();
    });

    it("leaves the page as Google made it: related searches take their Tools row dropdown, no side column", () => {
      const original = document.body.innerHTML;
      const probe = adapter.probe(document);
      // The existing no-AI behavior: the only recognized module is "People also search for".
      expect(probe).toMatchObject({ status: "eligible", reason: "transformed" });
      expect(adapter.apply(document, probe)).toBe(true);
      expect(document.getElementById("myspace-google-side")).toBeNull();
      expect(document.getElementById("rhs")).toBeNull();
      expect($("#myspace-google-related-panel").querySelector('a[href*="solar+battery"]')).not.toBeNull();
      for (const element of [$("#rcnt"), $(".SLPe5b"), $("#center_col"), $("#rso")]) {
        expect(element.hasAttribute("style")).toBe(false);
      }
      expect($("#rso").children).toHaveLength(8);
      adapter.restore();
      expect(document.body.innerHTML).toBe(original);
    });

    it("places nothing at all when there is not even a related-searches module", () => {
      $("#bres").remove();
      const original = document.body.innerHTML;
      const probe = adapter.probe(document);
      expect(probe.status).toBe("ineligible");
      expect(adapter.apply(document, probe)).toBe(false);
      expect(document.body.innerHTML).toBe(original);
    });
  });
});
