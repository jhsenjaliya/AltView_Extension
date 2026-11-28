import path from "node:path";
import { chromium } from "@playwright/test";
import { expect, test } from "./extension-fixture";

const EXTENSION_PATH = path.resolve(process.cwd(), "dist");

const FIXTURE_ROOT = "http://127.0.0.1:4173/tests/fixtures";

for (const mode of ["present", "missing", "unavailable"] as const) {
  test(`tie query keeps Images with results and handles ${mode} AI without a false layout`, async ({ page, context, extensionId }) => {
    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${extensionId}/config.html`);
    const configure = async (enabled: boolean) => settings.evaluate(async (value) => {
      await chrome.storage.sync.set({ myspace_user_preferences: {
        enabled: value, siteRestructuringEnabled: value, googleSearchAiOverviewSide: "left", preferencesVersion: 2,
        googleSearchExtraSections: "side",
      } });
    }, enabled);
    await configure(false);
    await page.setViewportSize({ width: 1657, height: 996 });
    await page.route(`${FIXTURE_ROOT}/google-search-tie-boundaries.html`, async (route) => {
      const response = await route.fetch();
      let html = await response.text();
      if (mode !== "present") html = html.replace(/<section id="Odp5De">[\s\S]*?<\/section>/,
        mode === "missing" ? "" : '<section id="Odp5De"><h2>AI Overview</h2><p>AI Overview is not available for this search.</p></section>');
      await route.fulfill({ response, body: html });
    });
    await page.goto(`${FIXTURE_ROOT}/google-search-tie-boundaries.html`);
    const native = await page.evaluate(() => ({
      body: document.body.innerHTML,
      root: document.getElementById("rcnt")!.getAttribute("style"),
      center: document.getElementById("center_col")!.getAttribute("style"),
      results: document.getElementById("rso")!.getAttribute("style"),
      imagesParent: document.getElementById("tie-images")!.parentElement!.id,
    }));
    await configure(true);
    if (mode === "present") {
      await expect(page.locator("#Odp5De[data-myspace-ai-pinned]")).toBeVisible();
      await expect(page.locator("#center_col #tie-images")).toBeVisible();
      await expect(page.locator("#rhs #tie-images")).toHaveCount(0);
      const ai = (await page.locator("#Odp5De[data-myspace-ai-pinned]").boundingBox())!;
      const image = (await page.locator("#tie-images").boundingBox())!;
      expect(ai.x + ai.width).toBeLessThanOrEqual(image.x);
    } else {
      // Related searches keep their Tools row dropdown; nothing else needs the side column.
      await expect(page.locator("#myspace-google-related")).toBeVisible();
      await expect(page.locator("#myspace-google-related-panel #tie-related")).toHaveCount(1);
      await expect(page.locator("#myspace-google-side")).toHaveCount(0);
      expect(await page.evaluate(() => ({
        root: document.getElementById("rcnt")!.getAttribute("style"),
        center: document.getElementById("center_col")!.getAttribute("style"),
        results: document.getElementById("rso")!.getAttribute("style"),
        imagesParent: document.getElementById("tie-images")!.parentElement!.id,
      }))).toEqual({ root: native.root, center: native.center, results: native.results, imagesParent: native.imagesParent });
      await expect(page.locator("#myspace-google-result-styles")).toHaveCount(0);
    }
    await page.screenshot({ path: path.resolve(process.cwd(), `test-results/tie-ai-${mode}.png`) });
    await configure(false);
    await expect(page.locator("#rso > #tie-related")).toBeVisible();
    expect(await page.locator("body").innerHTML()).toBe(native.body);
    await settings.close();
  });
}

for (const side of ["left", "right"] as const) {
  test(`keeps AI on the ${side} and opens result sections below the Tools row`, async ({ page, context, extensionId }) => {
    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${extensionId}/config.html`);
    const configure = async (enabled: boolean) => settings.evaluate(async ({ enabled, side }) => {
      await chrome.storage.sync.set({ myspace_user_preferences: {
        enabled, siteRestructuringEnabled: enabled, googleSearchAiOverviewSide: side, preferencesVersion: 2,
        googleSearchExtraSections: "edge",
      } });
    }, { enabled, side });
    await configure(false);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${FIXTURE_ROOT}/google-search-ai-related.html`);
    const nativeBody = await page.locator("body").innerHTML();
    await configure(true);
    const ai = page.locator("#Odp5De[data-myspace-ai-pinned]");
    const results = page.locator("#center_col #rso");
    await expect(ai).toBeVisible();
    await expect.poll(async () => {
      const a = (await ai.boundingBox())!;
      const r = (await results.boundingBox())!;
      return side === "left" ? a.x < r.x : a.x > r.x;
    }).toBe(true);
    await expect(page.locator("#rhs #native-related")).toHaveCount(0);
    const toolbar = page.locator("#myspace-google-search-options");
    await expect(toolbar).toBeVisible();
    // The layout must hold without help: with the AI on the left it used to re-plan on every
    // monitor pass and revert to Google's own layout within a second unless the pointer was
    // over the toolbar. Wait past that point before hovering anything.
    await page.waitForTimeout(1500);
    await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
    await expect(toolbar).toBeVisible();
    expect(await toolbar.locator(":scope > div").evaluateAll((nodes) => nodes.map((node) => node.id))).toEqual([
      "myspace-google-paa", "myspace-google-videos", "myspace-google-related", "myspace-google-time-filter",
    ]);
    const tools = (await page.locator("#native-tools").boundingBox())!;
    const toolbarBox = (await toolbar.boundingBox())!;
    expect(toolbarBox.x).toBeGreaterThan(tools.x + tools.width);
    for (const button of await toolbar.locator(":scope > div > button").all()) {
      const box = (await button.boundingBox())!;
      expect(Math.abs(box.y + box.height / 2 - tools.y - tools.height / 2)).toBeLessThan(1);
    }
    const trigger = page.getByRole("button", { name: "Related searches", exact: true });
    const related = page.locator("#myspace-google-related-panel > #native-related");
    await expect(related).toBeHidden();
    await trigger.hover();
    await expect(related).toBeVisible();
    const triggerBox = (await trigger.boundingBox())!;
    const panelBox = (await page.locator("#myspace-google-related-panel").boundingBox())!;
    expect(panelBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height + 4);
    expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(1440);
    await trigger.click();
    await expect(trigger).toHaveAttribute("aria-pressed", "true");
    await expect(related.locator("a").first()).toHaveAttribute("href", "/search?q=solar+batteries");
    // Hiding the caret mutates input style attributes before the exact restoration assertion.
    await page.screenshot({ path: path.resolve(process.cwd(), `test-results/google-ai-${side}-tools-dropdown.png`), caret: "initial" });
    await page.keyboard.press("Escape");
    await expect(related).toBeHidden();
    await configure(false);
    await expect(page.locator("#rso > #native-related")).toBeVisible();
    await expect(page.locator("#rso > #Odp5De")).toBeVisible();
    await expect(page.locator("#myspace-google-related")).toHaveCount(0);
    expect(await page.locator("body").innerHTML()).toBe(nativeBody);
    await settings.close();
  });
}

// Exercise the retained right-side option and the Tools row dropdowns in the existing regression
// cases; the side column for extra sections has its own tests below.
test.beforeEach(async ({ context, extensionId }) => {
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await settings.evaluate(async () => {
    await chrome.storage.sync.set({ myspace_user_preferences: { googleSearchAiOverviewSide: "right", googleSearchExtraSections: "edge" } });
  });
  await settings.close();
});

test("defaults AI to the right and switches sides from configuration without rewriting results", async ({ page, context, extensionId }) => {
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await settings.evaluate(async () => {
    await chrome.storage.sync.set({ myspace_user_preferences: {} });
  });
  await settings.reload();
  await settings.locator("#siteDomain").selectOption("google.com");
  const leftToggle = settings.locator('#googleSearchAiOverviewSide [data-ai-side="left"]');
  const rightToggle = settings.locator('#googleSearchAiOverviewSide [data-ai-side="right"]');
  await expect(rightToggle).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-solar-panels.html`);
  const ai = page.locator("#Odp5De[data-myspace-ai-pinned]");
  const results = page.locator("#center_col #rso");
  await expect(ai).toBeVisible();
  await expect.poll(async () => (await ai.boundingBox())!.x > (await results.boundingBox())!.x).toBe(true);
  await page.evaluate(() => {
    (window as any).__nativeResult = document.querySelector("#rso .g");
    (window as any).__resultMarkup = document.getElementById("rso")!.innerHTML;
  });
  await page.setViewportSize({ width: 1100, height: 900 });
  await expect(ai).toHaveCount(0);
  await expect(page.locator("#Odp5De")).toBeVisible();
  for (const width of [1200, 1920, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(ai).toBeVisible();
    // The adapter re-lays out asynchronously after a resize; measure once it has settled.
    // A layout that never satisfies both bounds still fails when the poll times out.
    await expect.poll(async () => {
      const aiBox = await ai.boundingBox();
      const resultsBox = await results.boundingBox();
      return Boolean(aiBox && resultsBox &&
        resultsBox.x + resultsBox.width <= aiBox.x &&
        aiBox.x + aiBox.width <= width);
    }, { message: `AI Overview sits right of the results within ${width}px` }).toBe(true);
  }
  await page.screenshot({ path: path.resolve(process.cwd(), "test-results/google-ai-right.png"), fullPage: true });
  await leftToggle.click();
  await expect.poll(async () => (await ai.boundingBox())!.x < (await results.boundingBox())!.x).toBe(true);
  expect(await page.evaluate(() =>
    (window as any).__nativeResult === document.querySelector("#rso .g") &&
    (window as any).__resultMarkup === document.getElementById("rso")!.innerHTML,
  )).toBe(true);
  await settings.reload();
  await settings.locator("#siteDomain").selectOption("google.com");
  await expect(settings.locator('#googleSearchAiOverviewSide [data-ai-side="left"]')).toHaveAttribute("aria-pressed", "true");
  await settings.close();
});

