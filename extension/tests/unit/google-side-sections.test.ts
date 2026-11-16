import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GoogleSearchAdapter } from "../../src/content/adapters/google-search-adapter";
import { findSideSections, ruleForHeading, SIDE_SECTION_RULES } from "../../src/content/adapters/google-sections";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

const SIDE = { ...DEFAULT_PREFERENCES, googleSearchExtraSections: "side" as const };

// Live Google wraps each section in .ULSxyf > .MjjYud inside #rso, #botstuff or #bres.
const section = (id: string, heading: string, body = "<p>Item</p>") =>
  `<div class="ULSxyf" id="${id}"><div class="MjjYud"><h2 role="heading" aria-level="2">${heading}</h2>${body}</div></div>`;
const result = (id: string) =>
  `<div class="MjjYud" id="${id}"><div class="tF2Cxc"><a href="https://example.com/${id}"><h3>Result ${id}</h3></a></div></div>`;
const relatedBody = '<a href="/search?q=one">One</a><a href="/search?q=two">Two</a>';
const page = (rso: string, bres = "", rcntStyle = "") =>
  `<div id="rcnt" style="${rcntStyle}"><div id="center_col"><div id="search"><div id="rso">${rso}</div></div>` +
  `<div id="botstuff"><div id="bres">${bres}</div></div></div></div>`;
const overview = '<div id="Odp5De"><h2>AI Overview</h2><p>A usable generated answer about the query.</p></div>';

function ids(element: Element | null): string[] {
  return Array.from(element?.children ?? []).map((child) => child.id);
}

