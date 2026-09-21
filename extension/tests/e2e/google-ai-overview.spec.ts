import path from "node:path";
import { expect, test } from "./extension-fixture";

const FIXTURE_ROOT = "http://127.0.0.1:4173/tests/fixtures";

test("restructures Google Search: keeps AI Overview on left and relocates search results to right rail", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-with-ai-overview.html`);

  // Wait for the adapter to execute and set state to transformed
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  // 1. Verify AI Overview remains inside #center_col on the left
  const aiOverviewInCenter = page.locator("#center_col #ai-overview-block");
  await expect(aiOverviewInCenter).toBeVisible();

  // 2. Verify #search has relocated to #rhs on the right
  const searchInRhs = page.locator("#rhs #search");
  await expect(searchInRhs).toBeVisible();

  // 3. Verify existing conflicting right-side divs are hidden
  const kp = page.locator("#rhs-knowledge-panel");
  const ad = page.locator("#rhs-ad-box");
  await expect(kp).toBeHidden();
  await expect(ad).toBeHidden();

  // 4. Verify native "Show more" was triggered and expanded content is visible
  const expandedContent = page.locator("#expanded-details");
  await expect(expandedContent).toHaveClass(/is-open/);
  await expect(expandedContent).toBeVisible();

  // 5. Verify source cards in AI Overview widget remain visible and interactive
  const sourceCards = aiOverviewInCenter.locator(".source-card");
  await expect(sourceCards).toHaveCount(3);

  // 6. Verify generic whitespace panel was suppressed (CAP-8)
  const genericPanel = page.locator("#myspace-assist-host");
  await expect(genericPanel).toHaveCount(0);

  // 7. Capture UI screenshot for visual verification
  const screenshotPath = path.resolve(process.cwd(), "test-results/google-search-restructured.png");
  await page.screenshot({ path: screenshotPath, fullPage: true });

  // 8. Verify layout coordinates: AI Overview on the left, #search on the right
  const searchBox = await searchInRhs.boundingBox();
  const overviewBox = await aiOverviewInCenter.boundingBox();

  expect(searchBox).toBeTruthy();
  expect(overviewBox).toBeTruthy();
  if (searchBox && overviewBox) {
    // Overview should be horizontally to the left of #search
    expect(overviewBox.x).toBeLessThan(searchBox.x);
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

  // 1. Verify production overview (#Odp5De) remains inside #center_col on the left
  const aiOverviewInCenter = page.locator("#center_col #Odp5De");
  await expect(aiOverviewInCenter).toBeVisible();

  // 2. Verify #search has relocated to #rhs on the right
  const searchInRhs = page.locator("#rhs #search");
  await expect(searchInRhs).toBeVisible();

  // 3. Verify existing conflicting right-side divs are hidden
  const kp = page.locator("#rhs-knowledge-panel");
  const ad = page.locator("#rhs-ad-box");
  await expect(kp).toBeHidden();
  await expect(ad).toBeHidden();

  // 4. Verify production toggle was clicked and expanded content is visible
  const expandedContent = page.locator("#solar-more-details");
  await expect(expandedContent).toHaveClass(/is-open/);
  await expect(expandedContent).toBeVisible();

  // 5. Verify source chips in AI Overview remain visible
  const sourceCards = aiOverviewInCenter.locator(".source-chip");
  await expect(sourceCards).toHaveCount(3);

  // 6. Capture UI screenshot for visual verification
  const screenshotPath = path.resolve(process.cwd(), "test-results/google-solar-panels-restructured.png");
  await page.screenshot({ path: screenshotPath, fullPage: true });

  // 7. Verify layout coordinates: AI Overview on the left, #search on the right
  const searchBox = await searchInRhs.boundingBox();
  const overviewBox = await aiOverviewInCenter.boundingBox();

  expect(searchBox).toBeTruthy();
  expect(overviewBox).toBeTruthy();
  if (searchBox && overviewBox) {
    // Overview should be horizontally to the left of #search
    expect(overviewBox.x).toBeLessThan(searchBox.x);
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

  const aiInCenter = page.locator("#center_col #Odp5De");
  await expect(aiInCenter).toBeVisible();

  const searchInRhs = page.locator("#rhs #search");
  await expect(searchInRhs).toBeVisible();

  // Verify layout coordinates: AI Overview on the left, #search on the right
  const searchBox = await searchInRhs.boundingBox();
  const overviewBox = await aiInCenter.boundingBox();

  expect(searchBox).toBeTruthy();
  expect(overviewBox).toBeTruthy();
  if (searchBox && overviewBox) {
    expect(overviewBox.x).toBeLessThan(searchBox.x);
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

  await expect(page.locator("#center_col #ai-overview-block")).toBeVisible();
  await expect(page.locator("#rhs #search")).toBeVisible();

  await configPage.close();
});

test("restructures Google Search AI Mode (udm=50): chat stream on left and cached search results on right", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  // 1. Visit standard search page first to seed cache
  await page.goto(`${FIXTURE_ROOT}/google-search-with-ai-overview.html`);
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  // 2. Navigate to AI Mode fixture (simulating Google's transition)
  await page.goto(`${FIXTURE_ROOT}/google-search-ai-mode.html`);

  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  // 3. Verify AI Chat feed remains on left in #center_col
  const aiChatInCenter = page.locator("#center_col #ai-chat-root");
  await expect(aiChatInCenter).toBeVisible();

  // 4. Verify right rail (#rhs) is created and contains cached search results
  const cachedSearchInRhs = page.locator("#rhs #myspace-cached-search");
  await expect(cachedSearchInRhs).toBeVisible();
  await expect(cachedSearchInRhs).toContainText("Web Search Results");
  await expect(cachedSearchInRhs).toContainText("how does photosynthesis work");

  // 5. Verify follow-up search link is present
  const searchWebBtn = cachedSearchInRhs.locator(".myspace-web-search-btn");
  await expect(searchWebBtn).toBeVisible();
  await expect(searchWebBtn).toContainText("Search web for");

  // 6. Verify layout coordinates: Chat on left, cached search on right
  const chatBox = await aiChatInCenter.boundingBox();
  const cachedBox = await cachedSearchInRhs.boundingBox();
  expect(chatBox).toBeTruthy();
  expect(cachedBox).toBeTruthy();
  if (chatBox && cachedBox) {
    expect(chatBox.x).toBeLessThan(cachedBox.x);
  }
});
