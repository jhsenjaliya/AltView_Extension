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
  return Array.from(element?.children ?? [])
    .filter((child) => !child.hasAttribute("data-altview-ai-resize"))
    .map((child) => child.id);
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
    ["Find related products & services", "related"], ["Top stories", "top-stories"], ["News", "top-stories"],
    ["Latest news", "top-stories"], ["In the news", "top-stories"], ["Also in the news", "top-stories"],
    ["People also ask", "questions"],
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

  it("leaves left-side sections in place when Google's own right pane already has content", () => {
    document.body.innerHTML = page(result("r1") + section("videos", "Videos") + section("products", "Popular products")).replace(
      "</div></div></div>",
      '</div></div></div><div id="rhs"><div id="profile">Taylor Swift · Singer</div></div>',
    );
    const markup = document.body.innerHTML;
    expect(adapter.probe(document).status).toBe("ineligible");
    expect(ids(document.getElementById("rhs"))).toEqual(["profile"]);
    expect(ids(document.getElementById("rso"))).toEqual(["r1", "videos", "products"]);
    expect(document.getElementById("myspace-google-side")).toBeNull();
    expect(document.body.innerHTML).toBe(markup);
  });

  it("puts the column into Google's page grid beside the results and aligns both on the same grid row", () => {
    document.body.innerHTML = page(result("r1") + section("paa", "People also ask"), "", "display:grid");
    const center = document.getElementById("center_col")!;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const column = document.getElementById("myspace-google-side")!;
    expect(column.previousElementSibling).toBe(center);
    expect(column.style.gridColumn).toBe("14 / -1");
    expect(column.style.gridRow).toBe("1");
    expect(column.style.position).toBe("");
    expect(column.getAttribute("role")).toBe("complementary");
    expect(center.style.gridColumn).toBe("2 / span 12");
    expect(center.style.gridRow).toBe("1");
    adapter.restore();
    expect(center.hasAttribute("style")).toBe(false);
    expect(document.getElementById("myspace-google-side")).toBeNull();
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

  it.each([
    ["left", "side"], ["right", "side"], ["right", "edge"],
  ] as const)("keeps result sections inline with AI Overview on the %s and extra sections set to %s", async (side, placement) => {
    adapter.configure({ ...SIDE, googleSearchAiOverviewSide: side, googleSearchExtraSections: placement });
    history.replaceState(null, "", "?q=XENNS+Mangird+Top+Pro");
    document.body.innerHTML = page(result("r1") + section("related", "People also search for", relatedBody) +
      section("videos", "Videos") + section("paa", "People also ask") + section("forums", "Discussions and forums") + result("r2"));
    document.getElementById("center_col")!.insertAdjacentHTML("afterbegin", overview);
    const markup = document.body.innerHTML;
    const probe = adapter.probe(document);
    expect(probe.target?.id).toBe("Odp5De");
    expect(adapter.apply(document, probe)).toBe(true);
    const pane = document.getElementById("rhs")!;
    // A slot holds the AI Overview's place; the overview itself never leaves its native parent.
    expect(ids(pane)).toEqual([""]);
    expect(pane.firstElementChild!.classList.contains("myspace-ai-slot")).toBe(true);
    expect(document.getElementById("Odp5De")!.closest("#center_col")).not.toBeNull();
    expect(document.getElementById("Odp5De")!.hasAttribute("data-myspace-ai-pinned")).toBe(true);
    expect(pane.style.gridColumn).toBe(side === "left" ? "2 / span 12" : "14 / -1");
    const rso = document.getElementById("rso")!;
    // Related searches move to the top-right hover menu (default ON); other sections stay inline with AI Overview.
    expect(ids(rso)).toEqual(["r1", "videos", "paa", "forums", "r2"]);
    expect(document.getElementById("myspace-google-related-panel")!.contains(document.getElementById("related")!)).toBe(true);
    expect(document.querySelector("#myspace-google-paa, #myspace-google-videos")).toBeNull();

    const lateSection = section("talk", "What people are saying");
    rso.insertAdjacentHTML("beforeend", lateSection);
    adapter.amend(document);
    await Promise.resolve(); // Let the results watcher process the late section too.
    expect(ids(rso)).toEqual(["r1", "videos", "paa", "forums", "r2", "talk"]);
    expect(ids(pane)).toEqual([""]);
    adapter.restore();
    expect(document.body.innerHTML).toBe(markup.replace(`${result("r2")}</div>`, `${result("r2")}${lateSection}</div>`));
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

  it("opens a grid side column when the grid's right tracks have room", () => {
    document.body.innerHTML = page(result("r1") + section("paa", "People also ask"), "",
      `display:grid;column-gap:20px;grid-template-columns:${"36px ".repeat(13)}${"36px ".repeat(7)}280px`);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(ids(document.getElementById("myspace-google-side"))).toEqual(["paa"]);
  });

  it("keeps the side plan when a section arrives before the column is attached", () => {
    document.body.innerHTML = '<nav id="top_nav"><a role="tab">All</a><button>Tools</button></nav>' +
      page(result("r1"), section("related", "Related searches", relatedBody), "display:grid");
    document.querySelector("#top_nav a")!.getBoundingClientRect = () => new DOMRect(180, 180, 30, 40);
    document.querySelector("#top_nav button")!.getBoundingClientRect = () => new DOMRect(300, 180, 80, 40);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    document.getElementById("rso")!.insertAdjacentHTML("beforeend", section("videos", "Videos"));
    // The monitor may evaluate before the results watcher attaches the column: no restore and re-plan.
    expect(adapter.probe(document)).toMatchObject({ status: "eligible", reason: "transformed" });
    adapter.amend(document);
    expect(ids(document.getElementById("myspace-google-side"))).toEqual(["videos"]);
  });

  it("does not open a grid side column when the grid's right tracks leave too little room", () => {
    // 14 tracks: the column would get the last one, 200px wide.
    document.body.innerHTML = page(result("r1") + section("paa", "People also ask"), "",
      `display:grid;column-gap:0px;grid-template-columns:${"60px ".repeat(13)}200px`);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.getElementById("myspace-google-side")).toBeNull();
    expect(document.getElementById("myspace-google-paa-panel")?.textContent).toContain("People also ask");
  });

  it("does not take an unrecognized module that shares Google's wrapper with a section", () => {
    document.body.innerHTML = page(result("r1") +
      `<div class="MjjYud" id="shared">${section("videos", "Videos")}` +
      '<div id="recipes"><h3>Recipes</h3><a href="https://example.com/bread">Bread</a></div></div>');
    expect(findSideSections(document).map(({ block }) => block.id)).toEqual(["videos"]);
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(ids(document.getElementById("myspace-google-side"))).toEqual(["videos"]);
    expect(document.querySelector("#rso #shared > #recipes")).not.toBeNull();
  });

  it("climbs into Google's wrapper when its other children are only inert chrome", () => {
    document.body.innerHTML = page(result("r1") +
      `<div class="MjjYud" id="wrap">${section("videos", "Videos")}<div class="spacer"></div></div>`);
    expect(findSideSections(document).map(({ block }) => block.id)).toEqual(["wrap"]);
  });

  it("extracts Videos, Short videos, and Images to the right grid column even when #center_col spans the full grid width", () => {
    history.replaceState(null, "", "?q=how+solar+panels+work&tbs=qdr:y");
    document.body.innerHTML = page(
      result("r1") +
        section("vid", "Videos") +
        section("shorts", "Short videos") +
        section("imgs", "Images"),
      "",
      "display:grid",
    );
    const center = document.getElementById("center_col")!;
    Object.defineProperty(center, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(280, 120, 1377, 1200),
    });

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(adapter.apply(document, probe)).toBe(true);

    const side = document.getElementById("myspace-google-side")!;
    expect(ids(side)).toEqual(["vid", "shorts", "imgs"]);
    expect(center.style.gridColumn).toBe("2 / span 12");
    expect(center.style.gridRow).toBe("1");
    expect(side.style.gridColumn).toBe("14 / -1");
    expect(side.style.gridRow).toBe("1");
  });

  it("places the side column on the tracks of Google's five-track grid, not on twenty-column lines", () => {
    // Regression: lines 2 / span 12 and 14 / -1 do not exist here, so the browser made implicit
    // one-pixel tracks, the column became a sliver and the safety check restored Google's layout.
    history.replaceState(null, "", "?q=duckle");
    document.body.innerHTML = page(
      result("r1") + section("vid", "Videos") + section("imgs", "Images"),
      "",
      "display:grid;grid-template-columns:225.5px 708px 76px 428px 225.5px",
    );
    const rcnt = document.getElementById("rcnt")!;
    const center = document.getElementById("center_col")!;
    // Google wraps the results in a display:contents div and puts them on lines 2 / -2.
    const wrapper = document.createElement("div");
    wrapper.style.display = "contents";
    rcnt.insertBefore(wrapper, center);
    wrapper.appendChild(center);
    center.style.gridColumn = "2 / -2";
    Object.defineProperty(center, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(226, 178, 708, 1200),
    });

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(adapter.apply(document, probe)).toBe(true);

    const side = document.getElementById("myspace-google-side")!;
    expect(ids(side)).toEqual(["vid", "imgs"]);
    expect(center.style.gridColumn).toBe("2");
    expect(side.style.gridColumn).toBe("3 / -1");
    adapter.restore();
    expect(center.style.gridColumn).toBe("2 / -2");
  });

  it("keeps the Businesses map and results aligned while maximizing space beside them", () => {
    history.replaceState(null, "", "?q=plumber+near+me");
    const tracks = `260px ${"36px ".repeat(20)}300px`;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1700 });
    document.body.innerHTML =
      `<div id="searchform" class="YNk70c" style="grid-template-columns:${tracks}"><a id="logo">Google</a></div>` +
      `<div id="rcnt" style="display:grid;grid-template-columns:${tracks}">` +
      `  <div class="bzXtMb M8OgIe dRpWwb" id="map-block"><div class="YNk70c" id="map-grid" style="grid-template-columns:${tracks}">` +
      `    <div id="Odp5De"><h2>Businesses</h2><div aria-label="Businesses: Location results"><p>Counsil Plumbing</p></div></div>` +
      `  </div></div>` +
      `  <div id="center_col"><div id="search"><div id="rso">` +
      `    ${result("r1")}` +
      `    ${section("forums", "Discussions and forums")}` +
      `    <div class="MjjYud" id="products-outer"><div><div class="ULSxyf" id="products"><h2><style>.x{}</style>Find related products &amp; services</h2><p>Pipe wrench</p></div></div></div>` +
      `  </div></div></div>` +
      `</div>`;

    const rcnt = document.getElementById("rcnt")!;
    const center = document.getElementById("center_col")!;
    const mapGrid = document.getElementById("map-grid")!;
    Object.defineProperty(rcnt, "clientWidth", { value: 1700 });

    const applyAndCheck = () => {
      const probe = adapter.probe(document);
      expect(probe.target?.id).toBe("forums");
      expect(adapter.apply(document, probe)).toBe(true);
    };
    // jsdom has no layout. Supply the rail width on first attach.
    const origAfter = center.after.bind(center);
    center.after = (...nodes: (Node | string)[]) => {
      origAfter(...nodes);
      for (const n of nodes) {
        if (n instanceof HTMLElement && n.id === "myspace-google-side") {
          Object.defineProperty(n, "clientWidth", { value: 600 });
        }
      }
    };

    // With Maximize content space off (default), side column attaches without shifting the left gutter.
    applyAndCheck();
    expect(rcnt.style.gridTemplateColumns).toBe(tracks);
    expect(document.getElementById("searchform")!.style.gridTemplateColumns).toBe(tracks);
    expect(mapGrid.style.gridTemplateColumns).toBe(tracks);
    adapter.restore();

    adapter.configure({ ...SIDE, googleSearchMaximizeContentSpace: true });
    applyAndCheck();

    const side = document.getElementById("myspace-google-side")!;
    expect(ids(side)).toEqual(["forums"]);
    expect(document.querySelector("#myspace-google-related-panel #products-outer")).not.toBeNull();
    expect(center.style.gridColumn).toBe("2 / span 12");
    expect(center.style.gridRow).toBe("2");
    expect(side.style.gridColumn).toBe("14 / -1");
    expect(side.style.gridRow).toBe("2");
    const shiftedTracks = `169px ${"36px ".repeat(20)}minmax(0px, 1fr)`;
    const narrowedRcntTracks = `169px ${"31px ".repeat(12)}${"36px ".repeat(8)}minmax(0px, 1fr)`;
    expect(side.style.paddingLeft).toBe("207px");
    expect(side.style.paddingRight).toBe("32px");
    expect(rcnt.style.gridTemplateColumns).toBe(narrowedRcntTracks);
    expect(document.getElementById("searchform")!.style.gridTemplateColumns).toBe(shiftedTracks);
    expect(mapGrid.style.gridTemplateColumns).toBe(shiftedTracks);

    adapter.restore();
    expect(rcnt.style.gridTemplateColumns).toBe(tracks);
    expect(mapGrid.style.gridTemplateColumns).toBe(tracks);
    expect(document.getElementById("myspace-google-side")).toBeNull();
  });

  it("leaves News in results when native #rhs already has content, and constrains #myspace-google-side when #rhs is absent", () => {
    history.replaceState(null, "", "?q=broadcom+stock");
    const tracks = `260px ${"36px ".repeat(20)}280px`;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1680 });
    document.body.innerHTML =
      `<div id="rcnt" style="display:grid;grid-template-columns:${tracks}">` +
      `  <div id="center_col"><div id="search"><div id="rso">${section("news", "News")}${result("r1")}</div></div></div>` +
      `  <div id="rhs" style="margin-left:16px"><div id="jOAHU"><h2>Overview</h2><p>Broadcom Inc.</p></div></div>` +
      `</div>`;

    const rhs = document.getElementById("rhs")!;
    expect(adapter.probe(document).status).toBe("ineligible");
    expect(ids(rhs)).toEqual(["jOAHU"]);
    expect(document.querySelector("#rso #news")).not.toBeNull();

    rhs.remove();
    const probe = adapter.probe(document);
    expect(adapter.apply(document, probe)).toBe(true);
    const side = document.getElementById("myspace-google-side")!;
    expect(ids(side)).toEqual(["news"]);
    expect(side.style.minWidth).toBe("0px");
    expect(side.style.width).toBe("100%");
    expect(side.style.maxWidth).toBe("600px");
    expect(side.style.boxSizing).toBe("border-box");
    expect(side.style.marginLeft).toBe("0px");
    expect(side.style.padding).toBe("16px 32px 16px 56px");

    adapter.restore();
    expect(document.getElementById("myspace-google-side")).toBeNull();
    expect(document.querySelector("#rso #news")).not.toBeNull();

    history.replaceState(null, "", "?q=broadcom+stock+news");
    expect(findSideSections(document).some((s) => s.block.id === "news")).toBe(false);
  });

  it("lists rules in priority order after Google's own side panel (priority 1)", () => {
    const priorities = SIDE_SECTION_RULES.map((rule) => rule.priority);
    expect(priorities).toEqual([...priorities].sort((a, b) => a - b));
    expect(Math.min(...priorities)).toBe(2);
  });
});