test("hides the separate AI source list and opens native videos from the edge panel", async ({ page, context, extensionId }) => {
  await page.route(/\/(?:one|two|three)\.jpg$/, (route) => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="100"><rect width="180" height="100" fill="gray"/></svg>',
  }));
  await page.route(`${FIXTURE_ROOT}/google-search-solar-panels.html`, async (route) => {
    const response = await route.fetch();
    const html = (await response.text())
      .replace('<div class="ai-sources">', `<p><a id="inline-citation" href="https://www.energy.gov/solar">Solar cell reference</a></p>
        <div id="extra-sources" style="display:grid!important">
  <div><a href="https://www.reddit.com/r/explainlikeimfive/solar"><img src="/reddit.png">How solar panels work</a><p>Silicon doping and electron flow.</p></div>
  <div><a href="https://www.energysage.com/solar/how-solar-panels-work/"><img src="/solar.png">Solar power explained</a><p>How panels generate electricity.</p></div>
  <div><a href="https://www.youtube.com/watch?v=solar"><img src="/video.png">From sunlight to power</a><p>How solar panels work.</p></div>
  <div role="button" tabindex="0">Show all</div>
</div><div class="ai-sources">`)
      .replace('<div id="rso">', `<div id="rso"><div class="ULSxyf" id="videos-module"><h2 style="color:blue">Videos</h2>
  <div><a href="https://www.youtube.com/watch?v=one"><img width="180" src="/one.jpg"><h3>How solar panels work</h3></a><span>Engineering channel · Oct 8, 2023</span><p>Solar panel explanation.</p></div>
  <div><a href="https://www.youtube.com/watch?v=two"><img width="180" src="/two.jpg"><h3>Solar energy explained</h3></a><span>Science channel · Sep 28, 2024</span></div>
  <div><a href="https://www.youtube.com/watch?v=three"><img width="180" src="/three.jpg"><h3>The science of solar panels</h3></a><span>Learning channel · Jan 25, 2024</span></div>
</div>`);
    await route.fulfill({ response, body: html });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-solar-panels.html`);
  await expect(page.locator("#Odp5De[data-myspace-ai-pinned]")).toBeVisible();
  await expect(page.locator("#extra-sources")).toBeHidden();
  await expect(page.locator("#inline-citation")).toBeVisible();
  const trigger = page.getByRole("button", { name: "Videos", exact: true });
  await expect(trigger).toHaveText("Videos · 3");
  await expect(page.locator("details[data-myspace-google-videos]")).toHaveCount(0);
  const video = page.locator("#videos-module a").first();
  await expect(video).toBeHidden();
  await trigger.hover();
  await expect(video).toBeVisible();
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-pressed", "true");
  expect((await video.locator("img").boundingBox())!.width).toBe(180);
  await expect(video).toHaveAttribute("href", "https://www.youtube.com/watch?v=one");
  await page.mouse.move(1200, 850);
  await page.waitForTimeout(1100);
  await expect(video).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(video).toBeHidden();
  await trigger.click();
  await expect(video).toBeVisible();
  await expect(page.locator("#rso .g h3").first()).toHaveCSS("font-size", "18px");
  await page.screenshot({ path: path.resolve(process.cwd(), "test-results/google-compact-videos.png"), fullPage: true });

  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await settings.evaluate(async () => {
    await chrome.storage.sync.set({ myspace_user_preferences: { enabled: false, siteRestructuringEnabled: false } });
  });
  await expect(page.locator("#myspace-google-videos")).toHaveCount(0);
  await expect(page.locator("#rso #videos-module")).toBeVisible();
  await expect(page.locator("#extra-sources")).toBeVisible();
  await expect(video).toBeVisible();
  await expect(page.locator("#myspace-google-result-styles")).toHaveCount(0);
  await settings.close();
});

test("aligns Any time with tabs above the divider, including zero-height navigation wrappers", async ({ page }) => {
  await page.route(`${FIXTURE_ROOT}/google-search-solar-panels.html`, async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace(/<header>[\s\S]*?<\/header>/, `
      <header style="height:180px;margin-bottom:0;border:none">
        <input class="search-input" value="how solar panels work" aria-label="Search">
      </header>
      <div id="top_nav" style="height:0;position:relative;border-bottom:1px solid #dadce0">
        <div id="hdtb" style="height:0">
          <nav class="crJ18e" style="position:absolute;bottom:0;left:180px;height:56px;display:flex;gap:24px;align-items:center">
            <a id="all-tab" role="tab" aria-selected="true" href="#all" style="display:flex;align-items:center;height:56px">All</a>
            <a role="tab" href="#images">Images</a>
            <a role="tab" href="#videos">Videos</a>
          </nav>
        </div>
      </div>`);
    await route.fulfill({ response, body: html });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-solar-panels.html`);
  const button = page.locator("#myspace-time-filter-button");
  const tab = page.locator("#all-tab");
  await expect(button).toBeVisible();
  // Keep both panes readable while testing toolbar alignment across viewport sizes.
  for (const width of [1440, 1200, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => {
      const buttonBox = (await button.boundingBox())!;
      const tabBox = (await tab.boundingBox())!;
      return Math.abs(buttonBox.y + buttonBox.height / 2 - tabBox.y - tabBox.height / 2);
    }).toBeLessThan(1);
    const buttonBox = (await button.boundingBox())!;
    const divider = (await page.locator("#top_nav").boundingBox())!;
    expect(buttonBox.y + buttonBox.height).toBeLessThan(divider.y);
    expect(Math.abs(width - buttonBox.x - buttonBox.width - 24)).toBeLessThan(1);
  }
  await page.evaluate(() => {
    document.body.style.position = "relative";
    document.body.style.marginTop = "16px";
    window.dispatchEvent(new Event("resize"));
  });
  await expect.poll(async () => {
    const b = (await button.boundingBox())!;
    const t = (await tab.boundingBox())!;
    return Math.abs(b.y + b.height / 2 - t.y - t.height / 2);
  }).toBeLessThan(1);

  await button.click();
  const menu = page.locator("#myspace-time-filter-menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Past month" })).toHaveAttribute("href", /qdr%3Am/);
  const buttonBox = (await button.boundingBox())!;
  const menuBox = (await menu.boundingBox())!;
  expect(Math.abs(menuBox.y - buttonBox.y - buttonBox.height - 4)).toBeLessThan(1);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await page.screenshot({ path: path.resolve(process.cwd(), "test-results/google-time-filter-aligned.png") });
});

