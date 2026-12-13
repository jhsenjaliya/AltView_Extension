import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./extension-fixture";

const FIXTURE_ROOT = "http://127.0.0.1:4173/tests/fixtures";
const AI_FIXTURE = `${FIXTURE_ROOT}/google-search-with-ai-overview.html`;

const state = (page: Page) => page.evaluate(() => document.documentElement.dataset.myspaceAdapterState);
const expectState = (page: Page, expected: string) => expect.poll(() => state(page)).toBe(expected);

/** Rewrites a fixture before the page sees it, the way Google would ship a changed layout. */
async function rewrite(page: Page, url: string, change: (html: string) => string): Promise<void> {
  await page.route(url, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: change(await response.text()) });
  });
}

/** Breaks the applied layout from outside the transaction, then lets validation notice. */
async function injectOverlap(page: Page): Promise<void> {
  await page.addStyleTag({ content: "#rhs { transform: translateX(-520px) !important; }" });
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width + 1, height: size.height });
}

async function badgeText(context: BrowserContext, page: Page): Promise<string> {
  const [worker] = context.serviceWorkers();
  return worker!.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    return chrome.action.getBadgeText({ tabId: tab!.id });
  }, page.url());
}

const geometry = (page: Page) => page.evaluate(() => {
  const root = document.documentElement;
  const box = (selector: string) => {
    const rect = document.querySelector(selector)?.getBoundingClientRect();
    return rect && rect.width > 0 ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } : null;
  };
  return { overflow: root.scrollWidth - root.clientWidth, width: root.clientWidth, results: box("#center_col"), rail: box("#rhs") };
});

