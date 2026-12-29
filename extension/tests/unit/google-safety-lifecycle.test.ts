import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleSearchAdapter } from "../../src/content/adapters/google-search-adapter";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

// These tests cover the Tools row dropdown mode; the side column has its own tests.
const EDGE_PREFERENCES = { ...DEFAULT_PREFERENCES, googleSearchExtraSections: "edge" as const };

const overview = (id = "Odp5De") =>
  `<div id="${id}"><h2>AI Overview</h2><p>Solar panels convert sunlight into electricity.</p><textarea class="follow-up"></textarea></div>`;
const gridPage = (answer = overview()) => `<div id="rcnt" style="display:grid">
    <div id="native-pane">${answer}</div>
    <div id="center_col"><div id="search"><div id="rso"><div class="g" id="r1">Result 1</div><div class="g" id="r2">Result 2</div></div></div></div>
  </div>`;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const byId = (id: string) => document.getElementById(id)!;

/** jsdom has no layout: give the document a viewport and the two panes rendered boxes. */
function renderLayout(boxes: () => { results: DOMRect; overview: DOMRect }, scrollWidth: () => number = () => 1440): () => void {
  const root = document.documentElement;
  Object.defineProperty(root, "clientWidth", { configurable: true, get: () => 1440 });
  Object.defineProperty(root, "scrollWidth", { configurable: true, get: scrollWidth });
  byId("center_col").getBoundingClientRect = () => boxes().results;
  byId("native-pane").getBoundingClientRect = () => boxes().overview;
  return () => {
    delete (root as unknown as Record<string, unknown>).clientWidth;
    delete (root as unknown as Record<string, unknown>).scrollWidth;
  };
}

const sideBySide = { results: new DOMRect(760, 200, 600, 1200), overview: new DOMRect(100, 200, 600, 800) };
const overlapping = { results: new DOMRect(500, 200, 600, 1200), overview: new DOMRect(100, 200, 600, 800) };