test("restructures Google Search: moves AI Overview to right rail and keeps search results on left", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-with-ai-overview.html`);

  // Wait for the adapter to execute and set state to transformed
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  // 1. Verify AI Overview is shown in the right rail (pinned over its #rhs slot)
  const aiOverviewInRhs = page.locator("#ai-overview-block[data-myspace-ai-pinned]");
  await expect(aiOverviewInRhs).toBeVisible();

  // 2. Verify #search remains inside #center_col on the left
  const searchInCenter = page.locator("#center_col #search");
  await expect(searchInCenter).toBeVisible();

  // 3. Verify existing conflicting right-side divs are hidden
  const kp = page.locator("#rhs-knowledge-panel");
  const ad = page.locator("#rhs-ad-box");
  await expect(kp).toBeHidden();
  await expect(ad).toBeHidden();

  // 4. The adapter expands the collapsed answer once the layout is active, and the native
  //    control still works after relocation: the user can collapse it and it stays collapsed.
  const expandedContent = page.locator("#expanded-details");
  const showMore = page.locator("[data-myspace-ai-pinned] #show-more-button");
  await expect(showMore).toHaveAttribute("aria-expanded", "true");
  await expect(expandedContent).toHaveClass(/is-open/);
  await showMore.click();
  await expect(expandedContent).not.toHaveClass(/is-open/);
  await page.waitForTimeout(1500);
  await expect(showMore).toHaveAttribute("aria-expanded", "false");
  await showMore.click();
  await expect(expandedContent).toHaveClass(/is-open/);
  await expect(expandedContent).toBeVisible();
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState))
    .toBe("transformed");

  // 5. Source cards remain in the native DOM but the separate source list is hidden
  const sourceCards = aiOverviewInRhs.locator(".source-card");
  await expect(sourceCards).toHaveCount(3);
  await expect(sourceCards.first()).toBeHidden();

  // 6. Verify generic whitespace panel was suppressed (CAP-8)
  const genericPanel = page.locator("#myspace-assist-host");
  await expect(genericPanel).toHaveCount(0);

  // 7. Capture UI screenshot for visual verification
  const screenshotPath = path.resolve(process.cwd(), "test-results/google-search-restructured.png");
  await page.screenshot({ path: screenshotPath, fullPage: true });

  // 8. Verify layout coordinates: #search on the left, AI Overview on the right
  const searchBox = await searchInCenter.boundingBox();
  const overviewBox = await aiOverviewInRhs.boundingBox();

  expect(searchBox).toBeTruthy();
  expect(overviewBox).toBeTruthy();
  if (searchBox && overviewBox) {
    // Search should be horizontally to the left of overview
    expect(searchBox.x).toBeLessThan(overviewBox.x);
    // Both should start near the top of the content area
    expect(Math.abs(overviewBox.y - searchBox.y)).toBeLessThan(60);
  }
});

test("restructures Google Search on production DOM layout for 'how do solar panels work'", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-solar-panels.html`);

  // Wait for the adapter to execute and set state to transformed
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  // 1. Verify production overview (#Odp5De) is shown in the right rail (pinned over its #rhs slot)
  const aiOverviewInRhs = page.locator("#Odp5De[data-myspace-ai-pinned]");
  await expect(aiOverviewInRhs).toBeVisible();

  // 2. Verify #search remains inside #center_col on the left
  const searchInCenter = page.locator("#center_col #search");
  await expect(searchInCenter).toBeVisible();

  // 3. Verify existing conflicting right-side divs are hidden
  const kp = page.locator("#rhs-knowledge-panel");
  const ad = page.locator("#rhs-ad-box");
  await expect(kp).toBeHidden();
  await expect(ad).toBeHidden();

  // 4. The production toggle is activated once, expanding the answer through Google's own handler
  const expandedContent = page.locator("#solar-more-details");
  await expect(expandedContent).toHaveClass(/is-open/);
  await expect(page.locator("[data-myspace-ai-pinned] #solar-show-more")).toHaveAttribute("aria-expanded", "true");
  await expect(expandedContent).toBeVisible();
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState))
    .toBe("transformed");

  // Verify three-dot options menu was strictly ignored and popup is not open
  const exportPopup = page.locator("#export-popup");
  await expect(exportPopup).toBeHidden();

  // 5. The separate source group is hidden while its native links stay intact
  const sourceCards = aiOverviewInRhs.locator(".source-chip");
  await expect(sourceCards).toHaveCount(3);
  await expect(sourceCards.first()).toBeHidden();

  // 6. Capture UI screenshot for visual verification
  const screenshotPath = path.resolve(process.cwd(), "test-results/google-solar-panels-restructured.png");
  await page.screenshot({ path: screenshotPath, fullPage: true });

  // 7. Verify layout coordinates: #search on the left, AI Overview on the right
  const searchBox = await searchInCenter.boundingBox();
  const overviewBox = await aiOverviewInRhs.boundingBox();

  expect(searchBox).toBeTruthy();
  expect(overviewBox).toBeTruthy();
  if (searchBox && overviewBox) {
    // Search should be horizontally to the left of overview
    expect(searchBox.x).toBeLessThan(overviewBox.x);
    // Both should start near the top of the content area
    expect(Math.abs(overviewBox.y - searchBox.y)).toBeLessThan(60);
  }
});

