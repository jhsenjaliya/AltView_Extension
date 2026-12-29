import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleHeal, googleShapeKey } from "../../src/content/adapters/google-heal";
import { GoogleSearchAdapter } from "../../src/content/adapters/google-search-adapter";
import { LIFECYCLE_LIMITS } from "../../src/content/adapters/google-search-safety";
import { HealRuntime, IDLE_MIN_DELAY_MS } from "../../src/content/heal-runtime";
import { healKey, readHealState } from "../../src/shared/heal-store";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

// These tests cover the Tools row dropdown mode; the side column has its own tests.
const EDGE_PREFERENCES = { ...DEFAULT_PREFERENCES, googleSearchExtraSections: "edge" as const };

const fixture = readFileSync("tests/fixtures/google-search-live-structure.html", "utf8");

describe("Google's live AI component and transparent grid wrapper", () => {
  let adapter: GoogleSearchAdapter;
  let head: string;
  let width: number;
  beforeEach(() => {
    head = document.head.innerHTML;
    width = innerWidth;
    window.history.replaceState({}, "", "/search?q=solar+inverter");
    document.body.className = "srp";
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1657 });
    const parsed = new DOMParser().parseFromString(fixture, "text/html");
    document.head.innerHTML = parsed.head.innerHTML;
    document.body.innerHTML = parsed.body.innerHTML;
    document.body.getBoundingClientRect = () => new DOMRect(0, 0, 1657, 996);
    document.getElementById("hdtb-tls")!.getBoundingClientRect = () => new DOMRect(700, 24, 80, 48);
    adapter = new GoogleSearchAdapter();
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left" });
  });
  afterEach(() => {
    adapter.restore();
    document.head.innerHTML = head;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  });

  it.each(["left", "right"] as const)("keeps the answer, source list and follow-up connected on the %s", (side) => {
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: side });
    const original = document.body.innerHTML;
    const answer = document.getElementById("native-answer")!;
    const followUp = document.querySelector("textarea")!;
    const pane = document.getElementById("native-ai-pane")!;
    const component = document.getElementById("eKIzJc")!;
    const originalParent = component.parentElement;
    const probe = adapter.probe(document);
    expect(probe.target).toBe(component);
    expect(adapter.apply(document, probe)).toBe(true);
    expect(component.parentElement).toBe(originalParent);
    expect(pane.contains(answer)).toBe(true);
    expect(pane.contains(followUp)).toBe(true);
    expect(document.querySelector(".myspace-ai-rail")).toBeNull();
    expect(pane.style.gridColumn).toBe(side === "left" ? "2 / span 12" : "14 / -1");
    expect(pane.style.gridRow).toBe("1");
    expect(document.getElementById("center_col")!.style.gridRow).toBe("1");
    expect(document.getElementById("source-cards")!.style.display).toBe("none");
    expect(document.querySelector("#rso > #native-questions")).not.toBeNull();
    expect(document.getElementById("myspace-google-paa")).toBeNull();
    expect(document.getElementById("myspace-google-search-options")!.style.visibility).toBe("visible");
    adapter.restore();
    expect(document.body.innerHTML).toBe(original);
  });

  it("keeps native grid left alignment by default and recenters when Maximize content space is enabled", () => {
    const root = document.getElementById("rcnt")!;
    const tracks = "278px " + "36px ".repeat(12) + "947px";
    root.style.gridTemplateColumns = tracks;
    root.getBoundingClientRect = () => new DOMRect(0, 180, 1657, 1000);
    document.getElementById("native-ai-pane")!.getBoundingClientRect = () => new DOMRect(278, 180, 652, 800);
    document.getElementById("center_col")!.getBoundingClientRect = () => new DOMRect(950.5, 180, 706.5, 1000);

    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(root.style.gridTemplateColumns).toBe(tracks);
    adapter.restore();

    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left", googleSearchMaximizeContentSpace: true });
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(root.style.gridTemplateColumns).not.toBe(tracks);
    adapter.restore();
    expect(root.style.gridTemplateColumns).toBe(tracks);

    document.getElementById("native-ai-pane")!.getBoundingClientRect = () => new DOMRect(950.5, 180, 706.5, 1000);
    document.getElementById("center_col")!.getBoundingClientRect = () => new DOMRect(278, 180, 652, 1000);
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right", googleSearchMaximizeContentSpace: true });
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(root.style.gridTemplateColumns).toBe(`181px ${"31px ".repeat(12)}minmax(0px, 1fr)`);
    adapter.restore();
    expect(root.style.gridTemplateColumns).toBe(tracks);
  });

  it("preserves sticky Ask anything wrappers inside AI Overview and formats inline Search instead for suggestions", () => {
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right" });
    const pane = document.getElementById("native-ai-pane")!;
    const ekizjc = document.getElementById("eKIzJc")!;
    const sticky = document.createElement("div");
    sticky.className = "eYq7id lk8i6";
    sticky.style.cssText = "position: sticky; bottom: 0px;";
    ekizjc.appendChild(sticky);

    const fprs = document.createElement("div");
    fprs.id = "fprs";
    fprs.setAttribute("role", "heading");
    fprs.setAttribute("aria-level", "2");
    fprs.innerHTML = 'These are results for <a id="fprsl" href="/search?q=gore+tex">gore tex</a>' +
      '<span class="X8u6Oc Pqkn2e">Search instead for <a href="/search?q=gortex">gortex</a></span>';
    pane.insertBefore(fprs, pane.firstChild);

    const probe = adapter.probe(document);
    expect(adapter.apply(document, probe)).toBe(true);
    expect(sticky.style.position).toBe("sticky");
    expect(sticky.style.bottom).toBe("0px");
    const sub = fprs.querySelector<HTMLElement>(".X8u6Oc")!;
    expect(document.getElementById("center_col")!.contains(fprs)).toBe(true);
    expect(sub.style.display).toBe("block");
    expect(sub.style.marginTop).toBe("4px");

    adapter.restore();
    expect(sticky.style.position).toBe("sticky");
    expect(sticky.style.bottom).toBe("0px");
    expect(sub.style.display).toBe("");
    expect(pane.contains(fprs)).toBe(true);
  });

  it("keeps .bzXtMb in place (Case A) when the AI Overview heading contains an inline <style> tag or source carousel and preserves Ask anything follow-up submission", () => {
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right" });
    const pane = document.getElementById("native-ai-pane")!;
    const ekizjc = document.getElementById("eKIzJc")!;
    const heading = pane.querySelector("h2")!;
    heading.innerHTML = "<style>.aio-title{color:#1a73e8}</style>AI Overview";

    const carousel = document.createElement("g-scrolling-carousel");
    carousel.textContent = "Source cards carousel";
    ekizjc.appendChild(carousel);

    // Attach a Wiz-style delegated follow-up submission listener on the outer .bzXtMb pane
    const followUpContainer = pane.querySelector(".lACQkd")!;
    followUpContainer.innerHTML = `
      <div class="follow-up-bar" data-component="follow-up">
        <textarea aria-label="Ask anything"></textarea>
        <button type="button" id="ask-send-btn" aria-label="Send">Send</button>
      </div>
    `;
    const textarea = followUpContainer.querySelector("textarea")!;
    const sendBtn = document.getElementById("ask-send-btn") as HTMLButtonElement;
    const submitted: string[] = [];
    const submitFollowUp = () => {
      const q = textarea.value.trim();
      if (!q) return;
      submitted.push(q);
      // Simulate Google appending a second .hdzaWe follow-up turn inside #eKIzJc
      const turn = document.createElement("div");
      turn.className = "hdzaWe follow-up-turn";
      turn.innerHTML = `<div class="h7Tj7e"><p>Follow-up response for: ${q}</p></div><button jsname="rPRdsc" aria-expanded="true">Show less</button>`;
      ekizjc.appendChild(turn);
      textarea.value = "";
    };
    pane.addEventListener("keydown", (event) => {
      if (event.target === textarea && event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        submitFollowUp();
      }
    });
    pane.addEventListener("click", (event) => {
      if ((event.target as Element).closest("#ask-send-btn")) {
        submitFollowUp();
      }
    });

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(adapter.apply(document, probe)).toBe(true);

    // Case A must hold: #eKIzJc stays inside #native-ai-pane (.bzXtMb), not detached into #rhs
    expect(pane.contains(ekizjc)).toBe(true);
    expect(document.querySelector(".myspace-ai-rail")).toBeNull();

    // 1. Submit via Enter key
    textarea.focus();
    textarea.value = "how efficient are solar panels?";
    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(submitted).toEqual(["how efficient are solar panels?"]);
    expect(pane.querySelectorAll(".hdzaWe")).toHaveLength(2);
    expect(adapter.probe(document)).toMatchObject({ status: "eligible", reason: "transformed" });
    expect(adapter.isTransformed()).toBe(true);

    // 2. Submit via Send button click while focus moves to the button
    textarea.value = "do they work on cloudy days?";
    sendBtn.focus();
    sendBtn.click();
    expect(submitted).toEqual(["how efficient are solar panels?", "do they work on cloudy days?"]);
    expect(pane.querySelectorAll(".hdzaWe")).toHaveLength(3);
    expect(adapter.probe(document)).toMatchObject({ status: "eligible", reason: "transformed" });
    expect(adapter.isTransformed()).toBe(true);
  });

  it("excludes AI Mode bootstrapper sub-grids from internal grid clamping and restores cleanly on csuir=1&udm=50&aioh=3#aof=1 SPA handoff", () => {
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right", googleSearchExtraSections: "side" });
    const pane = document.getElementById("native-ai-pane")!;
    const ekizjc = document.getElementById("eKIzJc")!;
    const followUpContainer = pane.querySelector(".lACQkd")!;
    followUpContainer.innerHTML = `
      <div class="b1NYf" data-xid="aim-bootstrapper-root">
        <div class="WzWwpc YtJc2b" role="main" data-xid="Lr04i">
          <div class="X5IHHb YNk70c" id="aim-header-grid"></div>
          <div class="y4VEUd YNk70c" id="aim-input-grid">
            <textarea class="ITIRGe" aria-label="Ask anything"></textarea>
          </div>
        </div>
      </div>
    `;

    const invalidated: number[] = [];
    adapter.setInvalidationHandler(() => invalidated.push(Date.now()));

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(adapter.apply(document, probe)).toBe(true);

    // Sub-grids inside aim-bootstrapper-root must NOT be forced to display: block !important
    const aimHeaderGrid = document.getElementById("aim-header-grid")!;
    const aimInputGrid = document.getElementById("aim-input-grid")!;
    expect(aimHeaderGrid.style.display).toBe("");
    expect(aimInputGrid.style.display).toBe("");
    expect(aimHeaderGrid.hasAttribute("data-myspace-managed")).toBe(false);
    expect(aimInputGrid.hasAttribute("data-myspace-managed")).toBe(false);

    // Simulate Google's in-place SPA transition to AI Mode (&csuir=1&udm=50&aioh=3#aof=1)
    document.body.classList.add("I4P0zd");
    document.getElementById("rcnt")!.classList.add("Dylz0d");
    document.getElementById("center_col")!.classList.add("Dylz0d");
    ekizjc.classList.add("Dylz0d", "OEFRze");
    ekizjc.setAttribute("data-lf-root", "");
    window.history.pushState({}, "", "/search?q=pitch+vc&csuir=1&udm=50&aioh=3#aof=1");

    expect(adapter.probe(document)).toEqual({ status: "ineligible", reason: "route-mismatch" });
    adapter.restore();
    expect(adapter.isTransformed()).toBe(false);
    expect(document.documentElement.dataset.myspaceAdapterState).toBe("restored");
    expect(pane.style.gridColumn).toBe("");
    expect(document.getElementById("center_col")!.style.gridColumn).toBe("");
    expect(document.querySelector("#rso > #native-questions")).not.toBeNull();
  });

  describe("Ask anything → AI Mode handoff", () => {
    // Live q=pitch+vc layout: #eKIzJc nests inside #rso > .ULSxyf > .MjjYud (the rail layout, Case B).
    const LIVE_LAYOUT = `
      <div id="main"><div id="cnt"><div id="rcnt" class="YNk70c">
        <div class="col" id="role-main" role="main">
          <div id="center_col"><div id="search"><div id="rso">
            <div class="ULSxyf" id="aio-uls"><div class="MjjYud" id="aio-mjj">
              <div id="eKIzJc" class="SePcAf"><div class="YzCcne">
                <h2 class="VW3apb">AI Overview</h2>
                <div class="hdzaWe">
                  <div class="rPeykc">Pitch VC is a venture capital concept...</div>
                  <div class="eYq7id lk8i6"><div class="lACQkd">
                    <textarea class="ITIRGe" aria-label="Ask anything"></textarea>
                    <button type="button" id="aim-send" aria-label="Send">Send</button>
                  </div></div>
                </div>
              </div></div>
            </div></div>
            <div class="MjjYud" id="organic-1"><div class="g"><div class="tF2Cxc"><a href="https://pitch.com"><h3>Pitch</h3></a></div></div></div>
          </div></div></div>
        </div>
      </div></div></div>`;
    const NATIVE_CHAIN = ["aio-mjj", "aio-uls", "rso", "search", "center_col", "role-main", "rcnt", "cnt", "main"];

    // Google's own hiding rule for in-place AI Mode.
    const installGoogleAiModeCss = () => {
      const style = document.createElement("style");
      style.textContent = ".Dylz0d:not([data-lf-root]) > :not(.Dylz0d):not([data-lf-root]) { display: none; }";
      document.head.appendChild(style);
    };

    // What Google's handler does on submit: walk up the AI root's *current* ancestors.
    const googleEntersAiMode = (root: HTMLElement) => {
      document.body.classList.add("I4P0zd");
      for (let el: HTMLElement | null = root; el && el !== document.body; el = el.parentElement) {
        el.classList.add("Dylz0d");
      }
      root.classList.add("OEFRze");
      root.setAttribute("data-lf-root", "");
    };

    const ancestorIds = (node: Element) => {
      const ids: string[] = [];
      for (let el = node.parentElement; el && el !== document.body; el = el.parentElement) ids.push(el.id);
      return ids;
    };

    const applyLive = () => {
      document.body.innerHTML = LIVE_LAYOUT;
      installGoogleAiModeCss();
      adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right", googleSearchExtraSections: "side" });
      const probe = adapter.probe(document);
      expect(adapter.apply(document, probe)).toBe(true);
      return document.getElementById("eKIzJc")!;
    };

    it.each(["left", "right"] as const)("shows the overview in the %s rail without ever moving Google's AI root", (side) => {
      document.body.innerHTML = LIVE_LAYOUT;
      const root = document.getElementById("eKIzJc")!;
      const nativeChain = ancestorIds(root);
      expect(nativeChain).toEqual(NATIVE_CHAIN);
      adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: side, googleSearchExtraSections: "side" });
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      expect(adapter.isTransformed()).toBe(true);
      expect(ancestorIds(root)).toEqual(nativeChain);
      expect(root.hasAttribute("data-myspace-ai-pinned")).toBe(true);
      expect(document.querySelector("#rhs > .myspace-ai-slot")).not.toBeNull();
      // Later amendments cannot move it either.
      adapter.amend(document);
      expect(ancestorIds(root)).toEqual(nativeChain);
    });

    it("keeps results and the AI root visible when Google enters AI Mode before any restore runs", () => {
      const root = applyLive();
      expect(getComputedStyle(root).position).toBe("absolute");
      // Google's walk runs while the layout is fully applied (no keydown pre-restore exists).
      googleEntersAiMode(root);
      for (const id of NATIVE_CHAIN) {
        expect(document.getElementById(id)!.classList.contains("Dylz0d")).toBe(true);
        expect(getComputedStyle(document.getElementById(id)!).display).not.toBe("none");
      }
      // Google's own rule hides the rest of the SERP, as it does natively.
      expect(getComputedStyle(document.getElementById("organic-1")!).display).toBe("none");
      // The pin's stylesheet lets go of the root on Google's markers, with no script involved.
      expect(getComputedStyle(root).position).not.toBe("absolute");
    });

    it.each([
      ["Enter in the Ask anything box", (root: HTMLElement) => {
        const textarea = document.querySelector<HTMLTextAreaElement>("textarea.ITIRGe")!;
        textarea.addEventListener("keydown", () => googleEntersAiMode(root));
        textarea.focus();
        textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      }],
      ["the Send button", (root: HTMLElement) => {
        const send = document.getElementById("aim-send")!;
        send.addEventListener("click", () => googleEntersAiMode(root));
        send.click();
      }],
      ["a route the extension never sees", (root: HTMLElement) => googleEntersAiMode(root)],
    ])("hands the page back to Google after AI Mode is entered by %s", async (_label, enter) => {
      const root = applyLive();
      const invalidated: number[] = [];
      adapter.setInvalidationHandler(() => invalidated.push(1));
      enter(root);
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(adapter.isTransformed()).toBe(false);
      expect(invalidated.length).toBeGreaterThan(0);
      expect(document.getElementById("rhs")).toBeNull();
      expect(root.hasAttribute("data-myspace-ai-pinned")).toBe(false);
      expect(ancestorIds(root)).toEqual(NATIVE_CHAIN);
      for (const id of NATIVE_CHAIN) {
        expect(getComputedStyle(document.getElementById(id)!).display).not.toBe("none");
      }
      window.history.pushState({}, "", "/search?q=pitch+vc&csuir=1&udm=50&aioh=3#aof=1");
      expect(adapter.probe(document)).toEqual({ status: "ineligible", reason: "route-mismatch" });
    });

    it("anchors the scroll on an organic result, never on the overview's own .MjjYud wrapper", () => {
      document.body.innerHTML = LIVE_LAYOUT;
      installGoogleAiModeCss();
      let scrollTop = 900;
      Object.defineProperty(window, "scrollY", { configurable: true, get: () => 900 });
      Object.defineProperty(document, "scrollingElement", { configurable: true, get: () => document.documentElement });
      Object.defineProperty(document.documentElement, "scrollTop", { configurable: true, get: () => scrollTop, set: (v: number) => { scrollTop = v; } });
      const root = document.getElementById("eKIzJc")!;
      // Visible in the viewport (768px high) before and after: the overview's wrapper jumps when the
      // overview is pinned out of the flow, the organic result stays where it is.
      document.getElementById("aio-mjj")!.getBoundingClientRect = () =>
        root.hasAttribute("data-myspace-ai-pinned") ? new DOMRect(0, -300, 600, 40) : new DOMRect(0, 100, 600, 500);
      document.getElementById("organic-1")!.getBoundingClientRect = () => new DOMRect(0, 640, 600, 80);
      document.querySelector<HTMLElement>("#organic-1 .tF2Cxc")!.getBoundingClientRect = () => new DOMRect(0, 640, 600, 80);
      document.querySelector<HTMLElement>("#organic-1 .g")!.getBoundingClientRect = () => new DOMRect(0, 640, 600, 80);
      adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right", googleSearchExtraSections: "side" });
      try {
        expect(adapter.apply(document, adapter.probe(document))).toBe(true);
        expect(root.hasAttribute("data-myspace-ai-pinned")).toBe(true);
        expect(scrollTop).toBe(900);
      } finally {
        delete (window as unknown as Record<string, unknown>).scrollY;
        delete (document as unknown as Record<string, unknown>).scrollingElement;
        delete (document.documentElement as unknown as Record<string, unknown>).scrollTop;
      }
    });

    it("keeps the layout while the user types in Ask anything", () => {
      applyLive();
      const textarea = document.querySelector<HTMLTextAreaElement>("textarea.ITIRGe")!;
      textarea.focus();
      textarea.value = "what is a pitch deck?";
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      expect(adapter.isTransformed()).toBe(true);
      expect(document.activeElement).toBe(textarea);
    });
  });
});

