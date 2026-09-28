import path from "node:path";
import { chromium } from "@playwright/test";
import { expect, test } from "./extension-fixture";

const EXTENSION_PATH = path.resolve(process.cwd(), "dist");

const FIXTURE_ROOT = "http://127.0.0.1:4173/tests/fixtures";

test("restructures Google Search: moves AI Overview to right rail and keeps search results on left", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-with-ai-overview.html`);

  // Wait for the adapter to execute and set state to transformed
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  // 1. Verify AI Overview has relocated to #rhs on the right rail
  const aiOverviewInRhs = page.locator("#rhs #ai-overview-block");
  await expect(aiOverviewInRhs).toBeVisible();

  // 2. Verify #search remains inside #center_col on the left
  const searchInCenter = page.locator("#center_col #search");
  await expect(searchInCenter).toBeVisible();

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
  const sourceCards = aiOverviewInRhs.locator(".source-card");
  await expect(sourceCards).toHaveCount(3);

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

  // 1. Verify production overview (#Odp5De) has relocated to #rhs on the right rail
  const aiOverviewInRhs = page.locator("#rhs #Odp5De");
  await expect(aiOverviewInRhs).toBeVisible();

  // 2. Verify #search remains inside #center_col on the left
  const searchInCenter = page.locator("#center_col #search");
  await expect(searchInCenter).toBeVisible();

  // 3. Verify existing conflicting right-side divs are hidden
  const kp = page.locator("#rhs-knowledge-panel");
  const ad = page.locator("#rhs-ad-box");
  await expect(kp).toBeHidden();
  await expect(ad).toBeHidden();

  // 4. Verify production toggle was clicked and expanded content is visible
  const expandedContent = page.locator("#solar-more-details");
  await expect(expandedContent).toHaveClass(/is-open/);
  await expect(expandedContent).toBeVisible();

  // Verify three-dot options menu was strictly ignored and popup is not open
  const exportPopup = page.locator("#export-popup");
  await expect(exportPopup).toBeHidden();

  // 5. Verify source chips in AI Overview remain visible
  const sourceCards = aiOverviewInRhs.locator(".source-chip");
  await expect(sourceCards).toHaveCount(3);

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

  const aiInRhs = page.locator("#rhs #Odp5De");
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

  await expect(page.locator("#rhs #ai-overview-block")).toBeVisible();
  await expect(page.locator("#center_col #search")).toBeVisible();

  await configPage.close();
});

test("tolerates streaming text growth without premature exit and clicks live expand button when attached", async ({ page }) => {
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

  // Verify expand button is detected and clicked
  const expandedDetails = page.locator("#stream-expanded-content");
  await expect(expandedDetails).toHaveClass(/is-open/, { timeout: 8000 });
  await expect(expandedDetails).toBeVisible();

  // Verify 3-dot options menu was NEVER clicked
  const exportPopup = page.locator("#export-popup-stream-test");
  await expect(exportPopup).toBeHidden();

  // Verify expander button state
  const btn = page.locator("#dynamic-stream-show-more");
  await expect(btn).toHaveAttribute("aria-expanded", "true");
});

test("expands AI Overview natively and keeps Google's \"Ask anything\" follow-up visible in the right rail", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-solar-panels.html`);

  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  // 1. Content is expanded in #rhs
  const content = page.locator("#rhs #Odp5De .h7Tj7e");
  await expect(content).toBeVisible();

  // 2. Google's own handler expanded the overview and hid its expand button
  const showMoreBtn = page.locator("#rhs #solar-show-more");
  await expect(showMoreBtn).toHaveAttribute("aria-expanded", "true");
  await expect(showMoreBtn).toBeHidden();

  // 3. Google's asynchronously mounted "Ask anything" follow-up is visible and usable in the rail
  const askAnything = page.locator('#rhs #Odp5De .lACQkd input[placeholder="Ask anything"]');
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

  // 1. The AI answer (no visible "AI Overview" title) moved out of #rso into the right rail,
  //    together with its knowledge card's entity header and pictures
  const answerInRhs = page.locator("#rhs #eKIzJc");
  await expect(answerInRhs).toBeVisible();
  await expect(page.locator("#rso #eKIzJc")).toHaveCount(0);
  await expect(page.locator("#rhs #entity-header")).toBeVisible();

  // 2. Organic results stay in the left column; the conflicting knowledge panel is cleared
  await expect(page.locator("#center_col #rso .g").first()).toBeVisible();
  await expect(page.locator("#rhs-knowledge-panel")).toBeHidden();

  // 3. Google's own handler expanded it and revealed the pre-rendered "Ask anything" box in the rail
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
    await expect(page.locator("#rhs #Odp5De")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dataset.myspaceAdapterState)).toBe("transformed");
  } finally {
    await context.close();
  }
});

test("moves custom answers to the right rail when the page has no AI Overview, keeping them interactive", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-custom-answers.html`);

  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState), {
      timeout: 8000,
    })
    .toBe("transformed");

  // 1. Custom answers moved into a rail the adapter created (the page has no #rhs), in page order
  await expect
    .poll(async () =>
      page.evaluate(() => Array.from(document.getElementById("rhs")?.children ?? []).map((el) => el.id)),
    )
    .toEqual(["weather-block", "paa-block"]);

  // 2. Standard web results stay in the left column
  await expect(page.locator("#center_col #rso .tF2Cxc")).toHaveCount(3);

  // 3. Moved modules keep working: Google's delegated handlers still reach them in the rail
  const answer = page.locator("#paa-answer-1");
  await expect(answer).toBeHidden();
  await page.locator("#rhs #paa-question-1").click();
  await expect(answer).toBeVisible();

  // 4. Layout: web results left, custom answers right
  const webBox = await page.locator("#center_col #rso .tF2Cxc").first().boundingBox();
  const weatherBox = await page.locator("#rhs #weather-block").boundingBox();
  expect(webBox && weatherBox && webBox.x < weatherBox.x).toBe(true);

  await page.screenshot({
    path: path.resolve(process.cwd(), "test-results/google-custom-answers.png"),
    fullPage: true,
  });
});