test("leaves Google Search 100% native and unmutated when AI Overview is absent (e.g. 'asd')", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-standard-no-ai.html`);

  // Wait a moment for any observers or cycles to run
  await page.waitForTimeout(1000);

  // 1. Adapter state should NOT be transformed
  const adapterState = await page.evaluate(() => document.documentElement.dataset.myspaceAdapterState);
  expect(adapterState).toBeUndefined();

  // 2. Early style tag must NOT exist
  const earlyStyle = await page.evaluate(() => Boolean(document.getElementById("myspace-early-google-styles")));
  expect(earlyStyle).toBe(false);

  // 3. Generic assistant panel must NOT be injected
  const assistHost = page.locator("#myspace-assist-host");
  await expect(assistHost).toHaveCount(0);

  // 4. #rcnt layout must NOT be converted to flex
  const rcntDisplay = await page.evaluate(() => {
    const rcnt = document.getElementById("rcnt");
    return rcnt ? window.getComputedStyle(rcnt).display : null;
  });
  expect(rcntDisplay).toBe("block");

  // 5. #center_col float must remain left
  const centerColFloat = await page.evaluate(() => {
    const col = document.getElementById("center_col");
    return col ? window.getComputedStyle(col).float : null;
  });
  expect(centerColFloat).toBe("left");

  // 6. #rhs must remain hidden (none)
  const rhsDisplay = await page.evaluate(() => {
    const rhs = document.getElementById("rhs");
    return rhs ? window.getComputedStyle(rhs).display : null;
  });
  expect(rhsDisplay).toBe("none");

  // 7. #search results must remain at top of #center_col
  const firstChildIdInCenter = await page.evaluate(
    () => document.getElementById("center_col")?.firstElementChild?.id,
  );
  expect(firstChildIdInCenter).toBe("search");
});

test("relocates dynamically injected AI Overview in standard floated layout and aligns beside #center_col", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-standard-no-ai.html`);

  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.documentElement.dataset.myspaceAdapterState)).toBeUndefined();

  // Dynamically inject Google AI Overview into #search above #rso
  await page.evaluate(() => {
    const search = document.getElementById("search");
    const rso = document.getElementById("rso");
    const odp5de = document.createElement("div");
    odp5de.id = "Odp5De";
    odp5de.innerHTML = `
      <div class="ai-header">
        <span>✨</span>
        <h2>AI Overview</h2>
      </div>
      <p>Dynamic AI Overview summary text.</p>
    `;
    search?.insertBefore(odp5de, rso);
  });

  // Verify adapter triggered via MutationObserver and transformed
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  const aiInRhs = page.locator("#Odp5De[data-myspace-ai-pinned]");
  await expect(aiInRhs).toBeVisible();

  const searchInCenter = page.locator("#center_col #search");
  await expect(searchInCenter).toBeVisible();

  // Verify layout coordinates: #search on the left, AI Overview on the right
  const searchBox = await searchInCenter.boundingBox();
  const overviewBox = await aiInRhs.boundingBox();

  expect(searchBox).toBeTruthy();
  expect(overviewBox).toBeTruthy();
  if (searchBox && overviewBox) {
    expect(searchBox.x).toBeLessThan(overviewBox.x);
    expect(Math.abs(overviewBox.y - searchBox.y)).toBeLessThan(60);
  }
});

test("dynamically activates Google adapter without reload when storage changes from disabled to enabled", async ({ context, extensionId, page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  // 1. Open popup config page and disable extension in storage
  const configPage = await context.newPage();
  await configPage.goto(`chrome-extension://${extensionId}/config.html`);
  await configPage.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: {
        enabled: false,
        siteRestructuringEnabled: false,
      },
    });
  });

  // 2. Open Google search page with AI overview
  await page.goto(`${FIXTURE_ROOT}/google-search-with-ai-overview.html`);
  await page.waitForTimeout(1000);

  // Adapter should NOT be transformed while disabled
  expect(await page.evaluate(() => document.documentElement.dataset.myspaceAdapterState)).toBeUndefined();
  expect(await page.locator("#center_col #ai-overview-block").count()).toBe(1);

  // 3. Re-enable the extension in storage while Google search tab remains open
  await configPage.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: {
        enabled: true,
        siteRestructuringEnabled: true,
        disabledSiteAdapters: [],
      },
    });
  });

  // 4. Adapter should wake up via storage.onChanged and transform without page reload!
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  await expect(page.locator("#ai-overview-block[data-myspace-ai-pinned]")).toBeVisible();
  await expect(page.locator("#center_col #search")).toBeVisible();

  await configPage.close();
});

