import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GoogleSearchAdapter } from "../../src/content/adapters/google-search-adapter";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

const related = '<section id="related"><h2>People also search for</h2><a href="/search?q=one">One</a><a href="/search?q=two">Two</a></section>';
const questions = '<div class="MjjYud" id="questions"><h2>People also ask</h2><button aria-expanded="false">Why?</button></div>';
// Live Google wraps each section in a .MjjYud module.
const relatedModule = '<div class="MjjYud" id="related"><h2>People also search for</h2><a href="/search?q=one">One</a><a href="/search?q=two">Two</a></div>';
const EDGE = { ...DEFAULT_PREFERENCES, googleSearchExtraSections: "edge" as const };
const SIDE = { ...DEFAULT_PREFERENCES, googleSearchExtraSections: "side" as const };
const page = (content: string, rhs = "") => `<div id="rcnt"><div id="center_col"><div id="search"><div id="rso">
  <div class="g"><h3>Native web result</h3></div>${content}</div></div></div>${rhs}</div>`;

describe("conservative Google module placement", () => {
  let adapter: GoogleSearchAdapter;
  let width: number;
  beforeEach(() => {
    width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    adapter = new GoogleSearchAdapter();
    adapter.configure(EDGE);
  });
  afterEach(() => {
    adapter.restore();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  });

  it.each(["Weather", "Calculator", "Discussions and forums", "Images", "Top stories", "Sponsored", "Shopping", "Maps", "Unknown module"])(
    "preserves %s and its native controls instead of guessing from a wrapper class", (label) => {
      document.body.innerHTML = page(`<div class="ULSxyf" id="native"><h2>${label}</h2><button>Native control</button></div>`);
      const markup = document.body.innerHTML;
      const control = document.querySelector("#native button");
      expect(adapter.probe(document).status).toBe("ineligible");
      expect(document.body.innerHTML).toBe(markup);
      expect(document.querySelector("#native button")).toBe(control);
    },
  );

  it.each(["block", "flex", "grid"])("does not append left-side sections to Google's own side panel in a native %s right column", (display) => {
    adapter.configure(SIDE);
    document.body.innerHTML = page(relatedModule + questions, '<div id="rhs"><article id="context">Knowledge card</article></div>');
    document.getElementById("rcnt")!.style.display = display;
    const markup = document.body.innerHTML;
    const probe = adapter.probe(document);
    expect(probe.targets?.map((node) => node.id)).toEqual(["related", "questions"]);
    expect(adapter.apply(document, probe)).toBe(true);
    expect(Array.from(document.getElementById("rhs")!.children).map((node) => node.id)).toEqual(["context"]);
    expect(document.querySelector("#myspace-google-related-panel > #related")).not.toBeNull();
    expect(document.getElementById("myspace-google-side")).toBeNull();
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it.each([1000, 1099, 1100, 1440])("uses the side column only when the %i px viewport has capacity", (viewport) => {
    adapter.configure(SIDE);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: viewport });
    document.body.innerHTML = page(relatedModule + questions);
    const probe = adapter.probe(document);
    expect(probe.targets?.map((node) => node.id)).toEqual(["related", "questions"]);
    expect(adapter.apply(document, probe)).toBe(true);
    if (viewport >= 1100) {
      expect(Array.from(document.getElementById("myspace-google-side")!.children).map((node) => node.id)).toEqual(["questions"]);
      expect(document.querySelector("#myspace-google-related-panel > #related")).not.toBeNull();
    } else {
      expect(document.getElementById("myspace-google-side")).toBeNull();
      expect(document.querySelector("#myspace-google-related-panel > #related")).not.toBeNull();
      expect(document.querySelector("#myspace-google-paa-panel > #questions")).not.toBeNull();
    }
  });

  it("uses the remaining space beside native results as a capacity constraint", () => {
    adapter.configure(SIDE);
    document.body.innerHTML = page(relatedModule + questions);
    document.getElementById("center_col")!.getBoundingClientRect = () => new DOMRect(180, 200, 1000, 1000);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.getElementById("myspace-google-side")).toBeNull();
    expect(document.querySelector("#myspace-google-paa-panel > #questions")).not.toBeNull();
  });

  it.each([1000, 1099, 1100])("requires two readable columns before moving AI at %i px", (viewport) => {
    document.body.innerHTML = page("");
    document.getElementById("center_col")!.insertAdjacentHTML("afterbegin", '<div id="Odp5De"><h2>AI Overview</h2><p>A usable answer.</p></div>');
    Object.defineProperty(window, "innerWidth", { configurable: true, value: viewport });
    expect(adapter.probe(document).status).toBe(viewport >= 1100 ? "eligible" : "ineligible");
  });

  it.each(['style="display:none"', "hidden"])("does not reveal a hidden native right column (%s)", (attribute) => {
    adapter.configure(SIDE);
    document.body.innerHTML = page(relatedModule + questions, `<div id="rhs" ${attribute}><div>Hidden native card</div></div>`);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.querySelector("#myspace-google-side > #questions")).not.toBeNull();
    expect(document.querySelector("#rhs #questions")).toBeNull();
    expect(document.getElementById("rhs")!.getAttribute("style")).toBe(attribute.startsWith("style") ? "display:none" : null);
  });

  it("does not extract Questions from an ambiguous shared module or an ordinary web result", () => {
    document.body.innerHTML = page('<div class="ULSxyf"><h2>People also ask</h2><h2>Shopping</h2><button>Buy</button></div>' +
      '<div class="g"><h3>People also ask</h3><p>Article</p></div>');
    expect(adapter.probe(document).status).toBe("ineligible");
  });

  it("restores native Questions before a genuinely late AI answer takes over", () => {
    document.body.innerHTML = page(questions);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const nativeQuestions = document.querySelector("#myspace-google-paa-panel > #questions");
    expect(nativeQuestions).not.toBeNull();
    document.getElementById("center_col")!.insertAdjacentHTML("afterbegin", '<div id="Odp5De"><h2>AI Overview</h2><p>Usable answer</p></div>');
    const probe = (() => {
      expect(adapter.probe(document)).toMatchObject({ status: "ineligible", reason: "target-invalidated" });
      adapter.restore();
      return adapter.probe(document);
    })();
    expect(probe.targets).toBeUndefined();
    expect(probe.target?.id).toBe("Odp5De");
    expect(adapter.apply(document, probe)).toBe(true);
    expect(document.getElementById("rhs")!.style.gridColumn).toBe("14 / -1");
    expect(document.querySelector("#rso > #questions")).toBe(nativeQuestions);
    expect(document.getElementById("myspace-google-paa")).toBeNull();
  });

  it("recognizes the dedicated AI container inside results before considering related searches", () => {
    document.body.innerHTML = page('<div id="Odp5De"><h2>AI Overview</h2><p>A usable solar explanation.</p></div>' + related);
    const probe = adapter.probe(document);
    expect(probe.target?.id).toBe("Odp5De");
    expect(probe.targets).toBeUndefined();
  });

  it("recognizes a native AI answer already in the right column", () => {
    document.body.innerHTML = page(related, '<div id="rhs"><div class="hdzaWe" id="native-ai"><p>A usable solar explanation.</p><button jsname="rPRdsc">Show more</button></div></div>');
    const probe = adapter.probe(document);
    expect(probe.target?.id).toBe("native-ai");
    expect(probe.targets).toBeUndefined();
    expect(adapter.apply(document, probe)).toBe(true);
    expect(document.getElementById("rhs")!.style.gridColumn).toBe("14 / -1");
  });

  it.each([
    ["results", 'data-attrid="AIOverview"'], ["right", 'data-attrid="AIOverview"'],
    ["results", 'data-component="uni-ai-generated-summary"'], ["right", 'data-component="uni-ai-generated-summary"'],
    ["results", 'class="ai-overview-container"'], ["right", 'class="ai-overview-container"'],
  ])("recognizes an explicit AI marker in %s without requiring a visible title (%s)", (location, marker) => {
    const answer = `<div id="marked-ai" ${marker}><p>Solar cells generate direct current.</p></div>`;
    document.body.innerHTML = location === "results" ? page(answer + related) : page(related, `<div id="rhs">${answer}</div>`);
    const probe = adapter.probe(document);
    expect(probe.target?.id).toBe("marked-ai");
    expect(probe.targets).toBeUndefined();
  });

  it.each(["left", "right"] as const)("separates Related searches from a shared AI pane while retaining AI on the %s", (side) => {
    document.body.innerHTML = `<div id="rcnt" style="display:grid"><div id="shared-ai-pane">${related}<div id="Odp5De"><h2>AI Overview</h2><p>A usable solar explanation.</p></div></div><div id="center_col"><div id="search"><div id="rso"><div class="g">Native results</div></div></div></div></div>`;
    const markup = document.body.innerHTML;
    adapter.configure({ ...EDGE, googleSearchAiOverviewSide: side });
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.querySelector("#myspace-google-related-panel > #related")).not.toBeNull();
    expect(document.querySelector("#shared-ai-pane #related")).toBeNull();
    expect(document.getElementById("rhs")!.style.gridColumn).toBe(side === "left" ? "2 / span 12" : "14 / -1");
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it("puts related searches in a Tools row widget without creating a right column", () => {
    adapter.configure(EDGE);
    document.body.innerHTML = page(related + questions);
    const markup = document.body.innerHTML;
    const module = document.getElementById("related")!;
    const link = module.querySelector("a")!;
    let clicks = 0;
    link.addEventListener("click", (event) => { event.preventDefault(); clicks++; });
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.getElementById("rhs")).toBeNull();
    expect(document.querySelector("#myspace-google-related-panel > #related")).toBe(module);
    (document.querySelector("#myspace-google-related > button") as HTMLButtonElement).click();
    link.click();
    expect(clicks).toBe(1);
    expect(link.getAttribute("href")).toBe("/search?q=one");
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it("keeps a pinned Questions panel open when related searches arrive on a page without AI", async () => {
    adapter.configure(EDGE);
    document.body.innerHTML = page(questions);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const trigger = document.querySelector<HTMLButtonElement>("#myspace-google-paa > button")!;
    trigger.click();
    document.getElementById("rso")!.insertAdjacentHTML("beforeend", related);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector("#myspace-google-related-panel > #related")).not.toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(trigger.getAttribute("aria-pressed")).toBe("true");
  });

  it("removes an empty Related widget without resurrecting Google's deleted content", async () => {
    adapter.configure(EDGE);
    document.body.innerHTML = page(related);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    document.getElementById("related")!.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.getElementById("myspace-google-related")).toBeNull();
    adapter.restore();
    expect(document.getElementById("related")).toBeNull();
  });

  it("restores related searches exactly across popup and placement changes", () => {
    document.body.innerHTML = page(relatedModule);
    const markup = document.body.innerHTML;
    for (const [placement, popup] of [
      ["edge", true],
      ["results", false],
      ["side", true],
      ["edge", false],
    ] as const) {
      adapter.configure({
        ...DEFAULT_PREFERENCES,
        googleSearchExtraSections: placement,
        googleSearchRelatedSearchesPopup: popup,
      });
      const probe = adapter.probe(document);
      if (!popup) {
        expect(probe.status).toBe("ineligible");
        expect(document.querySelector("#rso > #related")).not.toBeNull();
      } else {
        expect(adapter.apply(document, probe)).toBe(true);
        // Related searches take their dropdown whenever the popup setting is on.
        expect(document.querySelector("#myspace-google-related-panel > #related")).not.toBeNull();
      }
    }
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it("does not promote AI markers inside an ordinary web result", () => {
    adapter.configure(EDGE);
    document.body.innerHTML = page('<div class="g"><div id="Odp5De"><h2>AI Overview</h2><p>An article about AI.</p></div></div>' + related);
    const probe = adapter.probe(document);
    expect(probe.target?.id).toBe("related");
    expect(probe.targets?.map((node) => node.id)).toEqual(["related"]);
  });

  it("does not extract a shared related-search wrapper that includes an unrelated module", () => {
    adapter.configure(EDGE);
    document.body.innerHTML = page('<section><h2>People also search for</h2><h2>Weather</h2><p>Sunny</p><a href="/search?q=one">One</a><a href="/search?q=two">Two</a></section>');
    const markup = document.body.innerHTML;
    expect(adapter.probe(document).status).toBe("ineligible");
    expect(document.body.innerHTML).toBe(markup);
  });

  it("keeps modules native when there is no usable space after Google's Tools controls", () => {
    adapter.configure(EDGE);
    document.body.innerHTML = '<nav id="top_nav"><a role="tab">All</a><button>Tools</button></nav>' + page(related + questions);
    document.querySelector("#top_nav a")!.getBoundingClientRect = () => new DOMRect(180, 180, 30, 40);
    document.querySelector("#top_nav button")!.getBoundingClientRect = () => new DOMRect(1350, 180, 80, 40);
    const markup = document.body.innerHTML;
    expect(adapter.probe(document).status).toBe("ineligible");
    expect(document.body.innerHTML).toBe(markup);
  });
});
