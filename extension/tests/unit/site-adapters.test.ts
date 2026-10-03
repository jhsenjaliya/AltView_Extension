import { beforeEach, describe, expect, it } from "vitest";
import { GoogleSearchAdapter } from "../../src/content/adapters/google-search-adapter";
import { SiteAdapterRegistry } from "../../src/content/adapters/registry";
import { TransactionLedger } from "../../src/content/adapters/transaction-ledger";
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

  // jsdom has no layout: model Google's clamp (.h7Tj7e) holding more answer than it shows
  const renderClampedAnswer = (clamp: Element, scrollHeight = 900, clientHeight = 383): void => {
    Object.defineProperty(clamp, "scrollHeight", { configurable: true, value: scrollHeight });
    Object.defineProperty(clamp, "clientHeight", { configurable: true, value: clientHeight });
  };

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

  it("applies restructuring: moves AI Overview to right rail and keeps search results on left", () => {
    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");

    const applied = adapter.apply(document, probe);
    expect(applied).toBe(true);
    expect(adapter.isTransformed()).toBe(true);

    // In canonical layout, AI Overview is relocated to #rhs on the right rail
    const centerCol = document.getElementById("center_col");
    const aiOverview = document.getElementById("ai-overview-block");
    const rhs = document.getElementById("rhs");
    const search = document.getElementById("search");

    expect(rhs?.contains(aiOverview)).toBe(true);
    expect(centerCol?.contains(aiOverview)).toBe(false);
    // Search results remain in #center_col on the left
    expect(centerCol?.contains(search)).toBe(true);
    expect(rhs?.contains(search)).toBe(false);

    // Vertical divider and breathing room
    expect(rhs?.style.backgroundImage).toContain("linear-gradient");
    expect(rhs?.style.backgroundSize).toContain("1px");
    expect(rhs?.style.paddingLeft).toBe("40px");
    expect(centerCol?.style.paddingRight).toBe("40px");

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

    // AI Overview returned to #center_col before #search
    expect(centerCol?.contains(aiOverview)).toBe(true);
    expect(centerCol?.contains(search)).toBe(true);
    expect(rhs?.contains(aiOverview)).toBe(false);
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

    expect(centerCol.style.paddingRight).toBe("40px");
    expect(bz.style.backgroundImage).toContain("linear-gradient");
    expect(bz.style.backgroundSize).toContain("1px");
    expect(bz.style.paddingLeft).toBe("40px");

    adapter.restore();
    expect(centerCol.style.paddingRight).toBe("");
    expect(bz.style.backgroundImage).toBe("");
    expect(bz.style.backgroundSize).toBe("");
    expect(bz.style.paddingLeft).toBe("");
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

    const masterDisabledPrefs = {
      ...DEFAULT_PREFERENCES,
      enabled: false,
    };
    expect(registry.isAdapterEnabled(matching!, masterDisabledPrefs, "www.google.com")).toBe(false);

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

  it("styles #rhs with float: left, margin-left: 36px, expanded width, and right padding when applied", () => {
    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");

    adapter.apply(document, probe);

    const rhs = document.getElementById("rhs")!;
    expect(rhs.style.display).toBe("block");
    expect(rhs.style.visibility).toBe("visible");
    expect(rhs.style.float).toBe("left");
    expect(rhs.style.marginLeft).toBe("36px");
    expect(rhs.style.width).toBe("calc(100% - 688px)");
    expect(rhs.style.minWidth).toBe("360px");
    expect(rhs.style.maxWidth).toBe("none");
    expect(rhs.style.paddingRight).toBe("40px");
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

  it("styles modern layout with search results on the left and SafeSearch + AI Overview on the right rail", () => {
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
    // CenterCol (search results) is styled on the left
    expect(centerCol.style.gridColumn).toBe("2 / span 12");
    expect(centerCol.style.gridRow).toBe("1");
    // Wrap (SafeSearch + AI Overview) is styled on the right rail
    expect(wrap.style.gridColumn).toBe("14 / -1");
    expect(wrap.style.gridRow).toBe("1");
  });

  it("flattens Google's inner page grid inside the relocated overview even without #Odp5De", () => {
    document.getElementById("ai-overview-block")?.remove();
    const rcnt = document.getElementById("rcnt")!;
    rcnt.style.display = "grid";

    // Mirrors live q=how+do+solar+panels+work: no #Odp5De, the answer sits on .YNk70c > .Kevs9
    const wrap = document.createElement("div");
    wrap.className = "bzXtMb M8OgIe dRpWwb";
    wrap.innerHTML = `
      <div><div class="YNk70c EjQTId" id="inner-grid">
        <div class="Kevs9 SLPe5b"><div class="SePcAf" id="eKIzJc"><div class="hdzaWe">
          <p>Solar panels convert sunlight into electricity.</p>
          <div jsname="rPRdsc" role="button" aria-label="Show more AI Overview" aria-expanded="false"><span>Show more</span></div>
        </div></div></div>
      </div></div>
    `;
    rcnt.insertBefore(wrap, rcnt.firstChild);

    adapter.apply(document, adapter.probe(document));

    const innerGrid = document.getElementById("inner-grid")!;
    expect(wrap.style.gridColumn).toBe("14 / -1");
    expect(innerGrid.style.display).toBe("block");
    expect((wrap.querySelector(".Kevs9") as HTMLElement).style.maxWidth).toBe("100%");

    adapter.restore();
    expect(innerGrid.style.display).toBe("");
  });

  it("clicks 'Show more' immediately when button is present at apply time", () => {
    const btn = document.getElementById("show-more-button") as HTMLButtonElement;
    let clickCount = 0;
    btn.addEventListener("click", () => {
      clickCount++;
    });

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    expect(clickCount).toBe(1);
    adapter.restore();
  });

  it("dynamically clicks 'Show more' when button appears within 3-second window and stops further checking", async () => {
    document.getElementById("show-more-button")?.remove();

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    const aiOverview = document.getElementById("ai-overview-block")!;
    const dynamicBtn = document.createElement("button");
    dynamicBtn.id = "dynamic-show-more";
    dynamicBtn.setAttribute("aria-expanded", "false");
    dynamicBtn.textContent = "Show more";
    let dynamicClicks = 0;
    dynamicBtn.addEventListener("click", () => {
      dynamicClicks++;
      dynamicBtn.setAttribute("aria-expanded", "true");
    });

    aiOverview.appendChild(dynamicBtn);

    // Wait for MutationObserver / interval polling to process addition
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(dynamicClicks).toBe(1);

    // Ensure it doesn't click again once expanded
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(dynamicClicks).toBe(1);

    adapter.restore();
  });

  it("does not click button if already expanded (aria-expanded=true)", () => {
    const btn = document.getElementById("show-more-button") as HTMLButtonElement;
    btn.setAttribute("aria-expanded", "true");
    btn.textContent = "Show less";
    let clicks = 0;
    btn.addEventListener("click", () => {
      clicks++;
    });

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    expect(clicks).toBe(0);
    adapter.restore();
  });

  it("stops watching after 3 seconds without errors when no button appears", async () => {
    document.getElementById("show-more-button")?.remove();
    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    await new Promise((resolve) => setTimeout(resolve, 100));
    adapter.restore();
  });

  it("strictly ignores three-dot overflow menu (Export to Docs, Draft in Gmail) and clicks Show more", () => {
    // Setup AI Overview containing three-dot menu, feedback buttons, and Show more button
    const aiOverview = document.getElementById("ai-overview-block")!;
    aiOverview.innerHTML = `
      <h2>AI Overview</h2>
      <p>Summary text</p>
      <div class="ai-footer">
        <button class="feedback-btn" aria-label="Good response">👍</button>
        <button class="feedback-btn" aria-label="Bad response">👎</button>
        <button id="three-dots-menu-btn" aria-label="More options" aria-haspopup="menu" aria-expanded="false">
          <svg></svg>
        </button>
        <div id="export-popup" style="display: none;">
          <div>Export to Docs</div>
          <div>Draft in Gmail</div>
          <div>About this response</div>
        </div>
        <div id="real-show-more" role="button" aria-expanded="false" aria-label="Show more AI Overview">
          <span>Show more</span>
        </div>
      </div>
    `;

    let menuClicked = false;
    let feedbackClicked = false;
    let showMoreClicked = false;

    const menuBtn = document.getElementById("three-dots-menu-btn")!;
    menuBtn.addEventListener("click", () => {
      menuClicked = true;
      document.getElementById("export-popup")!.style.display = "block";
    });

    for (const fb of Array.from(aiOverview.querySelectorAll(".feedback-btn"))) {
      fb.addEventListener("click", () => {
        feedbackClicked = true;
      });
    }

    const showMoreBtn = document.getElementById("real-show-more")!;
    showMoreBtn.addEventListener("click", () => {
      showMoreClicked = true;
    });

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    expect(menuClicked).toBe(false);
    expect(feedbackClicked).toBe(false);
    expect(showMoreClicked).toBe(true);
    expect(document.getElementById("export-popup")!.style.display).toBe("none");

    adapter.restore();
  });

  it("successfully detects and clicks Google's live production .in7vHe / .niO4u 'Show more' button", () => {
    const aiOverview = document.getElementById("ai-overview-block")!;
    aiOverview.innerHTML = `
      <h2>AI Overview</h2>
      <p>Summary text</p>
      <div class="in7vHe oQOpie btku5b NQYJvc FR7ZSc sjVJQd">
        <div class="niO4u VDgVie SlP8xc">
          <span>Show more</span>
          <span class="UaVNfd MY2gn z1asCe" style="height:20px;line-height:20px;width:20px">
            <svg focusable="false" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
              <path d="M5.41 7.59L4 9l8 8 8-8-1.41-1.41L12 14.17"></path>
            </svg>
          </span>
        </div>
      </div>
    `;

    let outerClicked = false;
    let spanClicked = false;

    const outer = aiOverview.querySelector(".in7vHe") as HTMLElement;
    outer.addEventListener("click", () => {
      outerClicked = true;
    });

    const span = aiOverview.querySelector("span") as HTMLElement;
    span.addEventListener("click", () => {
      spanClicked = true;
    });

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    expect(outerClicked).toBe(true);
    expect(spanClicked).toBe(true);

    adapter.restore();
  });

  it("dispatches pointer and mouse events with calculated center coordinates", () => {
    const aiOverview = document.getElementById("ai-overview-block")!;
    aiOverview.innerHTML = `
      <h2>AI Overview</h2>
      <div class="in7vHe">
        <div class="niO4u">
          <span>Show more</span>
        </div>
      </div>
    `;

    const span = aiOverview.querySelector("span") as HTMLElement;
    span.getBoundingClientRect = () => ({
      left: 100,
      top: 200,
      width: 80,
      height: 40,
      right: 180,
      bottom: 240,
      x: 100,
      y: 200,
      toJSON: () => {},
    });

    let receivedClientX = 0;
    let receivedClientY = 0;
    let receivedButtons = -1;

    span.addEventListener("click", (e: MouseEvent) => {
      receivedClientX = e.clientX;
      receivedClientY = e.clientY;
      receivedButtons = e.buttons;
    });

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    // Center of 100 + 80/2 = 140, 200 + 40/2 = 220
    expect(receivedClientX).toBe(140);
    expect(receivedClientY).toBe(220);
    expect(receivedButtons).toBe(0);

    adapter.restore();
  });

  it("verification loop recognizes text change to 'Show less' and confirms expansion", async () => {
    const aiOverview = document.getElementById("ai-overview-block")!;
    aiOverview.innerHTML = `
      <h2>AI Overview</h2>
      <div class="in7vHe">
        <span>Show more</span>
      </div>
    `;

    const span = aiOverview.querySelector("span") as HTMLElement;
    let clicks = 0;
    span.addEventListener("click", () => {
      clicks++;
      // Simulate Google's UI updating the text to "Show less"
      span.textContent = "Show less";
    });

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    expect(clicks).toBe(1);

    // Wait 200ms to ensure watcher stopped and no further clicks occur
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(clicks).toBe(1);

    adapter.restore();
  });

  it("does not stop watcher prematurely during streaming text growth prior to button appearance", async () => {
    const aiOverview = document.getElementById("ai-overview-block")!;
    aiOverview.innerHTML = `
      <h2>AI Overview</h2>
      <div class="h7Tj7e" style="height: 80px; max-height: 383px;">
        <p>Short streaming chunk...</p>
      </div>
    `;

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    // Simulate streaming text growth from 80px past the 383px clamp
    const collapsible = aiOverview.querySelector(".h7Tj7e") as HTMLElement;
    collapsible.style.height = "383px";
    renderClampedAnswer(collapsible);

    // Wait 150ms - watcher should NOT terminate on height growth alone
    await new Promise((resolve) => setTimeout(resolve, 150));

    // Now append Google's live expand button
    const btnContainer = document.createElement("div");
    btnContainer.innerHTML = `
      <div jsname="rPRdsc"
           class="Jzkafd"
           aria-label="Show more AI Overview"
           role="button"
           aria-expanded="false">
        <div class="in7vHe">
          <div class="niO4u">
            <span>Show more</span>
          </div>
        </div>
      </div>
    `;
    let btnClicks = 0;
    const btn = btnContainer.querySelector(".Jzkafd") as HTMLElement;
    btn.addEventListener("click", () => {
      btnClicks++;
      btn.setAttribute("aria-expanded", "true");
    });
    aiOverview.appendChild(btnContainer);

    // Wait for watcher to detect and click the button
    await new Promise((resolve) => setTimeout(resolve, 250));

    expect(btnClicks).toBeGreaterThanOrEqual(1);

    adapter.restore();
  });

  it("leaves Google's native 'Show more' control and follow-up mount point untouched when Google ignores the click", async () => {
    const aiOverview = document.getElementById("ai-overview-block")!;
    aiOverview.innerHTML = `
      <h2>AI Overview</h2>
      <div class="h7Tj7e" style="height: 383px; max-height: 383px;">
        <p>Overview text content</p>
        <div class="placeholder"></div>
      </div>
      <div class="lACQkd">
        <div class="zNsLfb">
          <div jsname="rPRdsc" class="Jzkafd" role="button" aria-label="Show more AI Overview">
            <div class="in7vHe">
              <div class="niO4u">
                <span>Show more</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const btn = aiOverview.querySelector(".Jzkafd") as HTMLElement;
    let clicks = 0;
    btn.addEventListener("click", () => {
      clicks++;
    });
    renderClampedAnswer(aiOverview.querySelector(".h7Tj7e")!);

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    // Several watcher ticks pass while the click is unanswered
    await new Promise((resolve) => setTimeout(resolve, 400));

    // 1. The toggle is clicked once and never again
    expect(clicks).toBe(1);

    // 2. Nothing Google owns is force-unclamped or hidden, so a real user click still works
    const collapsible = aiOverview.querySelector(".h7Tj7e") as HTMLElement;
    expect(collapsible.style.maxHeight).toBe("383px");
    expect(collapsible.classList.contains("is-open")).toBe(false);
    for (const selector of [".Jzkafd", ".lACQkd", ".zNsLfb", ".placeholder"]) {
      expect((aiOverview.querySelector(selector) as HTMLElement).style.display).toBe("");
    }

    // 3. No synthetic follow-up bar was mounted (Decision 2 per spec non-goals)
    expect(aiOverview.querySelector(".myspace-ai-followup-bar")).toBeNull();
    expect(aiOverview.querySelector(".myspace-ai-followup-divider")).toBeNull();

    adapter.restore();
  });

  it("sends exactly one click to Google's jsaction host and keeps the async 'Ask anything' mount visible", async () => {
    const aiOverview = document.getElementById("ai-overview-block")!;
    aiOverview.innerHTML = `
      <h2>AI Overview</h2>
      <div class="h7Tj7e" style="height: 383px; max-height: 383px;">
        <p>Overview text content</p>
        <div class="placeholder"></div>
      </div>
      <div class="lACQkd">
        <div class="zNsLfb">
          <div jsname="rPRdsc" class="Jzkafd" role="button" jsaction="trigger.OiPALb"
               aria-label="Show more AI Overview" aria-expanded="false">
            <div class="in7vHe">
              <div class="niO4u">
                <span>Show more</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    // Emulate jsaction: one delegated listener resolving the nearest [jsaction] ancestor.
    // Google responds asynchronously (lazy Wiz controller) and the control is a toggle.
    const host = aiOverview.querySelector<HTMLElement>("[jsaction]")!;
    let hostClicks = 0;
    const onClick = (event: Event) => {
      if ((event.target as HTMLElement).closest("[jsaction]") !== host) {
        return;
      }
      hostClicks++;
      setTimeout(() => {
        const open = host.getAttribute("aria-expanded") !== "true";
        host.setAttribute("aria-expanded", String(open));
        if (open) {
          aiOverview
            .querySelector(".lACQkd")!
            .insertAdjacentHTML("beforeend", `<div class="follow-up"><input placeholder="Ask anything"></div>`);
        }
      }, 30);
    };
    document.addEventListener("click", onClick);
    renderClampedAnswer(aiOverview.querySelector(".h7Tj7e")!);

    try {
      // Same order as ContentRuntime.runCycle(): ensure the watcher, then probe and apply
      adapter.ensureShowMoreWatcher(document);
      const probe = adapter.probe(document);
      adapter.apply(document, probe);

      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(hostClicks).toBe(1);
      expect(host.getAttribute("aria-expanded")).toBe("true");

      const input = aiOverview.querySelector<HTMLElement>('input[placeholder="Ask anything"]');
      expect(input).not.toBeNull();
      for (let el: HTMLElement | null = input; el && el !== aiOverview; el = el.parentElement) {
        expect(el.style.display).not.toBe("none");
        expect(el.style.visibility).not.toBe("hidden");
      }
      expect((aiOverview.querySelector(".placeholder") as HTMLElement).style.display).toBe("");
    } finally {
      document.removeEventListener("click", onClick);
      adapter.restore();
    }
  });

  it("does not mistake overview prose mentioning 'fewer' or 'show less' for an expanded overview", () => {
    const aiOverview = document.getElementById("ai-overview-block")!;
    aiOverview.innerHTML = `
      <h2>AI Overview</h2>
      <p>Eat fewer processed foods and show less tolerance for added sugar.</p>
      <div role="button" aria-label="Show more AI Overview" aria-expanded="false">
        <span>Show more</span>
      </div>
    `;

    const btn = aiOverview.querySelector<HTMLElement>('[role="button"]')!;
    let clicks = 0;
    btn.addEventListener("click", () => {
      clicks++;
    });

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    expect(clicks).toBe(1);
    adapter.restore();
  });

  // Mirrors live Google for knowledge-card queries (q=jirachi+pokemon): the AI answer has no visible
  // "AI Overview" title and is embedded in a "Featured results" card inside #rso.
  const untitledAiAnswerHtml = `
    <div id="rcnt">
      <div id="center_col">
        <div id="search">
          <div id="rso">
            <div class="ULSxyf" id="knowledge-card"><div class="e8Ck0d" aria-label="Featured results">
              <div id="entity-header"><h2>Jirachi</h2></div>
              <div class="DyLH2">
                <div class="SePcAf" id="eKIzJc">
                  <div class="AQisZb">
                    <div class="hdzaWe">
                      <div jscontroller="AkrxPe">
                        <div class="h7Tj7e" style="height: 144px; max-height: 144px;">
                          <div id="m-x-content">
                            <p>Jirachi is a dual-type Steel/Psychic Mythical Pokemon.</p>
                            <div class="OS7YA" style="display: none;">
                              <textarea placeholder="Ask anything" aria-label="Ask anything"></textarea>
                            </div>
                          </div>
                          <div class="lACQkd"><div class="zNsLfb">
                            <div jsname="rPRdsc" class="Jzkafd" role="button" jsaction="trigger.OiPALb"
                                 aria-label="Show more AI Overview" aria-expanded="false">
                              <div class="in7vHe"><div class="niO4u"><span>Show more</span></div></div>
                            </div>
                          </div></div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div></div>
            <div class="MjjYud"><div class="tF2Cxc"><a href="#"><h3>Bulbapedia</h3></a><cite>bulbapedia</cite></div></div>
          </div>
        </div>
      </div>
      <div id="rhs"><div id="knowledge-panel">Type: Psychic, Steel</div></div>
    </div>
  `;

  it("moves the whole knowledge card (pictures + untitled AI answer) out of #rso into the right rail", () => {
    document.body.innerHTML = untitledAiAnswerHtml;
    const card = document.getElementById("knowledge-card")!;
    const originalParent = card.parentElement!;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.target).toBe(card);

    adapter.apply(document, probe);

    // Card relocated with its entity header; the conflicting knowledge panel is hidden, web results stay left
    const rhs = document.getElementById("rhs")!;
    expect(rhs.contains(card)).toBe(true);
    expect(rhs.contains(document.getElementById("entity-header"))).toBe(true);
    expect(rhs.contains(document.getElementById("eKIzJc"))).toBe(true);
    expect(document.getElementById("knowledge-panel")!.style.display).toBe("none");
    expect(document.querySelector("#center_col #rso .tF2Cxc")).not.toBeNull();

    adapter.restore();
    expect(card.parentElement).toBe(originalParent);
    expect(originalParent.firstElementChild).toBe(card);
    expect(document.getElementById("knowledge-panel")!.style.display).toBe("");
  });

  it("clicks 'Show more' once even though Google pre-renders a hidden 'Ask anything' input", () => {
    document.body.innerHTML = untitledAiAnswerHtml;
    const expander = document.querySelector<HTMLElement>(".Jzkafd")!;
    let clicks = 0;
    expander.addEventListener("click", () => {
      clicks++;
      expander.setAttribute("aria-expanded", "true");
      (document.querySelector(".OS7YA") as HTMLElement).style.display = "block";
    });
    renderClampedAnswer(document.getElementById("jirachi-clamp") ?? document.querySelector(".h7Tj7e")!);

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    expect(clicks).toBe(1);
    expect(document.documentElement.dataset.myspaceAiOverviewExpanded).toBe("true");
    adapter.restore();
  });

  // Live Google (q=flutter+vs+tauri): the expander is rendered before the answer streams in. A
  // click then is swallowed and the control stays dead, even for the user's own clicks.
  it("waits for the answer to render into its clamp before clicking 'Show more'", async () => {
    document.body.innerHTML = untitledAiAnswerHtml;
    const expander = document.querySelector<HTMLElement>(".Jzkafd")!;
    let clicks = 0;
    expander.addEventListener("click", () => {
      clicks++;
      expander.setAttribute("aria-expanded", "true");
    });

    adapter.ensureShowMoreWatcher(document);
    adapter.apply(document, adapter.probe(document));

    // Clamp not laid out yet (0px): nothing to reveal, so leave the toggle alone
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(clicks).toBe(0);

    // The answer streams in and overflows the clamp
    renderClampedAnswer(document.querySelector(".h7Tj7e")!);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(clicks).toBe(1);
    expect(document.documentElement.dataset.myspaceAiOverviewExpanded).toBe("true");

    adapter.restore();
  });

  it("does not mistake the sources panel's 'Show less related results' for an expanded overview", () => {
    document.body.innerHTML = untitledAiAnswerHtml;
    document
      .querySelector("#m-x-content")!
      .insertAdjacentHTML(
        "beforeend",
        `<div role="button" class="mWokkb" aria-label="Show less related results"><span>Show less</span></div>`,
      );
    const expander = document.querySelector<HTMLElement>(".Jzkafd")!;
    let clicks = 0;
    expander.addEventListener("click", () => clicks++);
    renderClampedAnswer(document.querySelector(".h7Tj7e")!);

    adapter.apply(document, adapter.probe(document));

    expect(clicks).toBe(1);
    adapter.restore();
  });

  it("does not count an 'Ask anything' box clipped below the clamp as revealed", () => {
    document.body.innerHTML = untitledAiAnswerHtml;
    const clamp = document.querySelector<HTMLElement>(".h7Tj7e")!;
    const followUp = document.querySelector<HTMLElement>(".OS7YA")!;
    // Google renders the composer at the end of the answer, past the collapsed clamp's bottom edge
    followUp.style.display = "block";
    const rect = (top: number, height: number) =>
      ({ top, bottom: top + height, height, left: 0, right: 600, width: 600, x: 0, y: top, toJSON: () => {} }) as DOMRect;
    clamp.getBoundingClientRect = () => rect(100, 383);
    followUp.querySelector<HTMLElement>("textarea")!.getBoundingClientRect = () => rect(2600, 24);
    renderClampedAnswer(clamp);
    const expander = document.querySelector<HTMLElement>(".Jzkafd")!;
    let clicks = 0;
    expander.addEventListener("click", () => clicks++);

    adapter.apply(document, adapter.probe(document));

    expect(clicks).toBe(1);
    adapter.restore();
  });

  it("treats a .hdzaWe block without an AI answer expander as a custom answer, not an AI Overview", () => {
    document.body.innerHTML = untitledAiAnswerHtml;
    document.querySelector(".lACQkd")!.remove();

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.targets).toEqual([document.getElementById("knowledge-card")]);
  });

  // Mirrors live Google for q=weather+tokyo / q=usd+to+inr: no AI Overview, custom answers are
  // .ULSxyf blocks (sometimes nested in a wrapper next to web results), web results are .MjjYud > .tF2Cxc.
  const customAnswersHtml = `
    <div id="rcnt">
      <div id="center_col">
        <div id="search">
          <div id="rso">
            <div class="ULSxyf" id="weather"><h2>Weather Result</h2><div>82°F Sunny</div></div>
            <div class="MjjYud" id="web-1"><div class="tF2Cxc"><a href="#"><h3>Weather.com</h3></a><cite>weather.com</cite></div></div>
            <div id="mixed-wrapper">
              <div class="ULSxyf" id="paa"><h2>People also ask</h2><div class="ULSxyf">Is it rainy season?</div></div>
              <div class="MjjYud" id="web-2"><div class="tF2Cxc"><a href="#"><h3>BBC Weather</h3></a><cite>bbc.com</cite></div></div>
            </div>
            <div class="ULSxyf" id="hidden-block" style="display: none;">Hidden module</div>
            <div class="ULSxyf" id="block-with-web-result"><div class="tF2Cxc"><a href="#"><h3>Odd</h3></a><cite>x</cite></div></div>
          </div>
        </div>
      </div>
    </div>
  `;

  it("moves custom answers to the right rail in page order when there is no AI Overview", () => {
    document.body.innerHTML = customAnswersHtml;
    const weather = document.getElementById("weather")!;
    const paa = document.getElementById("paa")!;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.targets).toEqual([weather, paa]);

    expect(adapter.apply(document, probe)).toBe(true);

    // No #rhs on the page, so the adapter creates the rail; nested and hidden blocks are not separate targets
    const rail = document.getElementById("rhs")!;
    expect(rail.classList.contains("myspace-ai-rail")).toBe(true);
    expect(Array.from(rail.children)).toEqual([weather, paa]);

    // Standard web results, and anything holding one, stay in the left column
    expect(document.querySelector("#rso #web-1")).not.toBeNull();
    expect(document.querySelector("#rso #mixed-wrapper #web-2")).not.toBeNull();
    expect(document.querySelector("#rso #block-with-web-result")).not.toBeNull();
    expect(document.querySelector("#rso #hidden-block")).not.toBeNull();

    adapter.restore();
    expect(document.getElementById("rhs")).toBeNull();
    expect(document.getElementById("rso")!.firstElementChild).toBe(weather);
    expect(document.getElementById("mixed-wrapper")!.firstElementChild).toBe(paa);
  });

  it("keeps existing right-rail content (e.g. a knowledge panel) when placing custom answers", () => {
    document.body.innerHTML = customAnswersHtml;
    document
      .getElementById("rcnt")!
      .insertAdjacentHTML("beforeend", `<div id="rhs"><div id="knowledge-panel">Tokyo</div></div>`);

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    const rail = document.getElementById("rhs")!;
    const panel = document.getElementById("knowledge-panel")!;
    expect(panel.style.display).toBe("");
    expect(Array.from(rail.children).map((el) => el.id)).toEqual(["weather", "paa", "knowledge-panel"]);

    adapter.restore();
    expect(Array.from(rail.children)).toEqual([panel]);
  });

  it("hands the rail to an AI Overview that appears after custom answers were placed", () => {
    document.body.innerHTML = customAnswersHtml;
    const weather = document.getElementById("weather")!;
    adapter.apply(document, adapter.probe(document));
    expect(document.getElementById("rhs")!.contains(weather)).toBe(true);

    // AI Overview streams in above the results
    document.getElementById("rso")!.insertAdjacentHTML(
      "afterbegin",
      `<div class="ULSxyf" id="ai-card"><div class="hdzaWe"><p>Tokyo is sunny today.</p>
        <div jsname="rPRdsc" role="button" aria-label="Show more AI Overview" aria-expanded="false"><span>Show more</span></div>
      </div></div>`,
    );

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.target?.id).toBe("ai-card");
    expect(probe.targets).toBeUndefined();

    // Custom answers went back to the left column before the AI Overview takes the rail
    expect(document.querySelector("#rso #weather")).not.toBeNull();
    adapter.apply(document, probe);
    expect(document.querySelector("#rhs #ai-card")).not.toBeNull();
    expect(document.querySelector("#rso #weather")).not.toBeNull();

    adapter.restore();
  });

  it("does not auto-click generic 'Show more' pills on pages without an AI Overview", () => {
    document.body.innerHTML = customAnswersHtml;
    document.getElementById("paa")!.insertAdjacentHTML(
      "beforeend",
      `<div class="niO4u" id="paa-show-more" role="button"><span>Show more</span></div>`,
    );
    let clicks = 0;
    document.getElementById("paa-show-more")!.addEventListener("click", () => clicks++);

    adapter.ensureShowMoreWatcher(document);
    adapter.apply(document, adapter.probe(document));

    expect(clicks).toBe(0);
    adapter.restore();
  });

  it("preserves conversational 'Ask anything' follow-up input box and containers inside AI Overview without hiding them", () => {
    const aiOverview = document.getElementById("ai-overview-block")!;
    aiOverview.innerHTML = `
      <h2>AI Overview</h2>
      <div class="h7Tj7e" style="height: 383px; max-height: 383px;">
        <p>Overview summary text</p>
      </div>
      <div class="lACQkd">
        <div class="zNsLfb">
          <div jsname="follow" class="follow-up-bar" data-component="follow-up">
            <button aria-label="Add image">+</button>
            <input type="text" placeholder="Ask anything" aria-label="Ask anything" />
            <button aria-label="Microphone">mic</button>
          </div>
        </div>
      </div>
    `;

    const probe = adapter.probe(document);
    adapter.apply(document, probe);

    const input = aiOverview.querySelector('input[placeholder="Ask anything"]') as HTMLInputElement;
    const followUpBar = aiOverview.querySelector(".follow-up-bar") as HTMLElement;
    const wrapper = aiOverview.querySelector(".lACQkd") as HTMLElement;

    expect(input).not.toBeNull();
    expect(wrapper.style.display).not.toBe("none");
    expect(followUpBar.style.display).not.toBe("none");

    adapter.restore();
  });

  it("matches() returns false for AI Mode (udm=50) and Web Mode (udm=14)", () => {
    expect(adapter.matches(new URL("https://www.google.com/search?q=test&udm=50"))).toBe(false);
    expect(adapter.matches(new URL("https://www.google.com/search?q=test&udm=14"))).toBe(false);
    expect(adapter.matches(new URL("https://www.google.com/search?q=test"))).toBe(true);
  });

  it("probe() returns ineligible (route-mismatch) when page active tab indicates AI Mode", () => {
    const activeTab = document.createElement("div");
    activeTab.setAttribute("role", "tab");
    activeTab.setAttribute("aria-selected", "true");
    activeTab.textContent = "AI Mode";
    document.body.appendChild(activeTab);

    const probe = adapter.probe(document);
    expect(probe.status).toBe("ineligible");
    expect(probe.reason).toBe("route-mismatch");

    activeTab.remove();
  });

  it("does not move 'These are results for' or 'Search instead for' to right rail in modern grid layout (Case A)", () => {
    document.body.innerHTML = `
      <div id="rcnt" style="display: grid;">
        <div class="bzXtMb M8OgIe dRpWwb">
          <div id="taw">
            <div id="topstuff">
              <div class="card-section">
                <span>These are results for <b>react</b></span>
                <div>Search instead for <a href="/search?q=reacct">reacct</a></div>
              </div>
            </div>
          </div>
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
    const taw = document.getElementById("taw") as HTMLElement;
    const topstuff = document.getElementById("topstuff") as HTMLElement;
    const odp = document.getElementById("Odp5De") as HTMLElement;

    // Search suggestions are kept on the left in #center_col
    expect(centerCol.contains(taw)).toBe(true);
    expect(centerCol.contains(topstuff)).toBe(true);
    expect(bz.contains(taw)).toBe(false);
    expect(bz.contains(topstuff)).toBe(false);

    // AI Overview remains on the right rail inside .bzXtMb
    expect(bz.contains(odp)).toBe(true);
    expect(centerCol.contains(odp)).toBe(false);

    // Whitespace padding is 40px on both sides of divider line
    expect(centerCol.style.paddingRight).toBe("40px");
    expect(bz.style.paddingLeft).toBe("40px");

    // Restore puts suggestions back into .bzXtMb before Odp5De
    adapter.restore();
    expect(bz.contains(taw)).toBe(true);
    expect(bz.contains(topstuff)).toBe(true);
    expect(centerCol.contains(taw)).toBe(false);
    expect(centerCol.style.paddingRight).toBe("");
    expect(bz.style.paddingLeft).toBe("");
  });

  it("excludes 'These are results for' and 'Search instead for' from custom answers and leaves them on left", () => {
    document.body.innerHTML = `
      <div id="rcnt">
        <div id="center_col">
          <div id="search">
            <div id="rso">
              <div class="ULSxyf" id="spell-block">
                <div id="topstuff">
                  <span>These are results for <b>react</b></span>
                  <div>Search instead for <a href="/search?q=reacct">reacct</a></div>
                </div>
              </div>
              <div class="ULSxyf" id="weather-block">
                <h2>Weather Result</h2>
                <div>82&deg;F Sunny</div>
              </div>
              <div class="MjjYud">
                <div class="tF2Cxc" data-snc="1">
                  <h3>React Documentation</h3>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(probe.targets?.map((t) => t.id)).toEqual(["weather-block"]);

    const applied = adapter.apply(document, probe);
    expect(applied).toBe(true);

    const rhs = document.getElementById("rhs") as HTMLElement;
    const centerCol = document.getElementById("center_col") as HTMLElement;
    const spellBlock = document.getElementById("spell-block") as HTMLElement;
    const weatherBlock = document.getElementById("weather-block") as HTMLElement;

    // Weather is relocated to right rail
    expect(rhs.contains(weatherBlock)).toBe(true);

    // Spell suggestions strictly remain on the left in #center_col / #rso
    expect(centerCol.contains(spellBlock)).toBe(true);
    expect(rhs.contains(spellBlock)).toBe(false);

    // Whitespace padding between panes
    expect(centerCol.style.paddingRight).toBe("40px");
    expect(rhs.style.paddingLeft).toBe("40px");

    adapter.restore();
    expect(document.getElementById("rso")?.contains(weatherBlock)).toBe(true);
  });

  it("does not treat a lone search suggestion block as a custom answer (avoids unwanted two-column split)", () => {
    document.body.innerHTML = `
      <div id="rcnt">
        <div id="center_col">
          <div id="search">
            <div id="rso">
              <div class="ULSxyf" id="spell-block">
                <div class="card-section">
                  <span>These are results for <b>react</b></span>
                  <div>Search instead for <a href="/search?q=reacct">reacct</a></div>
                </div>
              </div>
              <div class="MjjYud">
                <div class="tF2Cxc" data-snc="1">
                  <h3>React Documentation</h3>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const probe = adapter.probe(document);
    // Since the only non-web block is a search suggestion, no custom answers exist
    expect(probe.status).toBe("ineligible");
    expect(probe.reason).toBe("target-missing");
    expect(document.getElementById("rhs")).toBeNull();
  });

  it("relocates direct #rcnt search suggestion children to #center_col", () => {
    document.body.innerHTML = `
      <div id="rcnt" style="display: grid;">
        <div id="topstuff">
          <span>These are results for <b>react</b></span>
          <div>Search instead for <a href="/search?q=reacct">reacct</a></div>
        </div>
        <div class="bzXtMb M8OgIe dRpWwb">
          <div id="Odp5De">AI Overview Content</div>
        </div>
        <div id="center_col">
          <div id="search">Organic Results</div>
        </div>
      </div>
    `;

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    const applied = adapter.apply(document, probe);
    expect(applied).toBe(true);

    const centerCol = document.getElementById("center_col") as HTMLElement;
    const topstuff = document.getElementById("topstuff") as HTMLElement;
    const rcnt = document.getElementById("rcnt") as HTMLElement;

    expect(centerCol.contains(topstuff)).toBe(true);
    expect(Array.from(rcnt.children).includes(topstuff)).toBe(false);

    adapter.restore();
    expect(Array.from(rcnt.children).includes(topstuff)).toBe(true);
  });
});

describe("TransactionLedger LIFO and deduplication guarantees", () => {
  it("restores nested node relocations in LIFO order without losing detached nodes", () => {
    const ledger = new TransactionLedger();
    const container = document.createElement("div");
    const child1 = document.createElement("div");
    child1.id = "child1";
    const child2 = document.createElement("div");
    child2.id = "child2";
    container.appendChild(child1);
    container.appendChild(child2);
    document.body.appendChild(container);

    const tempHost = document.createElement("div");
    document.body.appendChild(tempHost);

    // 1. Move child1 to tempHost
    ledger.recordNodeRelocation(child1);
    tempHost.appendChild(child1);

    // 2. Move child2 inside child1 in tempHost
    ledger.recordNodeRelocation(child2);
    child1.appendChild(child2);

    expect(tempHost.contains(child1)).toBe(true);
    expect(child1.contains(child2)).toBe(true);
    expect(container.children.length).toBe(0);

    // 3. Restore via ledger: must unwind in LIFO order
    ledger.restore();

    expect(container.children.length).toBe(2);
    expect(container.children[0]).toBe(child1);
    expect(container.children[1]).toBe(child2);
    expect(tempHost.children.length).toBe(0);
  });

  it("deduplicates recorded element styles and hidden elements to preserve original state", () => {
    const ledger = new TransactionLedger();
    const el = document.createElement("div");
    el.style.color = "rgb(255, 0, 0)";
    document.body.appendChild(el);

    // First record: captures initial red color
    ledger.recordStyle(el);
    el.style.color = "rgb(0, 0, 255)";

    // Second record on same element: should NOT overwrite initial red snapshot
    ledger.recordStyle(el);
    el.style.color = "rgb(0, 255, 0)";

    // Duplicate record hidden element
    ledger.recordHiddenElement(el);
    ledger.recordHiddenElement(el);

    ledger.restore();

    expect(el.style.color).toBe("rgb(255, 0, 0)");
  });
});