test("tolerates streaming text growth and expands through a late expand button", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-standard-no-ai.html`);

  await page.waitForTimeout(500);

  // Dynamically inject AI Overview in streaming state
  await page.evaluate(() => {
    const search = document.getElementById("search");
    const rso = document.getElementById("rso");
    const odp5de = document.createElement("div");
    odp5de.id = "Odp5De";
    odp5de.className = "hdzaWe M8OgIe GcKpu";
    odp5de.setAttribute("data-attrid", "AIOverview");
    odp5de.innerHTML = `
      <div class="ai-header">
        <span style="font-size: 20px;">✨</span>
        <h2>AI Overview</h2>
        <div class="YA5dlb" style="margin-left: auto;">
          <button id="three-dots-stream-test" aria-label="More options" aria-haspopup="menu" aria-expanded="false">
            <svg width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/></svg>
          </button>
          <div id="export-popup-stream-test" style="display: none;">
            <div>Export to Docs</div>
          </div>
        </div>
      </div>
      <div class="h7Tj7e" style="height: 100px; max-height: 383px; overflow: hidden;">
        <p id="stream-paragraph">Initial streaming tokens...</p>
        <div class="more-details" id="stream-expanded-content">
          <p>Full expanded detailed content revealed after Show more click.</p>
        </div>
      </div>
    `;

    document.getElementById("three-dots-stream-test")?.addEventListener("click", () => {
      document.getElementById("export-popup-stream-test")!.style.display = "block";
    });

    search?.insertBefore(odp5de, rso);

    // Simulate streaming text growth past the 383px clamp at 300ms
    setTimeout(() => {
      const h7 = odp5de.querySelector(".h7Tj7e") as HTMLElement;
      if (h7) {
        h7.style.height = "383px";
        const paragraph = document.getElementById("stream-paragraph")!;
        paragraph.textContent = "Streaming text continues to expand past the 383px clamp...";
        paragraph.insertAdjacentHTML(
          "afterend",
          `<div class="streamed-answer" style="height: 480px;">The rest of the streamed answer, clipped until Show more.</div>`,
        );
      }
    }, 300);

    // Simulate "Show more" button appended at end of stream at 700ms
    setTimeout(() => {
      const btnWrapper = document.createElement("div");
      btnWrapper.className = "lACQkd";
      btnWrapper.innerHTML = `
        <div class="zNsLfb">
          <div jsname="rPRdsc"
               class="Jzkafd"
               id="dynamic-stream-show-more"
               aria-label="Show more AI Overview"
               role="button"
               tabindex="0"
               jsaction="trigger.OiPALb"
               aria-expanded="false">
            <div class="in7vHe btku5b NQYJvc FR7ZSc sjVJQd">
              <div class="niO4u VDgVie SlP8xc">
                <span>Show more</span>
                <span class="UaVNfd MY2gn z1asCe">
                  <svg viewBox="0 0 24 24"><path d="M5.41 7.59L4 9l8 8 8-8-1.41-1.41L12 14.17"></path></svg>
                </span>
              </div>
            </div>
          </div>
        </div>
      `;

      const btn = btnWrapper.querySelector(".Jzkafd") as HTMLElement;
      btn.addEventListener("click", () => {
        btn.setAttribute("aria-expanded", "true");
        const details = document.getElementById("stream-expanded-content");
        details?.classList.add("is-open");
        const h7 = odp5de.querySelector(".h7Tj7e") as HTMLElement;
        if (h7) {
          h7.style.height = "896px";
          h7.style.maxHeight = "none";
        }
        btn.querySelector("span")!.textContent = "Show less";
      });

      odp5de.appendChild(btnWrapper);
    }, 700);
  });

  // Verify adapter transforms
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  // The expand button arrives at the end of the stream and is activated exactly once
  const expandedDetails = page.locator("#stream-expanded-content");
  const lateButton = page.locator("#dynamic-stream-show-more");
  await expect(lateButton).toHaveAttribute("aria-expanded", "true", { timeout: 8000 });
  await expect(expandedDetails).toHaveClass(/is-open/);
  await expect(expandedDetails).toBeVisible();
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState))
    .toBe("transformed");

  // Verify 3-dot options menu was NEVER clicked
  const exportPopup = page.locator("#export-popup-stream-test");
  await expect(exportPopup).toBeHidden();

  // Verify expander button state
  const btn = page.locator("#dynamic-stream-show-more");
  await expect(btn).toHaveAttribute("aria-expanded", "true");
});

test("expands the AI Overview through Google's own control and keeps Google's \"Ask anything\" follow-up usable in the right rail", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-solar-panels.html`);

  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  // 1. Content is expanded in the rail
  const content = page.locator("#Odp5De[data-myspace-ai-pinned] .h7Tj7e");
  await expect(content).toBeVisible();

  // 2. The adapter activates Google's control once; Google's own handler expands the overview
  const showMoreBtn = page.locator("[data-myspace-ai-pinned] #solar-show-more");
  await expect(showMoreBtn).toHaveAttribute("aria-expanded", "true");
  await expect(showMoreBtn).toBeHidden();

  // 3. Google's asynchronously mounted "Ask anything" follow-up is visible and usable in the rail
  const askAnything = page.locator('#Odp5De[data-myspace-ai-pinned] .lACQkd input[placeholder="Ask anything"]');
  await expect(askAnything).toBeVisible();
  await askAnything.fill("how efficient are they in winter?");
  await expect(askAnything).toHaveValue("how efficient are they in winter?");

  // 4. Verify NO synthetic follow-up bar is injected (Decision 2 per spec non-goals)
  const followUpBar = page.locator(".myspace-ai-followup-bar");
  await expect(followUpBar).toHaveCount(0);

  const divider = page.locator(".myspace-ai-followup-divider");
  await expect(divider).toHaveCount(0);

  // 5. Capture screenshot
  const screenshotPath = path.resolve(process.cwd(), "test-results/clean-native-expansion.png");
  await page.screenshot({ path: screenshotPath, fullPage: true });
});