for (const fixture of [
  "google-search-with-ai-overview",
  "google-search-solar-panels",
  "google-search-knowledge-ai-answer",
]) {
  test(`${fixture}: stays applied without overlap or sideways scrolling at desktop and zoomed widths`, async ({ page }) => {
    test.setTimeout(90_000);
    // 1920px at 100%, 125% and 150% zoom is 1920, 1536 and 1280 CSS pixels.
    for (const width of [1920, 1536, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${FIXTURE_ROOT}/${fixture}.html`);
      await expectState(page, "transformed");
      // Longer than the settling window: a late validation pass must not latch a good layout.
      await page.waitForTimeout(1800);
      expect(await state(page), `${width}px`).toBe("transformed");
      const measured = await geometry(page);
      expect(measured.overflow, `${width}px sideways scroll`).toBeLessThanOrEqual(2);
      if (measured.results && measured.rail) {
        const overlapX = Math.min(measured.results.right, measured.rail.right) - Math.max(measured.results.left, measured.rail.left);
        const overlapY = Math.min(measured.results.bottom, measured.rail.bottom) - Math.max(measured.results.top, measured.rail.top);
        expect(overlapX <= 2 || overlapY <= 2, `${width}px pane overlap`).toBe(true);
        expect(measured.rail.right, `${width}px rail inside viewport`).toBeLessThanOrEqual(measured.width + 2);
      }
    }
  });

  // Results stay where Google puts them, so at 175% zoom (~1100 CSS pixels) the rail beside them
  // would be too narrow to read: the page keeps Google's own layout, without latching a failure.
  test(`${fixture}: keeps Google's own layout when the rail would be too narrow`, async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.goto(`${FIXTURE_ROOT}/${fixture}.html`);
    await page.waitForTimeout(2500);
    expect(await state(page)).toBeUndefined();
    await expect(page.locator("[data-myspace-managed]")).toHaveCount(0);
    expect((await geometry(page)).overflow).toBeLessThanOrEqual(2);

    // Widening the window gives the rail room again.
    await page.setViewportSize({ width: 1280, height: 900 });
    await expectState(page, "transformed");
  });
}

for (const fixture of ["google-search-custom-answers", "google-search-ai-related", "google-search-standard-no-ai", "google-search-live-structure"]) {
  test(`${fixture}: never latches on a supported page`, async ({ page }) => {
    for (const width of [1920, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${FIXTURE_ROOT}/${fixture}.html`);
      await page.waitForTimeout(2500);
      expect(["disabled", "restoration-incomplete"]).not.toContain(await state(page));
      expect((await geometry(page)).overflow).toBeLessThanOrEqual(2);
    }
  });
}

test("restores once, disables the page and badges the tab when the columns overlap after placement", async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(AI_FIXTURE);
  await expectState(page, "transformed");
  await expect(page.locator("#ai-overview-block[data-myspace-ai-pinned]")).toBeVisible();
  expect(await badgeText(context, page)).not.toBe("!");

  await injectOverlap(page);
  await expectState(page, "disabled");

  // Native placement, native sidebar, no extension styling or controls left behind.
  await expect(page.locator("#center_col > #ai-overview-block")).toBeVisible();
  await expect(page.locator("#rhs-knowledge-panel")).toBeVisible();
  await expect(page.locator("[data-myspace-managed]")).toHaveCount(0);
  await expect(page.locator("#myspace-google-search-options")).toHaveCount(0);
  expect(await page.evaluate(() => ["rcnt", "center_col", "rhs", "ai-overview-block"].map((id) => document.getElementById(id)!.getAttribute("style")))).toEqual([null, null, null, null]);
  await expect.poll(() => badgeText(context, page)).toBe("!");

  // No retry: not after mutations, a timer, a resize, or a same-document navigation.
  await page.evaluate(() => {
    document.getElementById("rso")!.insertAdjacentHTML("beforeend", '<div class="g">Late result</div>');
    history.pushState(null, "", `${location.pathname}?q=another`);
  });
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.waitForTimeout(2500);
  expect(await state(page)).toBe("disabled");
  await expect(page.locator("#center_col > #ai-overview-block")).toBeVisible();
  // The generic assistant is not injected as a substitute.
  await expect(page.locator("#myspace-assist-host")).toHaveCount(0);

  // A new document starts a new evaluation and clears the badge.
  await page.goto(AI_FIXTURE);
  await expectState(page, "transformed");
  await expect.poll(() => badgeText(context, page)).not.toBe("!");
});

test("rolls back while the user is typing and keeps the field, its value and focus", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-solar-panels.html`);
  await expectState(page, "transformed");
  await expect(page.locator("[data-myspace-ai-pinned] #solar-show-more")).toHaveAttribute("aria-expanded", "true");
  const followUp = page.locator('#Odp5De .lACQkd input[placeholder="Ask anything"]');
  await expect(followUp).toBeVisible();
  await followUp.fill("how efficient are they in winter");
  await expect(followUp).toBeFocused();

  await injectOverlap(page);
  await expectState(page, "disabled");
  await expect(followUp).toHaveValue("how efficient are they in winter");
  await expect(followUp).toBeFocused();
  await page.keyboard.type("?");
  await expect(followUp).toHaveValue("how efficient are they in winter?");
});

test("leaves the page native when two components could be the AI Overview", async ({ page }) => {
  await rewrite(page, AI_FIXTURE, (html) => html.replace(
    '<div id="search">',
    '<div id="second-answer" data-attrid="AIOverview"><p>A second generated answer about how plants make food from light.</p></div><div id="search">',
  ));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(AI_FIXTURE);
  await page.waitForTimeout(2500);
  expect(await state(page)).toBeUndefined();
  await expect(page.locator("#center_col > #ai-overview-block")).toBeVisible();
  await expect(page.locator("#center_col > #second-answer")).toBeVisible();
  await expect(page.locator("#rhs-knowledge-panel")).toBeVisible();
  await expect(page.locator("[data-myspace-managed]")).toHaveCount(0);
  expect(await page.evaluate(() => document.querySelectorAll("#rcnt [style*='important']").length)).toBe(0);
});

test("still qualifies through its label when Google renames every id and class", async ({ page }) => {
  await rewrite(page, AI_FIXTURE, (html) => html
    .replace('id="ai-overview-block" class="ai-overview-container"', 'id="xQ9" class="zz1"'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(AI_FIXTURE);
  await expectState(page, "transformed");
  await expect(page.locator("#xQ9[data-myspace-ai-pinned]")).toBeVisible();
  await page.waitForTimeout(1800);
  expect(await state(page)).toBe("transformed");
});

test("does not treat a large summary without an identity signal as an AI Overview", async ({ page }) => {
  await rewrite(page, AI_FIXTURE, (html) => html
    .replace('id="ai-overview-block" class="ai-overview-container"', 'id="xQ9" class="zz1"')
    .replace("<h2>AI Overview</h2>", "<h2>Summary</h2>"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(AI_FIXTURE);
  await page.waitForTimeout(2500);
  await expect(page.locator("#center_col > #xQ9")).toBeVisible();
  await expect(page.locator("#xQ9[data-myspace-ai-pinned]")).toHaveCount(0);
  await expect(page.locator("#rhs-knowledge-panel")).toBeVisible();
});

test("dispatches one synthetic click to expand the overview and nothing else", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { synthetic: string[] }).synthetic = [];
    for (const type of ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "keydown", "input"]) {
      document.addEventListener(type, (event) => {
        if (!event.isTrusted) (window as unknown as { synthetic: string[] }).synthetic.push(type);
      }, true);
    }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-solar-panels.html`);
  await expectState(page, "transformed");
  await page.waitForTimeout(2500);
  await injectOverlap(page);
  await expectState(page, "disabled");
  expect(await page.evaluate(() => (window as unknown as { synthetic: string[] }).synthetic)).toEqual(["click"]);
  await expect(page.locator("#solar-show-more")).toHaveAttribute("aria-expanded", "true");
});

test("dispatches no synthetic interaction on a page it declines", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { synthetic: string[] }).synthetic = [];
    for (const type of ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "keydown", "input"]) {
      document.addEventListener(type, (event) => {
        if (!event.isTrusted) (window as unknown as { synthetic: string[] }).synthetic.push(type);
      }, true);
    }
  });
  // Below the two-column minimum the layout is not applied, so the overview stays native.
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/google-search-solar-panels.html`);
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => (window as unknown as { synthetic: string[] }).synthetic)).toEqual([]);
  await expect(page.locator("#solar-show-more")).toHaveAttribute("aria-expanded", "false");
});

test("a window that narrows and widens again is a planned restore, not a failure", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(AI_FIXTURE);
  await expectState(page, "transformed");
  await page.setViewportSize({ width: 900, height: 900 });
  await expectState(page, "restored");
  await expect(page.locator("#center_col > #ai-overview-block")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectState(page, "transformed");
  await expect(page.locator("#ai-overview-block[data-myspace-ai-pinned]")).toBeVisible();
});

test("an answer that grows after placement stays applied", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(AI_FIXTURE);
  await expectState(page, "transformed");
  await page.evaluate(() => {
    const body = document.querySelector("#ai-overview-block .ai-overview-body")!;
    for (let index = 0; index < 12; index += 1) {
      body.insertAdjacentHTML("beforeend", `<p>Streamed paragraph ${index} with more explanation of the light reactions.</p>`);
    }
  });
  await page.waitForTimeout(1800);
  expect(await state(page)).toBe("transformed");
});
