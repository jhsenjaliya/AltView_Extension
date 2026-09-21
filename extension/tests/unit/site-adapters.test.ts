import { beforeEach, describe, expect, it } from "vitest";
import {
  GoogleSearchAdapter,
  getCachedSearchState,
  setCachedSearchState,
} from "../../src/content/adapters/google-search-adapter";
import { SiteAdapterRegistry } from "../../src/content/adapters/registry";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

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
    document.body.innerHTML = fixtureHtml;
    adapter = new GoogleSearchAdapter();
  });

  it("matches supported Google Search URLs", () => {
    expect(adapter.matches(new URL("https://www.google.com/search?q=photosynthesis"))).toBe(true);
    expect(adapter.matches(new URL("https://google.com/search"))).toBe(true);
    expect(adapter.matches(new URL("http://127.0.0.1:4173/tests/fixtures/google-search.html"))).toBe(true);

    expect(adapter.matches(new URL("https://www.google.com/maps"))).toBe(false);
    expect(adapter.matches(new URL("https://www.bing.com/search"))).toBe(false);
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

  it("applies restructuring: keeps AI Overview on left and relocates search results to right rail", () => {
    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");

    const applied = adapter.apply(document, probe);
    expect(applied).toBe(true);
    expect(adapter.isTransformed()).toBe(true);

    // In fixture layout, AI Overview remains in #center_col on the left
    const centerCol = document.getElementById("center_col");
    const aiOverview = document.getElementById("ai-overview-block");
    const rhs = document.getElementById("rhs");
    const search = document.getElementById("search");

    expect(centerCol?.contains(aiOverview)).toBe(true);
    // Search results are relocated to #rhs on the right
    expect(rhs?.contains(search)).toBe(true);
    expect(centerCol?.contains(search)).toBe(false);

    // Vertical divider and breathing room
    expect(rhs?.style.backgroundImage).toContain("linear-gradient");
    expect(rhs?.style.backgroundSize).toContain("1px");
    expect(rhs?.style.paddingLeft).toBe("24px");
    expect(centerCol?.style.paddingRight).toBe("24px");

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

    // Search returned to #center_col after #ai-overview-block
    expect(centerCol?.contains(aiOverview)).toBe(true);
    expect(centerCol?.contains(search)).toBe(true);
    expect(rhs?.contains(search)).toBe(false);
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

    expect(bz.style.paddingRight).toBe("24px");
    expect(centerCol.style.backgroundImage).toContain("linear-gradient");
    expect(centerCol.style.backgroundSize).toContain("1px");
    expect(centerCol.style.paddingLeft).toBe("24px");

    adapter.restore();
    expect(bz.style.paddingRight).toBe("");
    expect(centerCol.style.backgroundImage).toBe("");
    expect(centerCol.style.backgroundSize).toBe("");
    expect(centerCol.style.paddingLeft).toBe("");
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

  it("detects #Odp5De even with short streaming text", () => {
    document.getElementById("ai-overview-block")?.remove();

    const centerCol = document.getElementById("center_col")!;
    const odp5de = document.createElement("div");
    odp5de.id = "Odp5De";
    odp5de.innerHTML = `<span class="sparkle">✨</span><span>AI Overview</span>`;
    centerCol.insertBefore(odp5de, centerCol.firstChild);

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.target?.id).toBe("Odp5De");
  });

  it("styles #rhs with float: left, margin-left: 36px, and width: 360px when applied", () => {
    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");

    adapter.apply(document, probe);

    const rhs = document.getElementById("rhs")!;
    expect(rhs.style.display).toBe("block");
    expect(rhs.style.visibility).toBe("visible");
    expect(rhs.style.float).toBe("left");
    expect(rhs.style.marginLeft).toBe("36px");
    expect(rhs.style.width).toBe("360px");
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

  it("styles modern layout with SafeSearch + AI Overview on the left and #center_col on the right", () => {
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
    // Wrap (SafeSearch + AI Overview) is styled on the left
    expect(wrap.style.gridColumn).toBe("2 / span 12");
    expect(wrap.style.gridRow).toBe("1");
    // CenterCol (search results) is styled on the right
    expect(centerCol.style.gridColumn).toBe("14 / -1");
    expect(centerCol.style.gridRow).toBe("1");
  });

  it("matches AI Mode Google URLs with udm=50", () => {
    expect(
      adapter.matches(
        new URL("https://www.google.com/search?q=what+about+cellular+respiration&udm=50"),
      ),
    ).toBe(true);
    expect(
      adapter.matches(
        new URL("http://127.0.0.1:4173/tests/fixtures/google-search-ai-mode.html"),
      ),
    ).toBe(true);
  });

  it("identifies AI Mode via URL and DOM markers", () => {
    document.body.innerHTML = `
      <div id="rcnt">
        <div id="center_col">
          <div id="ai-chat-root" class="ai-chat-feed" data-mode="ai">
            <div class="chat-bubble ai">AI Mode response</div>
          </div>
        </div>
      </div>
    `;
    expect(adapter.isAiMode(document)).toBe(true);
  });

  it("caches search results in sessionStorage when standard search is transformed", () => {
    sessionStorage.clear();
    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");

    const input = document.createElement("input");
    input.name = "q";
    input.value = "photosynthesis";
    document.body.appendChild(input);

    adapter.apply(document, probe);

    const cached = getCachedSearchState();
    expect(cached).not.toBeNull();
    expect(cached?.query).toBe("photosynthesis");
    expect(cached?.resultsHtml).toContain("Result 1");
  });

  it("probes eligible on AI Mode page and targets conversational root", () => {
    document.body.innerHTML = `
      <div id="rcnt">
        <div id="center_col">
          <div id="ai-chat-root" class="ai-chat-feed" data-mode="ai">
            <div class="chat-bubble ai">AI Mode response</div>
          </div>
        </div>
      </div>
    `;
    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.reason).toBe("transformed");
    expect(probe.target?.id).toBe("ai-chat-root");
  });

  it("applies 2-column restructuring in AI Mode using cached search results in right rail", () => {
    setCachedSearchState({
      query: "how does photosynthesis work",
      resultsHtml: '<div class="g"><h3>Photosynthesis Overview</h3><p>Solar energy to chemical energy</p></div>',
      timestamp: Date.now(),
    });

    document.body.innerHTML = `
      <header>
        <input type="text" name="q" value="what about cellular respiration" class="search-input">
      </header>
      <div id="rcnt">
        <div id="center_col">
          <div id="ai-chat-root" class="ai-chat-feed" data-mode="ai">
            <div class="chat-bubble user">what about cellular respiration</div>
            <div class="chat-bubble ai">Cellular respiration breaks down glucose to produce ATP.</div>
          </div>
        </div>
      </div>
    `;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");

    const applied = adapter.apply(document, probe);
    expect(applied).toBe(true);
    expect(adapter.isTransformed()).toBe(true);

    const centerCol = document.getElementById("center_col")!;
    const rhs = document.getElementById("rhs")!;
    const cachedContainer = document.getElementById("myspace-cached-search")!;

    // Chat container stays on left
    expect(centerCol.style.gridColumn).toBe("2 / span 12");
    expect(centerCol.style.maxWidth).toBe("652px");

    // Right rail created and contains cached search results
    expect(rhs).not.toBeNull();
    expect(rhs.style.gridColumn).toBe("14 / -1");
    expect(rhs.contains(cachedContainer)).toBe(true);
    expect(cachedContainer.innerHTML).toContain("Web Search Results");
    expect(cachedContainer.innerHTML).toContain("how does photosynthesis work");
    expect(cachedContainer.innerHTML).toContain("Photosynthesis Overview");

    // Web search follow-up link present
    expect(cachedContainer.innerHTML).toContain('Search web for "what about cellular respiration"');

    // Clean restoration
    adapter.restore();
    expect(adapter.isTransformed()).toBe(false);
    expect(document.getElementById("myspace-cached-search")).toBeNull();
  });
});