test("treats an untitled AI answer inside a knowledge card as an AI Overview and keeps 'Ask anything' usable", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-knowledge-ai-answer.html`);

  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  // The AI answer is shown in the rail, apart from its native entity context and pictures, while it
  // stays in its native card so Google's AI Mode handoff keeps its ancestor chain.
  const answerInRhs = page.locator("#eKIzJc[data-myspace-ai-pinned]");
  await expect(answerInRhs).toBeVisible();
  await expect(page.locator("#rso #eKIzJc")).toHaveCount(1);
  await expect(page.locator("#rso #entity-header")).toBeVisible();
  const pinnedAnswerBox = (await answerInRhs.boundingBox())!;
  const entityBox = (await page.locator("#rso #entity-header").boundingBox())!;
  expect(pinnedAnswerBox.x).toBeGreaterThanOrEqual(entityBox.x + entityBox.width);

  // 2. Organic results stay in the left column; the conflicting knowledge panel is cleared
  await expect(page.locator("#center_col #rso .g").first()).toBeVisible();
  await expect(page.locator("#rhs-knowledge-panel")).toBeHidden();

  // 3. The adapter expands it; Google's own handler reveals the pre-rendered "Ask anything" box in the rail
  await expect(page.locator("#jirachi-show-more")).toHaveAttribute("aria-expanded", "true");
  const askAnything = answerInRhs.locator('textarea[placeholder="Ask anything"]');
  await expect(askAnything).toBeVisible();
  await askAnything.fill("what moves can it learn?");
  await expect(askAnything).toHaveValue("what moves can it learn?");

  // 4. Layout: answer sits to the right of the organic results
  const organicBox = await page.locator("#center_col #rso .g").first().boundingBox();
  const answerBox = await answerInRhs.boundingBox();
  expect(organicBox && answerBox && organicBox.x < answerBox.x).toBe(true);

  await page.screenshot({
    path: path.resolve(process.cwd(), "test-results/google-knowledge-ai-answer.png"),
    fullPage: true,
  });
});

test("keeps working after leaving the page and returning with Back (back/forward cache restore)", async () => {
  // Playwright disables the back/forward cache by default; this test needs the real behavior.
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    ignoreDefaultArgs: ["--disable-back-forward-cache"],
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
    ],
  });

  try {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${FIXTURE_ROOT}/google-search-solar-panels.html?bfcache=1`);
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
        timeout: 8000,
      })
      .toBe("transformed");

    // Mark this document so we can tell a bfcache restore from a fresh load
    await page.evaluate(() => {
      (window as unknown as { __bfcacheMark: string }).__bfcacheMark = "results-page";
      window.addEventListener("pageshow", (event) => {
        (window as unknown as { __restoredFromBfcache: boolean }).__restoredFromBfcache = event.persisted;
      });
    });

    // Leave (like submitting "Ask anything" into AI Mode), then press Back
    await page.goto(`${FIXTURE_ROOT}/right-rail.html?bfcache=1`);
    // A bfcache restore fires pageshow but no load event, so only wait for the commit
    await page.goBack({ waitUntil: "commit" });

    await expect
      .poll(async () =>
        page.evaluate(() => ({
          sameDocument: (window as unknown as { __bfcacheMark?: string }).__bfcacheMark === "results-page",
          persisted: (window as unknown as { __restoredFromBfcache?: boolean }).__restoredFromBfcache ?? false,
        })),
      )
      .toEqual({ sameDocument: true, persisted: true });

    // The runtime survived: the overview is still in the right rail and the adapter is still active
    await expect(page.locator("#Odp5De[data-myspace-ai-pinned]")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dataset.myspaceAdapterState)).toBe("transformed");
  } finally {
    await context.close();
  }
});

test("keeps native task answers in results without AI and opens Questions at the edge", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-custom-answers.html`);

  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  await expect(page.locator("#rhs")).toHaveCount(0);
  await expect(page.locator("#rso #weather-block")).toBeVisible();

  // 2. Standard web results stay in the left column
  await expect(page.locator("#center_col #rso .tF2Cxc")).toHaveCount(3);

  // 3. Moved modules keep working: Google's delegated handlers still reach them in the rail
  const answer = page.locator("#paa-answer-1");
  await expect(answer).toBeHidden();
  await page.getByRole("button", { name: "People also ask", exact: true }).click();
  await page.locator("#myspace-google-paa-panel #paa-question-1").click();
  await expect(answer).toBeVisible();

  // Native task answers keep their original position above web results.
  const webBox = await page.locator("#center_col #rso .tF2Cxc").first().boundingBox();
  const weatherBox = await page.locator("#rso #weather-block").boundingBox();
  expect(webBox && weatherBox && weatherBox.y < webBox.y).toBe(true);
  const paaBox = await page.locator("#myspace-google-paa-panel").boundingBox();
  expect(paaBox && paaBox.x + paaBox.width <= 1440).toBe(true);

  await page.screenshot({
    path: path.resolve(process.cwd(), "test-results/google-custom-answers.png"),
    fullPage: true,
  });
});

test("opens late People also ask on hover and keyboard, retaining native interactions and restoring on disable", async ({ page, context, extensionId }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-with-ai-overview.html`);
  await expect(page.locator("#ai-overview-block[data-myspace-ai-pinned]")).toBeVisible();

  await page.evaluate(() => {
    const rso = document.getElementById("rso")!;
    rso.insertAdjacentHTML("afterbegin", `
      <div class="ULSxyf" id="late-paa" style="margin-top: 7px">
        <h2>People also ask</h2>
        <details><summary>How does it work?</summary><p id="paa-answer">It converts sunlight to electricity.</p></details>
      </div>`);
  });

  const paa = page.locator("#myspace-google-paa-panel > #late-paa");
  await expect(paa).toBeHidden();
  const trigger = page.getByRole("button", { name: "People also ask", exact: true });
  await trigger.hover();
  await expect(paa).toBeVisible();
  const paaBox = await paa.boundingBox();
  expect(paaBox && paaBox.x + paaBox.width <= 1440).toBe(true);
  await page.keyboard.press("Escape");
  await expect(paa).toBeHidden();
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(paa).toBeVisible();
  await expect(page.locator("#paa-answer")).toBeHidden();
  await paa.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#paa-answer")).toBeVisible();
  await page.screenshot({ path: path.resolve(process.cwd(), "test-results/google-people-also-ask.png"), fullPage: true });

  const configPage = await context.newPage();
  await configPage.goto(`chrome-extension://${extensionId}/config.html`);
  await configPage.evaluate(async () => {
    await chrome.storage.sync.set({ myspace_user_preferences: { enabled: false, siteRestructuringEnabled: false } });
  });
  await expect(page.locator("#rso > #late-paa:first-child")).toBeVisible();
  await expect(page.locator("#late-paa")).toHaveAttribute("style", "margin-top: 7px");
  await expect(page.locator("#center_col #ai-overview-block")).toBeVisible();
  await expect(page.locator("#myspace-google-paa")).toHaveCount(0);
  await configPage.close();
});

test("keeps People also ask in the native results column on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-custom-answers.html`);
  await expect(page.locator("#center_col #paa-block")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator("#rhs")).toHaveCount(0);
  await page.locator("#paa-question-1").click();
  await expect(page.locator("#paa-answer-1")).toBeVisible();
});