describe("Google side column for extra sections", () => {
  let adapter: GoogleSearchAdapter;
  let width: number;
  let url: string;
  beforeEach(() => {
    width = window.innerWidth;
    url = location.href;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1657 });
    history.replaceState(null, "", "?q=taylor+swift");
    adapter = new GoogleSearchAdapter();
    adapter.configure(SIDE);
  });
  afterEach(() => {
    adapter.restore();
    history.replaceState(null, "", url);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  });

  it.each([
    ["Videos", "videos"], ["Short videos", "videos"], ["Popular products", "products"], ["More products", "products"],
    ["Find related products & services", "products"], ["Top stories", "top-stories"], ["People also ask", "questions"],
    ["Images", "images"], ["What people are saying", "discussions"], ["Discussions and forums", "discussions"],
    ["Latest posts from Taylor Swift", "discussions"], ["Songs", "carousel"], ["Albums", "carousel"],
    ["People also search for", "related"], ["Related searches", "related"],
  ])("recognizes the %s heading as %s", (heading, kind) => {
    expect(ruleForHeading(heading)?.kind).toBe(kind);
  });

  it.each(["Web results", "Sponsored results", "In stores nearby", "Recipes", "In this video", "Weather", "You said: taylor swift", "Places"])(
    "does not recognize %s, which stays with the results", (heading) => {
      expect(ruleForHeading(heading)).toBeNull();
    },
  );

  it("orders the side column by priority, not page order, and keeps results in place", () => {
    document.body.innerHTML = page(
      section("songs", "Songs") + result("r1") + section("related-top", "People also search for", relatedBody) +
      section("paa", "People also ask") + result("r2") + section("stories", "Top stories") + section("videos", "Videos") +
      section("talk", "What people are saying") + section("products", "Popular products") + section("images", "Images"),
    );
    const markup = document.body.innerHTML;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(ids(document.getElementById("myspace-google-side"))).toEqual(
      ["videos", "products", "stories", "paa", "images", "talk", "songs"],
    );
    // Related searches are links and keep their Tools row dropdown.
    expect(document.querySelector("#myspace-google-related-panel > #related-top")).not.toBeNull();
    expect(ids(document.getElementById("rso"))).toEqual(["r1", "r2"]);
    expect(document.getElementById("myspace-google-paa")).toBeNull();
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it("keeps ads, spelling corrections and unrecognized answers with the results", () => {
    document.body.innerHTML = page(
      '<div id="tads"><div class="MjjYud"><h2>Sponsored results</h2><a href="https://ads.example">Ad</a></div></div>' +
      '<div class="ULSxyf" id="spell"><div class="MjjYud"><h2>Did you mean</h2></div></div>' +
      section("local", "Places", "<p>Map</p>") + section("recipes", "Recipes") + section("clip", "In this video") +
      result("r1") + section("paa", "People also ask"),
    );
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(ids(document.getElementById("myspace-google-side"))).toEqual(["paa"]);
    expect(ids(document.getElementById("rso"))).toEqual(["tads", "spell", "local", "recipes", "clip", "r1"]);
  });

  it.each([
    ["python tutorial video", "videos", "Videos"],
    ["eiffel tower images", "images", "Images"],
  ])("keeps %s's %s with the results because the query asks for them", (query, id, heading) => {
    history.replaceState(null, "", `?q=${encodeURIComponent(query)}`);
    document.body.innerHTML = page(section(id, heading) + result("r1") + section("paa", "People also ask"));
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(ids(document.getElementById("myspace-google-side"))).toEqual(["paa"]);
    expect(document.querySelector(`#rso > #${id}`)).not.toBeNull();
  });

  it("recognizes a section whose title Google keeps only for screen readers, but not a hidden section", () => {
    document.body.innerHTML = page(result("r1") +
      '<div class="ULSxyf" id="paa"><div class="MjjYud"><div style="display:none"><h2>People also ask</h2></div><button>Why?</button></div></div>' +
      '<div class="ULSxyf" id="gone" style="display:none"><div class="MjjYud"><h2>Top stories</h2></div></div>');
    expect(findSideSections(document).map((found) => found.block.id)).toEqual(["paa"]);
  });

  it("leaves a section whose content another extension hid", () => {
    document.body.innerHTML = page(result("r1") +
      '<div class="ULSxyf" id="paa"><div class="MjjYud"><div class="A6K0A" style="display:none"><h2>People also ask</h2><button>Why?</button></div></div></div>' +
      '<div class="ULSxyf" id="stories"><div class="MjjYud"><div style="visibility:hidden"><h2>Top stories</h2></div><a href="/story">Story</a></div></div>');
    expect(findSideSections(document).map((found) => found.block.id)).toEqual(["stories"]);
  });

  it("does not move a wrapper holding two different sections", () => {
    document.body.innerHTML = page(
      '<div class="ULSxyf" id="shared"><div class="MjjYud"><h2>Top stories</h2><h2>Videos</h2></div></div>' + result("r1"),
    );
    const markup = document.body.innerHTML;
    expect(findSideSections(document)).toEqual([]);
    expect(adapter.probe(document).status).toBe("ineligible");
    expect(document.body.innerHTML).toBe(markup);
  });

  it("puts related searches alone in their dropdown without opening a side column", () => {
    document.body.innerHTML = page(result("r1"), section("related", "People also search for", relatedBody));
    const markup = document.body.innerHTML;
    const probe = adapter.probe(document);
    expect(adapter.apply(document, probe)).toBe(true);
    expect(document.getElementById("myspace-google-side")).toBeNull();
    expect(document.querySelector("#myspace-google-related-panel > #related")).not.toBeNull();
    // A window with room for the column does not re-plan a page that has nothing for it.
    expect(adapter.probe(document)).toMatchObject({ status: "eligible", reason: "transformed" });
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it("hands related searches from the side column to their dropdown once the Tools row has room", () => {
    document.body.innerHTML = '<nav id="top_nav"><a role="tab">All</a><button>Tools</button></nav>' +
      page(result("r1") + section("paa", "People also ask"), section("related", "People also search for", relatedBody));
    const tools = document.querySelector<HTMLElement>("#top_nav button")!;
    document.querySelector("#top_nav a")!.getBoundingClientRect = () => new DOMRect(180, 180, 30, 40);
    tools.getBoundingClientRect = () => new DOMRect(1500, 180, 80, 40);
    const markup = document.body.innerHTML;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(ids(document.getElementById("myspace-google-side"))).toEqual(["paa", "related"]);
    tools.getBoundingClientRect = () => new DOMRect(300, 180, 80, 40);
    adapter.amend(document);
    expect(ids(document.getElementById("myspace-google-side"))).toEqual(["paa"]);
    const related = document.getElementById("related")!;
    expect(document.getElementById("myspace-google-related-panel")!.contains(related)).toBe(true);
    expect(related.hasAttribute("data-myspace-side-section")).toBe(false);
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it("places a section that arrives late in its priority slot", () => {
    document.body.innerHTML = page(result("r1") + section("paa", "People also ask"), section("related", "People also search for", relatedBody));
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(ids(document.getElementById("myspace-google-side"))).toEqual(["paa"]);
    document.getElementById("rso")!.insertAdjacentHTML("beforeend", section("videos", "Videos"));
    adapter.amend(document);
    expect(ids(document.getElementById("myspace-google-side"))).toEqual(["videos", "paa"]);
    adapter.restore();
    expect(document.querySelector("#rso > #videos")).not.toBeNull();
    expect(document.querySelector("#bres > #related")).not.toBeNull();
  });

  it("does not move a section while the user is typing inside it", () => {
    document.body.innerHTML = page(result("r1") + section("paa", "People also ask"));
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    document.getElementById("rso")!.insertAdjacentHTML("beforeend",
      '<div class="ULSxyf" id="late"><div class="MjjYud"><h2>Top stories</h2><input id="note" value=""></div></div>');
    document.getElementById("note")!.focus();
    adapter.amend(document);
    expect(document.querySelector("#rso > #late")).not.toBeNull();
  });

  it("joins Google's own side panel instead of creating a column", () => {
    document.body.innerHTML = page(result("r1") + section("videos", "Videos")).replace(
      "</div></div></div>",
      '</div></div></div><div id="rhs"><div id="profile">Taylor Swift · Singer</div></div>',
    );
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(ids(document.getElementById("rhs"))).toEqual(["profile", "videos"]);
    expect(document.getElementById("myspace-google-side")).toBeNull();
  });

  it("puts the column into Google's page grid beside the results without restyling them", () => {
    document.body.innerHTML = page(result("r1") + section("paa", "People also ask"), "", "display:grid");
    const center = document.getElementById("center_col")!;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const column = document.getElementById("myspace-google-side")!;
    expect(column.previousElementSibling).toBe(center);
    expect(column.style.gridColumn).toBe("14 / -1");
    expect(column.style.position).toBe("");
    expect(column.getAttribute("role")).toBe("complementary");
    expect(center.hasAttribute("style")).toBe(false);
  });

  it("falls back to Tools row dropdowns when the window narrows, and back again when it widens", () => {
    document.body.innerHTML = page(result("r1") + section("paa", "People also ask") +
      section("talk", "Discussions and forums"), section("related", "People also search for", relatedBody));
    const markup = document.body.innerHTML;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1050 });
    expect(adapter.probe(document)).toMatchObject({ status: "ineligible", reason: "target-invalidated" });
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.getElementById("myspace-google-side")).toBeNull();
    expect(document.getElementById("myspace-google-paa-panel")!.textContent).toContain("People also ask");
    expect(document.getElementById("myspace-google-related-panel")!.textContent).toContain("People also search for");
    // Discussions have no dropdown and stay with the results.
    expect(document.querySelector("#rso > #talk")).not.toBeNull();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1657 });
    expect(adapter.probe(document)).toMatchObject({ status: "ineligible", reason: "target-invalidated" });
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it.each(["left", "right"] as const)("stacks non-video sections below an AI Overview on the %s, keeps videos with results and related searches in their dropdown", (side) => {
    adapter.configure({ ...SIDE, googleSearchAiOverviewSide: side });
    document.body.innerHTML = page(result("r1") + section("related", "People also search for", relatedBody) +
      section("videos", "Videos") + section("paa", "People also ask") + result("r2"));
    document.getElementById("center_col")!.insertAdjacentHTML("afterbegin", overview);
    const markup = document.body.innerHTML;
    const probe = adapter.probe(document);
    expect(probe.target?.id).toBe("Odp5De");
    expect(adapter.apply(document, probe)).toBe(true);
    const pane = document.getElementById("rhs")!;
    expect(ids(pane)).toEqual(["Odp5De", "paa"]);
    expect(pane.style.gridColumn).toBe(side === "left" ? "2 / span 12" : "14 / -1");
    expect(ids(document.getElementById("rso"))).toEqual(["r1", "videos", "r2"]);
    expect(document.querySelector("#myspace-google-related-panel > #related")).not.toBeNull();
    expect(document.getElementById("myspace-google-videos")).toBeNull();
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup);
  });

  it("keeps everything with the results when configured to", () => {
    adapter.configure({ ...SIDE, googleSearchExtraSections: "results" });
    document.body.innerHTML = page(result("r1") + section("paa", "People also ask") + section("videos", "Videos"));
    const markup = document.body.innerHTML;
    expect(adapter.probe(document).status).toBe("ineligible");
    expect(document.body.innerHTML).toBe(markup);
  });

  it("keeps toolbar tabs stable without replanning when only Related searches and a hidden People also ask exist", () => {
    document.body.innerHTML = '<nav id="top_nav"><a role="tab">All</a><button>Tools</button></nav>' +
      page(
        result("r1") + '<div class="ULSxyf" id="paa"><div class="MjjYud"><div class="A6K0A" style="display:none"><h2>People also ask</h2><button>Why?</button></div></div></div>',
        section("related", "Related searches", relatedBody),
      );
    document.querySelector("#top_nav a")!.getBoundingClientRect = () => new DOMRect(180, 180, 30, 40);
    document.querySelector("#top_nav button")!.getBoundingClientRect = () => new DOMRect(300, 180, 80, 40);

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(adapter.apply(document, probe)).toBe(true);
    expect(document.querySelector("#myspace-google-search-options #myspace-google-related")).not.toBeNull();
    expect(document.querySelector("#myspace-google-search-options #myspace-google-time-filter")).not.toBeNull();

    for (let cycle = 0; cycle < 10; cycle++) {
      expect(adapter.probe(document)).toMatchObject({ status: "eligible", reason: "transformed" });
      adapter.amend(document);
      expect(adapter.probe(document)).toMatchObject({ status: "eligible", reason: "transformed" });
    }

    expect(document.getElementById("myspace-google-paa")).toBeNull();
    expect(document.getElementById("myspace-google-side")).toBeNull();
    expect(adapter.safetyStatus().state).toBe("active");
    expect(document.querySelector("#myspace-google-search-options #myspace-google-related")).not.toBeNull();
    expect(document.querySelector("#myspace-google-search-options #myspace-google-time-filter")).not.toBeNull();
  });

  it("lazily opens the side column when a section arrives late after Related searches alone initialized", () => {
    document.body.innerHTML = '<nav id="top_nav"><a role="tab">All</a><button>Tools</button></nav>' +
      page(result("r1"), section("related", "Related searches", relatedBody), "display:grid");
    document.querySelector("#top_nav a")!.getBoundingClientRect = () => new DOMRect(180, 180, 30, 40);
    document.querySelector("#top_nav button")!.getBoundingClientRect = () => new DOMRect(300, 180, 80, 40);

    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.getElementById("myspace-google-side")).toBeNull();
    expect(document.querySelector("#myspace-google-related-panel > #related")).not.toBeNull();

    document.getElementById("rso")!.insertAdjacentHTML("beforeend", section("videos", "Videos"));
    adapter.amend(document);

    expect(ids(document.getElementById("myspace-google-side"))).toEqual(["videos"]);
    expect(adapter.probe(document)).toMatchObject({ status: "eligible", reason: "transformed" });
    expect(document.querySelector("#myspace-google-related-panel > #related")).not.toBeNull();
    expect(document.getElementById("myspace-google-videos")).toBeNull();
  });

  it("lists rules in priority order after Google's own side panel (priority 1)", () => {
    const priorities = SIDE_SECTION_RULES.map((rule) => rule.priority);
    expect(priorities).toEqual([...priorities].sort((a, b) => a - b));
    expect(Math.min(...priorities)).toBe(2);
  });
});
