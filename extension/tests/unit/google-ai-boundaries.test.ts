import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GoogleSearchAdapter } from "../../src/content/adapters/google-search-adapter";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

const SIDE_PREFERENCES = { ...DEFAULT_PREFERENCES, googleSearchExtraSections: "side" as const };

const images = '<section class="ULSxyf" id="tie-images"><h2>Images</h2><img alt="Four-in-hand knot" src="/tie.png"><a href="/search?q=tie&udm=2">More images</a></section>';
const related = '<section class="MjjYud" id="tie-related"><h2>People also search for</h2><a href="/search?q=four+in+hand">Four in hand</a><a href="/search?q=windsor+knot">Windsor knot</a></section>';
const answer = '<section id="Odp5De"><h2>AI Overview</h2><p>Place the wide end over the narrow end, loop it through and tighten the knot.</p></section>';

describe("tie query AI boundaries and native fallback", () => {
  let adapter: GoogleSearchAdapter;
  let url: string;
  let width: number;
  beforeEach(() => {
    width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1657 });
    url = location.href;
    history.replaceState(null, "", "?q=how+to+tie+a+tie&newwindow=1&biw=1657&bih=996");
    adapter = new GoogleSearchAdapter();
    adapter.configure(SIDE_PREFERENCES);
  });
  afterEach(() => {
    adapter.restore();
    history.replaceState(null, "", url);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  });

  it.each(["block", "flex", "grid"])("keeps an independent Images section out of the AI pane in a %s layout", (display) => {
    document.body.innerHTML = `<div id="rcnt" style="display:${display}"><div class="M8OgIe" id="shared-pane">${images}${answer}</div><div id="center_col"><div id="search"><div id="rso"><div class="g"><h3>Native tie result</h3></div></div></div></div></div>`;
    const markup = document.body.innerHTML;
    const imageModule = document.getElementById("tie-images")!;
    const image = imageModule.querySelector("img");
    const probe = adapter.probe(document);
    expect(probe.target?.id).toBe("Odp5De");
    expect(adapter.apply(document, probe)).toBe(true);
    // The AI root keeps its native parent and is pinned over a slot in the rail.
    const ai = document.getElementById("Odp5De")!;
    expect(ai.closest("#rhs")).toBeNull();
    expect(ai.parentElement?.id).toBe("shared-pane");
    expect(ai.hasAttribute("data-myspace-ai-pinned")).toBe(true);
    expect(document.querySelector("#rhs > .myspace-ai-slot")).not.toBeNull();
    expect(document.getElementById("rhs")!.style.gridColumn).toBe("14 / -1");
    expect(document.getElementById("center_col")!.contains(imageModule)).toBe(true);
    expect(document.getElementById("rhs")!.contains(imageModule)).toBe(false);
    expect(imageModule.querySelector("img")).toBe(image);
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it("bounds a title-based AI answer before its shared Images wrapper", () => {
    document.body.innerHTML = `<div id="rcnt"><div class="M8OgIe" id="shared-pane">${images}${answer.replace('id="Odp5De"', 'id="plain-ai"')}</div><div id="center_col"><div id="search"><div id="rso"><div class="g">Native tie result</div></div></div></div></div>`;
    expect(adapter.probe(document).target?.id).toBe("plain-ai");
  });

  it.each(["block", "flex", "grid"])("moves sections to the side column without restyling native %s results", (display) => {
    document.body.innerHTML = `<div id="rcnt" style="display:${display};width:1200px"><div id="center_col" style="width:652px"><div id="search"><div id="rso">${images}<div class="g"><h3>Native tie result</h3><p>Original snippet</p></div>${related}</div></div></div></div>`;
    const root = document.getElementById("rcnt")!;
    const center = document.getElementById("center_col")!;
    const originalRoot = root.getAttribute("style");
    const originalCenter = center.getAttribute("style");
    const imageModule = document.getElementById("tie-images")!;
    const originalImageParent = imageModule.parentElement;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    if (display === "grid") {
      expect(center.style.gridColumn).toBe("2 / span 12");
      expect(center.style.gridRow).toBe("1");
    } else {
      expect(root.getAttribute("style")).toBe(originalRoot);
      expect(center.getAttribute("style")).toBe(originalCenter);
    }
    const column = document.getElementById("myspace-google-side")!;
    expect(Array.from(column.children).map((node) => node.id)).toEqual(["tie-images"]);
    expect(document.querySelector("#myspace-google-related-panel > #tie-related")).not.toBeNull();
    adapter.restore();
    expect(root.getAttribute("style")).toBe(originalRoot);
    expect(center.getAttribute("style")).toBe(originalCenter);
    expect(imageModule.parentElement).toBe(originalImageParent);
    expect(document.getElementById("myspace-google-side")).toBeNull();
    expect(document.getElementById("myspace-google-result-styles")).toBeNull();
  });

  it.each(["AI Overview", "AI Overview is not available for this search", "Generating…"])("keeps an unavailable AI shell native (%s)", (text) => {
    document.body.innerHTML = `<div id="rcnt"><div id="center_col"><div id="search"><div id="rso">${images}<section id="Odp5De"><h2>${text}</h2></section>${related}</div></div></div></div>`;
    const probe = adapter.probe(document);
    expect(probe.targets?.map((node) => node.id)).toEqual(["tie-images", "tie-related"]);
  });

  it("does not mistake image captions mentioning AI Overview for an AI answer", () => {
    document.body.innerHTML = `<div id="rcnt"><div class="M8OgIe" id="image-pane">${images}<p>AI Overview examples</p></div><div id="center_col"><div id="search"><div id="rso"><div class="g">Native result</div>${related}</div></div></div></div>`;
    expect(adapter.probe(document).targets?.map((node) => node.id)).toEqual(["tie-related"]);
  });

  it("still places AI on the right when the Tools row has no space for extra controls", () => {
    document.body.innerHTML = `<nav id="top_nav"><a role="tab">All</a><button>Tools</button></nav><div id="rcnt"><div id="center_col">${answer}<div id="search"><div id="rso">${images}<div class="g">Native result</div></div></div></div></div>`;
    document.querySelector("#top_nav a")!.getBoundingClientRect = () => new DOMRect(180, 180, 30, 40);
    document.querySelector("#top_nav button")!.getBoundingClientRect = () => new DOMRect(1580, 180, 70, 40);
    const probe = adapter.probe(document);
    expect(probe.target?.id).toBe("Odp5De");
    expect(adapter.apply(document, probe)).toBe(true);
    expect(document.getElementById("rhs")!.style.gridColumn).toBe("14 / -1");
    // Sections go below the overview, which needs no room in the Tools row.
    expect(document.querySelector("#rhs > #tie-images")).not.toBeNull();
    expect(document.getElementById("myspace-google-search-options")).toBeNull();
  });

  it("positions the side column beside a non-grid results column and restores it when that space disappears", () => {
    document.body.innerHTML = `<div id="rcnt"><div id="center_col" style="width:652px"><div id="search"><div id="rso">${images}<div class="g">Native result</div>${related}</div></div></div></div>`;
    const center = document.getElementById("center_col")!;
    let columnWidth = 652;
    center.getBoundingClientRect = () => new DOMRect(180, 280, columnWidth, 1000);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const aside = document.getElementById("myspace-google-side")!;
    expect(aside.style.left).toBe("868px");
    expect(aside.style.top).toBe("280px");
    expect(aside.style.width).toBe("600px");
    expect(center.getAttribute("style")).toBe("width:652px");
    columnWidth = 1200;
    expect(adapter.probe(document)).toMatchObject({ status: "ineligible", reason: "target-invalidated" });
    // Probing is read-only: the runtime answers an invalidated plan with a planned restore.
    expect(document.getElementById("myspace-google-side")).not.toBeNull();
    adapter.restore();
    expect(document.querySelector("#rso > #tie-related")).not.toBeNull();
    expect(document.getElementById("myspace-google-side")).toBeNull();
  });

  it("keeps a native RHS Images module with results when that column becomes the AI pane", () => {
    document.body.innerHTML = `<div id="rcnt"><div id="center_col">${answer}<div id="search"><div id="rso"><div class="g">Native result</div></div></div></div><div id="rhs">${images}</div></div>`;
    const markup = document.body.innerHTML;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.querySelector("#center_col > #tie-images")).not.toBeNull();
    expect(document.querySelector("#rhs #tie-images")).toBeNull();
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it.each(["AI Overview is not available for this search.", "Something went wrong.", "Generating…", "AI responses may include mistakes. Learn more."])("does not use a notice as an AI answer (%s)", (notice) => {
    document.body.innerHTML = `<div id="rcnt"><div id="center_col"><section id="Odp5De"><h2>AI Overview</h2><p>${notice}</p></section><div id="search"><div id="rso">${images}${related}</div></div></div></div>`;
    expect(adapter.probe(document).targets?.map((node) => node.id)).toEqual(["tie-images", "tie-related"]);
  });
});
