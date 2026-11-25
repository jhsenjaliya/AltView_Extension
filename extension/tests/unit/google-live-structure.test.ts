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
});