describe("Google transformation safety lifecycle", () => {
  let adapter: GoogleSearchAdapter;
  let warn: ReturnType<typeof vi.spyOn>;
  let cleanupLayout: (() => void) | null = null;

  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
    delete document.documentElement.dataset.myspaceAdapterState;
    document.body.innerHTML = gridPage();
    adapter = new GoogleSearchAdapter();
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left" });
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    adapter.restore();
    cleanupLayout?.();
    cleanupLayout = null;
    warn.mockRestore();
    delete document.documentElement.dataset.myspaceAdapterState;
    window.history.replaceState(null, "", "/");
  });

  describe("read-only discovery", () => {
    const expectNoWrites = (run: () => void) => {
      const markup = document.documentElement.outerHTML;
      const observer = new MutationObserver(() => {});
      observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      run();
      const records = observer.takeRecords();
      observer.disconnect();
      expect(records).toHaveLength(0);
      expect(document.documentElement.outerHTML).toBe(markup);
    };

    it.each([
      ["a supported overview", gridPage()],
      ["two plausible overviews", gridPage(overview("Odp5De") + `<div data-attrid="AIOverview"><p>Another generated answer.</p></div>`)],
      ["no supported component", `<div id="rcnt"><div id="center_col"><div id="rso"><div class="g">Result</div></div></div></div>`],
      ["a summary without an identity signal", gridPage(`<div><h2>Summary</h2><p>${"Text with a link. ".repeat(30)}</p></div>`)],
    ])("probing %s performs no DOM writes", (_name, html) => {
      document.body.innerHTML = html;
      expectNoWrites(() => {
        adapter.probe(document);
        adapter.probe(document);
      });
    });

    it("performs no DOM writes while the layout is active, even when a module arrives late", () => {
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      byId("rso").insertAdjacentHTML("beforeend", `<div class="ULSxyf" id="late-paa"><h2>People also ask</h2><button>Why?</button></div>`);
      expectNoWrites(() => adapter.probe(document));
    });

    it("declines several plausible overviews instead of letting a marker break the tie", () => {
      document.body.innerHTML = gridPage(overview("Odp5De") + `<div data-attrid="AIOverview"><p>Another generated answer.</p></div>`);
      const markup = document.body.innerHTML;
      expect(adapter.probe(document)).toMatchObject({ status: "ambiguous", reason: "target-ambiguous" });
      expect(adapter.safetyStatus()).toEqual({ state: "declined", reason: "AMBIGUOUS_AI_COMPONENT" });
      expect(document.body.innerHTML).toBe(markup);
    });

    it("keeps a declined page quiet until its viewport, route or roots change", () => {
      document.body.innerHTML = gridPage(overview("Odp5De") + `<div data-attrid="AIOverview"><p>Another generated answer.</p></div>`);
      adapter.probe(document);
      const scan = vi.spyOn(document, "querySelectorAll");
      expect(adapter.probe(document).status).toBe("ambiguous");
      expect(scan).not.toHaveBeenCalled();
      scan.mockRestore();
      document.querySelector('[data-attrid="AIOverview"]')!.remove();
      // The same roots and viewport: still declined.
      expect(adapter.probe(document).status).toBe("ambiguous");
      window.innerWidth = 1500;
      expect(adapter.probe(document).status).toBe("eligible");
    });

    it("waits for a late component, then declines when the limit expires", () => {
      document.body.innerHTML = `<div id="rcnt"><div id="center_col"><div id="rso"><div class="g">Result</div></div></div></div>`;
      vi.useFakeTimers();
      try {
        expect(adapter.probe(document)).toMatchObject({ status: "ineligible", reason: "target-missing" });
        expect(adapter.safetyStatus()).toEqual({ state: "waiting", reason: "NO_SUPPORTED_COMPONENT" });
        vi.advanceTimersByTime(21_000);
        adapter.probe(document);
        expect(adapter.safetyStatus()).toEqual({ state: "declined", reason: "WAIT_EXPIRED" });
        byId("center_col").insertAdjacentHTML("afterbegin", overview());
        expect(adapter.probe(document).status).toBe("ineligible");
      } finally {
        vi.useRealTimers();
      }
    });

    it("applies a component that arrives while waiting", () => {
      document.body.innerHTML = `<div id="rcnt" style="display:grid"><div id="native-pane"></div><div id="center_col"><div id="rso"><div class="g">Result</div></div></div></div>`;
      expect(adapter.probe(document).status).toBe("ineligible");
      byId("native-pane").innerHTML = overview();
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      expect(adapter.safetyStatus().state).toBe("active");
    });
  });

  describe("failure latch", () => {
    it("restores and disables when the columns overlap after placement", () => {
      const markup = document.body.innerHTML;
      cleanupLayout = renderLayout(() => overlapping);
      expect(adapter.apply(document, adapter.probe(document))).toBe(false);
      expect(document.body.innerHTML).toBe(markup);
      expect(adapter.isTransformed()).toBe(false);
      expect(adapter.safetyStatus()).toEqual({ state: "disabled", reason: "POST_APPLY_OVERLAP" });
      expect(document.documentElement.dataset.myspaceAdapterState).toBe("disabled");
    });

    it("restores and disables when the layout makes the page scroll sideways", () => {
      let scrollWidth = 1440;
      cleanupLayout = renderLayout(() => sideBySide, () => scrollWidth);
      const probe = adapter.probe(document);
      const setProperty = CSSStyleDeclaration.prototype.setProperty;
      const spy = vi.spyOn(CSSStyleDeclaration.prototype, "setProperty").mockImplementation(function (this: CSSStyleDeclaration, ...args) {
        scrollWidth = 1700;
        return setProperty.apply(this, args as Parameters<typeof setProperty>);
      });
      expect(adapter.apply(document, probe)).toBe(false);
      spy.mockRestore();
      expect(adapter.safetyStatus().reason).toBe("POST_APPLY_OVERFLOW");
    });

    it("does not blame the layout for sideways scrolling the page already had", () => {
      cleanupLayout = renderLayout(() => sideBySide, () => 1700);
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    });

    it("never reapplies after a failure: not on mutations, preference changes, restores or navigation", () => {
      cleanupLayout = renderLayout(() => overlapping);
      expect(adapter.apply(document, adapter.probe(document))).toBe(false);
      cleanupLayout();
      cleanupLayout = renderLayout(() => sideBySide);
      const markup = document.body.innerHTML;

      const attempt = () => {
        const probe = adapter.probe(document);
        expect(probe).toEqual({ status: "ineligible", reason: "disabled" });
        expect(adapter.apply(document, { status: "eligible", reason: "transformed", target: byId("Odp5De") })).toBe(false);
      };
      attempt();
      byId("rso").insertAdjacentHTML("beforeend", `<div class="g">Late result</div>`);
      byId("rso").lastElementChild!.remove();
      attempt();
      adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right" });
      attempt();
      adapter.restore();
      attempt();
      window.history.pushState(null, "", "/search?q=another+query");
      attempt();
      window.innerWidth = 1600;
      attempt();
      expect(document.body.innerHTML).toBe(markup);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toMatch(/POST_APPLY_OVERLAP/);
    });

    it("restores once and disables when applying throws", () => {
      const markup = document.body.innerHTML;
      const probe = adapter.probe(document);
      const rcnt = byId("rcnt");
      const getAttribute = rcnt.getAttribute.bind(rcnt);
      let calls = 0;
      // Fail partway through the transaction, after the first writes.
      rcnt.getAttribute = ((name: string) => {
        calls += 1;
        if (calls > 6) throw new Error("injected fault");
        return getAttribute(name);
      }) as typeof rcnt.getAttribute;
      const applied = adapter.apply(document, probe);
      rcnt.getAttribute = getAttribute;
      expect(applied).toBe(false);
      expect(adapter.safetyStatus().state === "disabled" || adapter.safetyStatus().state === "restoration-incomplete").toBe(true);
      if (adapter.safetyStatus().state === "disabled") expect(document.body.innerHTML).toBe(markup);
      expect(adapter.probe(document).reason).toBe("disabled");
    });

    it("detects a violation that appears later and restores once", async () => {
      let boxes = sideBySide;
      cleanupLayout = renderLayout(() => boxes);
      const markup = document.body.innerHTML;
      const invalidated = vi.fn();
      adapter.setInvalidationHandler(invalidated);
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      boxes = overlapping;
      window.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("resize"));
      await wait(1600);
      expect(adapter.safetyStatus()).toEqual({ state: "disabled", reason: "POST_APPLY_OVERLAP" });
      expect(document.body.innerHTML).toBe(markup);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(invalidated).toHaveBeenCalled();
    });

    it("keeps validation within its budget during a burst of layout changes", async () => {
      let measured = 0;
      cleanupLayout = renderLayout(() => {
        measured += 1;
        return sideBySide;
      });
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      await wait(1600);
      measured = 0;
      const started = Date.now();
      while (Date.now() - started < 1000) {
        window.dispatchEvent(new Event("resize"));
        await wait(5);
      }
      await wait(400);
      // Two pane measurements per pass, at most one pass per 250ms over ~1.4s.
      expect(measured).toBeGreaterThan(0);
      expect(measured).toBeLessThanOrEqual(2 * 7);
      expect(adapter.safetyStatus().state).toBe("active");
    });

    it("does not verify geometry while the document is hidden", async () => {
      let boxes = sideBySide;
      cleanupLayout = renderLayout(() => boxes);
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      await wait(1600);
      const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      boxes = overlapping;
      window.dispatchEvent(new Event("resize"));
      await wait(500);
      expect(adapter.safetyStatus().state).toBe("active");
      hidden.mockRestore();
      boxes = sideBySide;
    });

    it("latches restoration-incomplete when a planned restore meets a value Google changed", () => {
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      byId("center_col").style.setProperty("grid-column", "1 / -1", "important");
      adapter.restore();
      expect(adapter.safetyStatus()).toEqual({ state: "restoration-incomplete", reason: "RESTORE_OWNERSHIP_CONFLICT" });
      expect(byId("center_col").style.getPropertyValue("grid-column")).toBe("1 / -1");
      expect(document.documentElement.dataset.myspaceAdapterState).toBe("restoration-incomplete");
      expect(adapter.probe(document).reason).toBe("disabled");
    });

    it("inherits a terminal marker left by an earlier runtime and performs no writes", () => {
      document.documentElement.dataset.myspaceAdapterState = "disabled";
      const markup = document.body.innerHTML;
      expect(adapter.probe(document)).toEqual({ status: "ineligible", reason: "disabled" });
      expect(adapter.apply(document, { status: "eligible", reason: "transformed", target: byId("Odp5De") })).toBe(false);
      expect(document.body.innerHTML).toBe(markup);
      expect(adapter.safetyStatus()).toEqual({ state: "disabled", reason: "ORPHANED_STATE" });
    });

    it("treats orphaned managed nodes as an incomplete restoration", () => {
      byId("center_col").setAttribute("data-myspace-managed", "true");
      expect(adapter.probe(document).reason).toBe("disabled");
      expect(adapter.safetyStatus()).toEqual({ state: "restoration-incomplete", reason: "ORPHANED_STATE" });
      byId("center_col").removeAttribute("data-myspace-managed");
    });
  });

  describe("planned restores are not failures", () => {
    it("re-evaluates after the window narrows and widens again", () => {
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      window.innerWidth = 1050;
      expect(adapter.probe(document)).toMatchObject({ status: "ineligible", reason: "target-invalidated" });
      adapter.restore();
      expect(adapter.probe(document).status).toBe("ineligible");
      expect(adapter.safetyStatus()).toEqual({ state: "declined", reason: "INSUFFICIENT_LAYOUT_SPACE" });
      window.innerWidth = 1440;
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      expect(adapter.safetyStatus().state).toBe("active");
    });

    it("re-evaluates after a layout preference changes while active", () => {
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      const before = adapter.safetyStatus();
      adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left", googleSearchResultDensity: "compact" });
      expect(adapter.isTransformed()).toBe(false);
      expect(adapter.safetyStatus().state).toBe("idle");
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      expect(adapter.safetyStatus()).toEqual(before);
    });

    it("switches sides in place without leaving the active state", () => {
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      const before = adapter.safetyStatus();
      adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right" });
      expect(adapter.isTransformed()).toBe(true);
      expect(adapter.safetyStatus()).toEqual(before);
      expect(document.documentElement.getAttribute("data-myspace-adapter-state")).toBe("transformed");
    });

    it("stops re-planning once a search has used its limit", () => {
      for (let round = 0; round < 12; round += 1) {
        const probe = adapter.probe(document);
        if (probe.status !== "eligible") break;
        expect(adapter.apply(document, probe)).toBe(true);
        byId("native-pane").innerHTML = overview();
        expect(adapter.probe(document).reason).toBe("target-invalidated");
        adapter.restore();
      }
      expect(adapter.safetyStatus()).toEqual({ state: "declined", reason: "REPLAN_LIMIT" });
      expect(adapter.isTransformed()).toBe(false);
    });
  });

  describe("active interaction", () => {
    it("defers while the user types in the component and resumes when they stop", () => {
      const field = document.querySelector<HTMLTextAreaElement>(".follow-up")!;
      const invalidated = vi.fn();
      adapter.setInvalidationHandler(invalidated);
      field.focus();
      field.value = "a follow-up question";
      const markup = document.body.innerHTML;
      expect(adapter.apply(document, adapter.probe(document))).toBe(false);
      expect(adapter.safetyStatus()).toEqual({ state: "waiting", reason: "ACTIVE_INTERACTION" });
      expect(document.body.innerHTML).toBe(markup);
      expect(document.activeElement).toBe(field);

      field.blur();
      expect(invalidated).toHaveBeenCalled();
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      expect(field.value).toBe("a follow-up question");
    });

    it("rolls back without waiting for the interaction and keeps the field's value and focus", async () => {
      let boxes = sideBySide;
      cleanupLayout = renderLayout(() => boxes);
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      const field = document.querySelector<HTMLTextAreaElement>(".follow-up")!;
      field.focus();
      field.value = "typing during a failure";
      boxes = overlapping;
      window.dispatchEvent(new Event("resize"));
      await wait(700);
      expect(adapter.safetyStatus().state).toBe("disabled");
      expect(document.querySelector(".follow-up")).toBe(field);
      expect(field.value).toBe("typing during a failure");
      expect(document.activeElement).toBe(field);
    });
  });

  describe("fallback amendments", () => {
    beforeEach(() => {
      byId("native-pane").remove();
      byId("rso").insertAdjacentHTML("beforeend", '<section><h2>Related searches</h2><a href="/search?q=one">One</a><a href="/search?q=two">Two</a></section>');
      document.body.insertAdjacentHTML("afterbegin", `<div id="hdtb" role="navigation"><a role="tab" aria-selected="true">All</a></div>`);
    });

    it("adds a qualifying late module to the same transaction and restores it with it", () => {
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      byId("rso").insertAdjacentHTML("beforeend", `<div class="ULSxyf" id="late-paa"><h2>People also ask</h2><button>Why?</button></div>`);
      adapter.amend(document);
      expect(document.querySelector("#myspace-google-paa-panel > #late-paa")).not.toBeNull();
      expect(adapter.safetyStatus().state).toBe("active");
      adapter.restore();
      expect(document.querySelector("#rso > #late-paa")).not.toBeNull();
    });

    it("leaves an ambiguous late module native without affecting the active layout", () => {
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      byId("rso").insertAdjacentHTML("beforeend",
        `<div class="ULSxyf" id="shared"><h2>People also ask</h2><button>Why?</button><h2>Top stories</h2><a href="/story">Story</a></div>`);
      adapter.amend(document);
      expect(document.querySelector("#rso > #shared")).not.toBeNull();
      expect(adapter.isTransformed()).toBe(true);
      expect(adapter.safetyStatus().state).toBe("active");
    });

    it("does not move a late module while the user is typing inside it", () => {
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      byId("rso").insertAdjacentHTML("beforeend", `<div class="ULSxyf" id="late-paa"><h2>People also ask</h2><input id="paa-field"></div>`);
      byId("paa-field").focus();
      adapter.amend(document);
      expect(document.querySelector("#rso > #late-paa")).not.toBeNull();
      byId("paa-field").blur();
      adapter.amend(document);
      expect(document.querySelector("#myspace-google-paa-panel > #late-paa")).not.toBeNull();
    });
  });

  it("preserves result order, node identity and field values across apply and restore", () => {
    const results = Array.from(byId("rso").children);
    const answer = byId("Odp5De");
    const field = document.querySelector<HTMLTextAreaElement>(".follow-up")!;
    field.value = "kept";
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(Array.from(byId("rso").children)).toEqual(results);
    expect(byId("Odp5De")).toBe(answer);
    expect(field.value).toBe("kept");
    adapter.restore();
    expect(Array.from(byId("rso").children)).toEqual(results);
    expect(document.querySelector(".follow-up")).toBe(field);
  });
});
