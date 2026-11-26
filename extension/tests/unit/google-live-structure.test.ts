import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GoogleSearchAdapter } from "../../src/content/adapters/google-search-adapter";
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
    expect(document.querySelector("#myspace-google-paa-panel #native-questions")).not.toBeNull();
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

  it("propagates .Dylz0d across restored #center_col / #rso ancestors when #eKIzJc was relocated to #rhs before AI Mode handoff", () => {
    // Reproduce live q=pitch+vc layout where #eKIzJc is nested inside #rso > .ULSxyf > .MjjYud (Case B relocation to #rhs)
    document.body.innerHTML = `
      <div id="main">
        <div id="cnt">
          <div id="rcnt" class="YNk70c">
            <div class="col" role="main" style="display:contents">
              <div id="center_col" class="s6JM6d">
                <div id="gevUs">
                  <div id="search">
                    <div>
                      <div id="rso">
                        <div class="ULSxyf" id="aio-uls">
                          <div class="MjjYud" id="aio-mjj">
                            <div id="eKIzJc" class="SePcAf" style="margin-bottom:30px">
                              <div class="YzCcne" data-mg-cp="YzCcne">
                                <h2 class="VW3apb">AI Overview</h2>
                                <div class="hdzaWe">
                                  <div class="rPeykc">Pitch VC is a venture capital concept...</div>
                                  <div jsname="rPRdsc" role="button" aria-expanded="true">Show more</div>
                                  <div class="eYq7id lk8i6">
                                    <div class="lACQkd">
                                      <div class="b1NYf" data-xid="aim-bootstrapper-root">
                                        <div class="WzWwpc YtJc2b" role="main" data-xid="Lr04i">
                                          <div class="y4VEUd YNk70c">
                                            <textarea class="ITIRGe" aria-label="Ask anything"></textarea>
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                        <div class="MjjYud" id="organic-1">
                          <div class="g"><div class="tF2Cxc"><a href="https://pitch.com"><h3>Pitch</h3></a></div></div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right", googleSearchExtraSections: "side" });
    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(adapter.apply(document, probe)).toBe(true);

    // Case B relocates #eKIzJc out of #rso > #aio-uls > #aio-mjj into #rhs
    const ekizjc = document.getElementById("eKIzJc")!;
    const rhs = document.getElementById("rhs")!;
    expect(rhs).not.toBeNull();
    expect(rhs.contains(ekizjc)).toBe(true);

    // Simulate Google's Enter handler on textarea.ITIRGe while #eKIzJc is still inside #rhs:
    // Google walks up ekizjc.parentElement (#rhs -> div.col -> #rcnt -> #cnt -> #main), skipping #center_col / #rso!
    document.body.classList.add("I4P0zd");
    for (let el: HTMLElement | null = ekizjc; el && el !== document.body; el = el.parentElement) {
      el.classList.add("Dylz0d");
    }
    ekizjc.classList.add("OEFRze");
    ekizjc.setAttribute("data-lf-root", "");
    window.history.pushState({}, "", "/search?q=pitch+vc&csuir=1&udm=50&aioh=3#aof=1");

    // Before restore(), #center_col and #rso did NOT receive .Dylz0d because #eKIzJc was inside #rhs
    expect(document.getElementById("center_col")!.classList.contains("Dylz0d")).toBe(false);
    expect(document.getElementById("rso")!.classList.contains("Dylz0d")).toBe(false);

    // Now adapter.restore() runs on URL/DOM invalidation
    adapter.restore();

    // #eKIzJc is back inside #aio-mjj inside #rso, #rhs is removed, AND every ancestor from #aio-mjj up to #main has .Dylz0d!
    expect(document.getElementById("rhs")).toBeNull();
    expect(document.getElementById("aio-mjj")!.contains(ekizjc)).toBe(true);
    for (const id of ["aio-mjj", "aio-uls", "rso", "search", "gevUs", "center_col", "rcnt", "cnt", "main"]) {
      expect(document.getElementById(id)!.classList.contains("Dylz0d")).toBe(true);
    }
    // Sibling organic result must NOT have .Dylz0d so Google's .Dylz0d > :not(.Dylz0d) rule hides it
    expect(document.getElementById("organic-1")!.classList.contains("Dylz0d")).toBe(false);
  });

  describe("Ask anything → AI Mode handoff guard", () => {
    const RELOCATED_LAYOUT = `
      <div id="main"><div id="cnt"><div id="rcnt" class="YNk70c">
        <div class="col" role="main" style="display:contents">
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

    // What Google's jsaction handler does on submit: walk up the AI root's *current* ancestors.
    const googleEntersAiMode = (ekizjc: HTMLElement) => {
      document.body.classList.add("I4P0zd");
      for (let el: HTMLElement | null = ekizjc; el && el !== document.body; el = el.parentElement) {
        el.classList.add("Dylz0d");
      }
      ekizjc.classList.add("OEFRze");
      ekizjc.setAttribute("data-lf-root", "");
    };

    const applyRelocated = () => {
      document.body.innerHTML = RELOCATED_LAYOUT;
      adapter.configure({ ...EDGE_PREFERENCES, googleSearchAiOverviewSide: "right", googleSearchExtraSections: "side" });
      const probe = adapter.probe(document);
      expect(adapter.apply(document, probe)).toBe(true);
      const ekizjc = document.getElementById("eKIzJc")!;
      expect(document.getElementById("rhs")!.contains(ekizjc)).toBe(true);
      return ekizjc;
    };

    const expectNativeAiModeChain = (ekizjc: HTMLElement) => {
      expect(adapter.isTransformed()).toBe(false);
      expect(document.getElementById("rhs")).toBeNull();
      expect(document.getElementById("aio-mjj")!.contains(ekizjc)).toBe(true);
      for (const id of ["aio-mjj", "aio-uls", "rso", "search", "center_col", "rcnt", "cnt", "main"]) {
        expect(document.getElementById(id)!.classList.contains("Dylz0d")).toBe(true);
      }
    };

    it("restores the native DOM before Google's Enter handler runs, so the Dylz0d walk takes the native chain", () => {
      const ekizjc = applyRelocated();
      const invalidated: number[] = [];
      adapter.setInvalidationHandler(() => invalidated.push(1));
      const textarea = document.querySelector<HTMLTextAreaElement>("textarea.ITIRGe")!;
      let parentSeenByGoogle: Element | null = null;
      textarea.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        parentSeenByGoogle = ekizjc.parentElement;
        googleEntersAiMode(ekizjc);
      });

      textarea.focus();
      textarea.value = "what is a pitch deck?";
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

      expect(parentSeenByGoogle).toBe(document.getElementById("aio-mjj"));
      expectNativeAiModeChain(ekizjc);
      expect(textarea.value).toBe("what is a pitch deck?");
      expect(document.activeElement).toBe(textarea);
      expect(invalidated.length).toBeGreaterThan(0);
      window.history.pushState({}, "", "/search?q=pitch+vc&csuir=1&udm=50&aioh=3#aof=1");
      expect(adapter.probe(document)).toEqual({ status: "ineligible", reason: "route-mismatch" });
    });

    it("restores the native DOM before Google's Send click handler runs", () => {
      const ekizjc = applyRelocated();
      const send = document.getElementById("aim-send")!;
      let parentSeenByGoogle: Element | null = null;
      send.addEventListener("click", () => {
        parentSeenByGoogle = ekizjc.parentElement;
        googleEntersAiMode(ekizjc);
      });
      send.click();
      expect(parentSeenByGoogle).toBe(document.getElementById("aio-mjj"));
      expectNativeAiModeChain(ekizjc);
    });

    it("ignores Shift+Enter (newline) and keeps the layout", () => {
      applyRelocated();
      const textarea = document.querySelector<HTMLTextAreaElement>("textarea.ITIRGe")!;
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
      expect(adapter.isTransformed()).toBe(true);
    });

    it("restores as a backstop when AI Mode is entered by a route it could not intercept", async () => {
      const ekizjc = applyRelocated();
      googleEntersAiMode(ekizjc);
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(adapter.isTransformed()).toBe(false);
      expect(document.getElementById("rhs")).toBeNull();
      expect(document.getElementById("aio-mjj")!.contains(ekizjc)).toBe(true);
      // The restore propagates Dylz0d up the native chain so #center_col is not hidden.
      for (const id of ["aio-mjj", "rso", "center_col", "rcnt", "main"]) {
        expect(document.getElementById(id)!.classList.contains("Dylz0d")).toBe(true);
      }
    });

    it("stops guarding once the layout is restored", () => {
      const ekizjc = applyRelocated();
      adapter.restore();
      const invalidated: number[] = [];
      adapter.setInvalidationHandler(() => invalidated.push(1));
      const textarea = document.querySelector<HTMLTextAreaElement>("textarea.ITIRGe")!;
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      expect(invalidated).toEqual([]);
      expect(document.getElementById("aio-mjj")!.contains(ekizjc)).toBe(true);
    });
  });
});