describe("Google's baseline on the live structure", () => {
  const DOMAIN = "google.com";
  let adapter: GoogleSearchAdapter;
  let store: Record<string, unknown>;
  let clock: number;
  let storage: chrome.storage.LocalStorageArea;
  let head: string;

  const failure = () => readHealState(store[healKey(DOMAIN)]).shapes[googleShapeKey(DOMAIN)]?.lastFailure;

  beforeEach(async () => {
    vi.useFakeTimers();
    head = document.head.innerHTML;
    window.history.replaceState({}, "", "/search?q=solar+inverter");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1657 });
    const parsed = new DOMParser().parseFromString(fixture, "text/html");
    document.head.innerHTML = parsed.head.innerHTML;
    document.body.innerHTML = parsed.body.innerHTML;
    store = {};
    clock = 1_000_000;
    storage = {
      get: vi.fn(async (keys: string | string[]) =>
        Object.fromEntries([keys].flat().filter((key) => key in store).map((key) => [key, structuredClone(store[key])]))),
      set: vi.fn(async (values: Record<string, unknown>) => { Object.assign(store, structuredClone(values)); }),
    } as unknown as chrome.storage.LocalStorageArea;
    await attach();
  });

  async function attach(): Promise<void> {
    const heal = new GoogleHeal(new HealRuntime(storage, () => clock, "1.2.3", vi.fn(async () => undefined)), DOMAIN, async () => "unavailable");
    await heal.load();
    adapter = new GoogleSearchAdapter();
    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "left" });
    adapter.useHeal(heal);
  }

  afterEach(() => {
    adapter.restore();
    vi.useRealTimers();
    document.head.innerHTML = head;
  });

  async function advance(ms: number): Promise<void> {
    clock += ms;
    await vi.advanceTimersByTimeAsync(ms);
  }

  /** Past the adapter's readiness wait, then every idle check that is due. */
  async function settle(): Promise<void> {
    await advance(LIFECYCLE_LIMITS.waitMs + IDLE_MIN_DELAY_MS);
    await vi.runAllTimersAsync();
  }

  it("holds on this page: the layout applies", () => {
    expect(adapter.probe(document).status).toBe("eligible");
  });

  it("declines with BASELINE_DRIFT once the page has settled, leaves it untouched and records the failure", async () => {
    document.getElementById("rso")!.id = "rso-next";
    const original = document.body.innerHTML;
    const invalidated = vi.fn();
    adapter.setInvalidationHandler(invalidated);
    // While the page may still be loading, a missing role only waits.
    expect(adapter.probe(document)).toEqual({ status: "ineligible", reason: "target-missing" });
    expect(failure()).toBeUndefined();
    await settle();
    expect(failure()).toEqual({ kind: "missing", at: expect.any(Number) });
    expect(invalidated).toHaveBeenCalled();
    const probe = adapter.probe(document);
    expect(probe.status).toBe("ineligible");
    expect(adapter.safetyStatus()).toEqual({ state: "declined", reason: "BASELINE_DRIFT" });
    expect(adapter.apply(document, probe)).toBe(false);
    expect(document.body.innerHTML).toBe(original);
  });

  it("records nothing for an element that is only late: it arrives before the page settles", async () => {
    const list = document.getElementById("rso")!;
    list.removeAttribute("id");
    expect(adapter.probe(document)).toEqual({ status: "ineligible", reason: "target-missing" });
    expect(adapter.safetyStatus().state).toBe("waiting");
    list.id = "rso";
    await settle();
    expect(failure()).toBeUndefined();
    expect(storage.set).not.toHaveBeenCalled();
    expect(adapter.probe(document).status).toBe("eligible");
  });

  it("records nothing for a list that arrives eight seconds after load, inside the readiness wait", async () => {
    const list = document.getElementById("rso")!;
    list.removeAttribute("id");
    expect(adapter.probe(document)).toEqual({ status: "ineligible", reason: "target-missing" });
    await advance(8_000);
    expect(failure()).toBeUndefined();
    list.id = "rso";
    await settle();
    expect(failure()).toBeUndefined();
    expect(storage.set).not.toHaveBeenCalled();
    expect(adapter.probe(document).status).toBe("eligible");
  });

  it("applies through the primary selector while it holds, whatever locator was learned", async () => {
    store[healKey(DOMAIN)] = { version: 1, shapes: { [googleShapeKey(DOMAIN)]: {
      rebinds: { resultsList: {
        target: { kind: "id", id: "rso-old-repair" }, state: "confirmed",
        fingerprint: { tag: "div", role: null, landmark: null, label: "", stableId: "rso-old-repair", classes: [],
          parent: { tag: "div", id: null }, siblings: { count: 1, index: 0 } },
      } },
      attempts: 0, failedAttempts: 0, modelCalls: 0, lastAttempt: 0, open: false, overrides: {}, hits: {},
    } } };
    adapter.restore();
    await attach();
    expect(adapter.probe(document).status).toBe("eligible");
    expect(adapter.safetyStatus().reason).not.toBe("BASELINE_DRIFT");
  });

  it("never reuses a role element from before a same-document navigation", () => {
    expect(adapter.probe(document).status).toBe("eligible");
    const before = document.getElementById("rso")!;
    // Google's next search keeps the old list in the page but gives #rso to a new one.
    window.history.pushState({}, "", "/search?q=solar+battery");
    before.removeAttribute("id");
    const next = document.createElement("div");
    next.id = "rso";
    before.after(next);
    const lookup = (adapter as unknown as { roleElement(doc: Document, role: string): HTMLElement | null }).roleElement(document, "resultsList");
    expect(lookup).toBe(next);
  });
});