test.describe("extra sections in the side column", () => {
  const useSideColumn = async (page: import("@playwright/test").Page, context: import("@playwright/test").BrowserContext, extensionId: string, prefs: Record<string, unknown> = {}) => {
    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${extensionId}/config.html`);
    await settings.evaluate(async (extra) => {
      await chrome.storage.sync.set({ myspace_user_preferences: { googleSearchExtraSections: "side", preferencesVersion: 2, ...extra } });
    }, prefs);
    // A background tab gets no rendering frames, which layout checks and details elements need.
    await page.bringToFront();
    return settings;
  };

  test("without an AI Overview, keeps results on the left and moves Questions to the right column", async ({ page, context, extensionId }) => {
    const settings = await useSideColumn(page, context, extensionId);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${FIXTURE_ROOT}/google-search-custom-answers.html`);
    await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
    const column = page.locator("#myspace-google-side");
    await expect(column.locator("#paa-block")).toBeVisible();
    await expect(page.locator("#rso #weather-block")).toBeVisible();
    await expect(page.locator("#center_col #rso .tF2Cxc")).toHaveCount(3);
    await expect(page.locator("#myspace-google-paa")).toHaveCount(0);
    const results = (await page.locator("#center_col").boundingBox())!;
    const side = (await column.boundingBox())!;
    expect(side.x).toBeGreaterThanOrEqual(results.x + results.width + 24);
    expect(side.x + side.width).toBeLessThanOrEqual(1440);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    // Google's delegated handlers still reach the moved module.
    await expect(page.locator("#paa-answer-1")).toBeHidden();
    await page.locator("#myspace-google-side #paa-question-1").click();
    await expect(page.locator("#paa-answer-1")).toBeVisible();
    await page.screenshot({ path: path.resolve(process.cwd(), "test-results/google-side-column-no-ai.png"), fullPage: true });
    await settings.evaluate(async () => {
      await chrome.storage.sync.set({ myspace_user_preferences: { enabled: false, siteRestructuringEnabled: false } });
    });
    await expect(page.locator("#myspace-google-side")).toHaveCount(0);
    await expect(page.locator("#rso #paa-block")).toBeVisible();
    await settings.close();
  });

  test("with an AI Overview, stacks a late Questions section below the overview", async ({ page, context, extensionId }) => {
    const settings = await useSideColumn(page, context, extensionId, { googleSearchAiOverviewSide: "left" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${FIXTURE_ROOT}/google-search-with-ai-overview.html`);
    await expect(page.locator("#ai-overview-block[data-myspace-ai-pinned]")).toBeVisible();
    await page.evaluate(() => {
      document.getElementById("rso")!.insertAdjacentHTML("afterbegin", `
        <div class="ULSxyf" id="late-paa" style="margin-top: 7px"><h2>People also ask</h2>
          <details><summary>How does it work?</summary><p id="paa-answer">It converts sunlight to electricity.</p></details></div>`);
    });
    const paa = page.locator("#rhs > #late-paa");
    await expect(paa).toBeVisible();
    const ai = (await page.locator("#ai-overview-block[data-myspace-ai-pinned]").boundingBox())!;
    const box = (await paa.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(ai.y + ai.height);
    expect(Math.abs(box.x - ai.x)).toBeLessThan(2);
    await expect(page.locator("#myspace-google-paa")).toHaveCount(0);
    await paa.locator("summary").click();
    await expect(page.locator("#paa-answer")).toBeVisible();
    await settings.evaluate(async () => {
      await chrome.storage.sync.set({ myspace_user_preferences: { enabled: false, siteRestructuringEnabled: false } });
    });
    await expect(page.locator("#rso > #late-paa:first-child")).toBeVisible();
    await expect(page.locator("#late-paa")).toHaveAttribute("style", "margin-top: 7px");
    await settings.close();
  });

  test("falls back to the Tools row when the window is too narrow for a right column", async ({ page, context, extensionId }) => {
    const settings = await useSideColumn(page, context, extensionId);
    await page.setViewportSize({ width: 1050, height: 900 });
    await page.goto(`${FIXTURE_ROOT}/google-search-custom-answers.html`);
    await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
    await expect(page.locator("#myspace-google-side")).toHaveCount(0);
    await expect(page.locator("#myspace-google-paa")).toHaveCount(1);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator("#myspace-google-side #paa-block")).toBeVisible();
    await expect(page.locator("#myspace-google-paa")).toHaveCount(0);
    await settings.close();
  });

  test("keeps the results grid aligned when a late AI Overview takes over the maximized side rail", async ({ page, context, extensionId }) => {
    const settings = await useSideColumn(page, context, extensionId);
    const gridUrl = "http://127.0.0.1:4173/tests/fixtures/google-search-map-grid.html?q=plumber+near+me";
    const tracks = `260px ${"36px ".repeat(20)}minmax(0px, 1fr)`;
    const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>plumber near me</title><style>
      * { box-sizing:border-box; } body { margin:0; font:14px Arial,sans-serif; }
      .YNk70c { display:grid; grid-template-columns:${tracks}; column-gap:20px; }
      #searchform { padding:16px 0; }
      #logo { grid-column:1; justify-self:end; margin-right:24px; }
      #map-block, #map-grid > div { grid-column:2 / -1; height:180px; background:#eef; }
      #center_col { grid-column:2 / -1; }
      .g { padding:24px 0; border-bottom:1px solid #eee; }
    </style></head><body>
      <div id="searchform" class="YNk70c"><a id="logo">Google</a></div>
      <div id="rcnt" class="YNk70c">
        <div class="bzXtMb M8OgIe" id="map-block"><div class="YNk70c" id="map-grid"><div id="Odp5De"><h2>Businesses</h2><div>Map results</div></div></div></div>
        <div id="center_col"><div id="search"><div id="rso">
          <div class="MjjYud"><div class="tF2Cxc"><div class="g"><a href="https://example.com/p1"><h3>Local Plumber 1</h3></a></div></div></div>
          <div class="MjjYud"><div class="tF2Cxc"><div class="g"><a href="https://example.com/p2"><h3>Local Plumber 2</h3></a></div></div></div>
          <div class="MjjYud"><div class="tF2Cxc"><div class="g"><a href="https://example.com/p3"><h3>Local Plumber 3</h3></a></div></div></div>
          <div class="ULSxyf" id="vid-sec"><h2>Videos</h2><p>Pipe repair video</p><a href="https://example.com/v">Watch</a></div>
          <div class="ULSxyf" id="shorts-sec"><h2>Short videos</h2><p>Quick fix clip</p><a href="https://example.com/s">Clip</a></div>
          <div class="ULSxyf" id="img-sec"><h2>Images</h2><img alt="Pipe" src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA="><a href="/search?q=pipe&udm=2">More images</a></div>
          <div class="MjjYud" id="forums-sec"><h2>Discussions and forums</h2><a href="https://example.com/f">Forum thread</a></div>
          <div class="MjjYud" id="products-sec"><h2>Find related products &amp; services</h2><a href="https://example.com/prod">Pipe kit</a></div>
        </div></div></div>
      </div>
    </body></html>`;
    await page.route(gridUrl, (route) => route.fulfill({ contentType: "text/html", body: html }));
    await page.setViewportSize({ width: 1680, height: 1000 });
    await page.goto(gridUrl);

    await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
    const side = page.locator("#myspace-google-side");
    await expect(side).toBeVisible();
    await expect(side.locator("> *")).toHaveCount(5);

    const logoDefault = (await page.locator("#logo").boundingBox())!;
    const resultsDefault = (await page.locator("#center_col").boundingBox())!;
    const sideDefault = (await side.boundingBox())!;
    await expect(side).toHaveCSS("background-image", /linear-gradient/);
    await expect(side).toHaveCSS("background-size", /1px min\(/);
    await expect(side).toHaveCSS("padding", "16px 32px 16px 56px");
    // With Maximize content space off, left alignment (logo + results at 260px + 20px gap = 280px) is preserved.
    expect(resultsDefault.x).toBe(280);
    expect(sideDefault.x).toBeGreaterThanOrEqual(resultsDefault.x + resultsDefault.width - 2);
    expect(Math.abs(sideDefault.y - resultsDefault.y)).toBeLessThanOrEqual(2);

    // Maximizing creates a wider gap inside the rail while keeping the left alignment.
    await settings.locator("#siteDomain").selectOption("google.com");
    const maximizeSwitch = settings.locator("#googleSearchMaximizeContentSpace");
    await expect(maximizeSwitch).toBeEnabled();
    await expect(maximizeSwitch).not.toBeChecked();
    await maximizeSwitch.click();
    await page.bringToFront();
    await expect(side).toHaveCSS("padding-left", "86px");
    await expect(side).toHaveCSS("padding-right", "32px");
    await expect(side).toHaveCSS("background-position", "31px 16px");

    const logoBox = (await page.locator("#logo").boundingBox())!;
    const mapBox = (await page.locator("#map-block").boundingBox())!;
    const resultsBox = (await page.locator("#center_col").boundingBox())!;
    const sideBox = (await side.boundingBox())!;

    expect(logoBox.x).toBe(logoDefault.x);
    expect(resultsBox.x).toBe(resultsDefault.x);
    // Map spans above both columns and aligns with results on the left.
    expect(Math.abs(mapBox.x - resultsBox.x)).toBeLessThanOrEqual(2);
    expect(resultsBox.y).toBeGreaterThanOrEqual(mapBox.y + mapBox.height - 2);
    // Side column sits to the right of results at the exact same vertical top (never pushed below results).
    expect(sideBox.x).toBeGreaterThanOrEqual(resultsBox.x + resultsBox.width - 2);
    expect(Math.abs(sideBox.y - resultsBox.y)).toBeLessThanOrEqual(2);

    await page.evaluate(() => {
      document.getElementById("center_col")!.insertAdjacentHTML("beforebegin", `
        <div id="late-overview" style="grid-column:2 / -1">
          <div id="eKIzJc"><h2>AI Overview</h2><p>Local plumbers commonly repair leaks and blocked drains.</p></div>
        </div>`);
    });
    const overview = page.locator("#late-overview");
    await expect(overview).toHaveAttribute("data-myspace-managed", "true");
    await expect(side).toHaveCount(0);
    expect((await page.locator("#center_col").boundingBox())!.x).toBe(resultsDefault.x);
    expect((await page.locator("#logo").boundingBox())!.x).toBe(logoDefault.x);
    expect((await overview.boundingBox())!.x).toBeGreaterThan(resultsDefault.x);

    await settings.close();
  });

  test("Related searches and Any time toolbar menus open over Google's full-width .Fgyi2e nav wrapper and render native arrows", async ({ page, context, extensionId }) => {
    const settings = await useSideColumn(page, context, extensionId);
    const toolbarUrl = "https://www.google.com/search?q=how+solar+panels+work&ie=UTF-8";
    const html = `<!doctype html><html><head><style>
      body { margin:0; font-family:Arial,sans-serif; }
      #searchform { position:relative; z-index:128; height:72px; padding:10px 0; }
      .Fgyi2e { position:relative; z-index:126; width:100%; height:54px; }
      .GG4mbd { padding-top:6px; max-width:861px; margin-left:92px; display:flex; align-items:center; gap:16px; }
      .GG4mbd a, .GG4mbd button { display:inline-flex; align-items:center; height:40px; }
      #rcnt.YNk70c { display:grid; grid-template-columns:120px repeat(20, 48px) 1fr; }
      #center_col { grid-column:2 / span 12; }
      .g { padding:16px 0; }
    </style></head><body>
      <div id="searchform" class="CvDJxb YNk70c"><a id="logo">Google</a></div>
      <div class="Fgyi2e rZj61">
        <div role="navigation" class="GG4mbd"><a id="all-tab" role="tab">All</a><button id="hdtb-tls">Tools</button></div>
      </div>
      <div id="rcnt" class="YNk70c">
        <div id="center_col"><div id="search"><div id="rso">
          <div class="MjjYud"><div class="tF2Cxc"><div class="g"><a href="https://example.com/1"><h3>Result 1</h3></a></div></div></div>
          <div class="MjjYud"><div class="tF2Cxc"><div class="g"><a href="https://example.com/2"><h3>Result 2</h3></a></div></div></div>
          <div class="MjjYud" id="vid-sec"><h2>Videos</h2><p>Solar panel video</p><a href="https://example.com/v">Watch</a></div>
        </div></div>
        <div id="botstuff"><div id="bres"><div><h2>Related searches</h2><a href="/search?q=solar+cost">solar cost</a><a href="/search?q=solar+efficiency">solar efficiency</a></div></div></div>
        </div>
      </div>
    </body></html>`;
    await page.route(toolbarUrl, (route) => route.fulfill({ contentType: "text/html", body: html }));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(toolbarUrl);

    await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");

    const relatedBtn = page.locator("#myspace-google-related button").first();
    const relatedPanel = page.locator("#myspace-google-related-panel");
    const timeBtn = page.locator("#myspace-time-filter-button");
    const timeMenu = page.locator("#myspace-time-filter-menu");

    await expect(relatedBtn).toBeVisible();
    await expect(timeBtn).toBeVisible();

    // Both buttons use Google's native top-bar arrow span + SVG
    for (const btn of [relatedBtn, timeBtn]) {
      const arrowSvg = btn.locator("span.FXBAof.M5dSnd.z1asCe svg");
      await expect(arrowSvg).toHaveAttribute("viewBox", "0 -960 960 960");
      await expect(arrowSvg.locator("path")).toHaveAttribute("d", "M480-360L280-560H680L480-360Z");
    }

    // Hover opens, click pins open (must not be blocked by .Fgyi2e z-index:126 or double-toggled by popovertarget), second click closes
    await relatedBtn.hover();
    await expect(relatedPanel).toBeVisible();
    await relatedBtn.click();
    await expect(relatedPanel).toBeVisible();
    await expect(relatedBtn).toHaveAttribute("aria-pressed", "true");
    await relatedBtn.click();
    await expect(relatedPanel).toBeHidden();

    await timeBtn.hover();
    await expect(timeMenu).toBeVisible();
    await timeBtn.click();
    await expect(timeMenu).toBeVisible();
    await timeBtn.click();
    await expect(timeMenu).toBeHidden();
    await settings.close();
  });
});
