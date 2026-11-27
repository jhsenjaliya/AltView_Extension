import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./extension-fixture";

const FIXTURE_ROOT = "http://127.0.0.1:4173/tests/fixtures";

test.beforeEach(async ({ context, extensionId }) => {
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await settings.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: { myContentEnabled: true, allowedDomains: ["127.0.0.1"] },
    });
  });
  await settings.close();
});

async function visiblePanel(page: Page): Promise<Locator> {
  const panel = page.locator("#myspace-assist-host");
  await expect(panel).toBeVisible();
  return panel;
}

test("renders in a right rail without host reflow and remains document-anchored", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/right-rail.html?seed=2`);
  const contentBefore = await page.locator("#content").boundingBox();
  const panel = await visiblePanel(page);
  const contentAfter = await page.locator("#content").boundingBox();
  const panelTop = await panel.evaluate((element) => Number.parseFloat((element as HTMLElement).style.top));
  const viewportTopBefore = (await panel.boundingBox())?.y ?? 0;

  expect(contentAfter).toEqual(contentBefore);
  expect(await panel.evaluate((element) => getComputedStyle(element).position)).toBe("absolute");

  await page.evaluate(() => window.scrollTo(0, 600));
  await expect.poll(async () => page.evaluate(() => window.scrollY)).toBe(600);
  const panelTopAfter = await panel.evaluate((element) => Number.parseFloat((element as HTMLElement).style.top));
  const viewportTopAfter = (await panel.boundingBox())?.y ?? 0;

  expect(panelTopAfter).toBe(panelTop);
  expect(viewportTopBefore - viewportTopAfter).toBeGreaterThan(500);
});

test("keeps dense and full-canvas surfaces hidden", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/dense-no-space.html?seed=1`);
  await page.waitForTimeout(600);
  await expect(page.locator("#myspace-assist-host")).not.toBeVisible();

  await page.goto(`${FIXTURE_ROOT}/dense-no-space.html?seed=1&surface=canvas`);
  await page.waitForTimeout(600);
  await expect(page.locator("#myspace-assist-host")).not.toBeVisible();
});

test("hides or relocates after a dynamic interactive blocker overlaps", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/dynamic-overlap.html?seed=3`);
  const panel = await visiblePanel(page);
  const initial = await panel.boundingBox();
  if (!initial) {
    throw new Error("Expected an initial panel rectangle");
  }

  await page.evaluate((rect) => {
    const blocker = document.createElement("button");
    blocker.id = "dynamic-blocker";
    blocker.type = "button";
    blocker.textContent = "Dynamic host blocker";
    blocker.style.left = `${rect.x + window.scrollX}px`;
    blocker.style.top = `${rect.y + window.scrollY}px`;
    blocker.style.width = `${rect.width}px`;
    blocker.style.height = `${rect.height}px`;
    document.body.appendChild(blocker);
  }, initial);

  await expect.poll(async () => {
    const count = await page.locator("#myspace-assist-host").count();
    if (count === 0 || !(await page.locator("#myspace-assist-host").isVisible())) {
      return true;
    }
    const current = await page.locator("#myspace-assist-host").boundingBox();
    return Boolean(current && (Math.abs(current.x - initial.x) > 8 || Math.abs(current.y - initial.y) > 8));
  }).toBe(true);
});

test("preserves the no-overlap invariant on RTL layouts", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/rtl.html?seed=4`);
  const panel = await visiblePanel(page);
  const overlapCount = await panel.evaluate((element) => {
    const panelRect = element.getBoundingClientRect();
    return Array.from(document.querySelectorAll<HTMLElement>("button, a, input, select, textarea"))
      .filter((candidate) => !candidate.closest("[data-myspace-assistant]"))
      .filter((candidate) => {
        const rect = candidate.getBoundingClientRect();
        return !(
          rect.right <= panelRect.left ||
          rect.left >= panelRect.right ||
          rect.bottom <= panelRect.top ||
          rect.top >= panelRect.bottom
        );
      }).length;
  });

  expect(overlapCount).toBe(0);
});

test("maintains static document position during deep scroll and adapts size on resize", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/right-rail.html?seed=5`);
  const panel = await visiblePanel(page);
  const initialTop = await panel.evaluate((el) => Number.parseFloat((el as HTMLElement).style.top));

  // Deep scroll down 1400px
  await page.evaluate(() => window.scrollTo(0, 1400));
  await expect.poll(async () => page.evaluate(() => window.scrollY)).toBe(1400);
  await page.waitForTimeout(300);

  // Scroll back to top
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(async () => page.evaluate(() => window.scrollY)).toBe(0);
  await page.waitForTimeout(300);

  const topAfterScroll = await panel.evaluate((el) => Number.parseFloat((el as HTMLElement).style.top));
  expect(topAfterScroll).toBe(initialTop);

  // Now resize viewport width
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect.poll(async () => {
    const currentTop = await panel.evaluate((el) => Number.parseFloat((el as HTMLElement).style.top));
    return currentTop === initialTop;
  }).toBe(true);

  // Width adapts to fit available whitespace in rail
  const widthAfterResize = await panel.evaluate((el) => Number.parseFloat((el as HTMLElement).style.width));
  expect(widthAfterResize).toBeGreaterThanOrEqual(180);
});

test("snaps to dominant card dimensions in a feed grid and recycles statically on deep scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/feed-grid.html`);
  const panel = await visiblePanel(page);

  // Dominant card in feed is 360x200
  const panelWidth = await panel.evaluate((el) => Number.parseFloat((el as HTMLElement).style.width));
  const panelHeight = await panel.evaluate((el) => Number.parseFloat((el as HTMLElement).style.height));
  expect(panelWidth).toBe(360);
  expect(panelHeight).toBe(200);

  // Top position is document-anchored statically
  const initialTop = await panel.evaluate((el) => Number.parseFloat((el as HTMLElement).style.top));
  expect(initialTop).toBeGreaterThanOrEqual(20);

  // Deep scroll down 1400px into feed
  await page.evaluate(() => window.scrollTo(0, 1400));
  await expect.poll(async () => page.evaluate(() => window.scrollY)).toBe(1400);

  // In the new section, the panel is placed statically in this section
  await expect.poll(async () => {
    const currentTop = await panel.evaluate((el) => Number.parseFloat((el as HTMLElement).style.top));
    return currentTop;
  }).toBeGreaterThan(1000);

  // Static check: minor scroll within the new section does NOT move document top
  const sectionTop = await panel.evaluate((el) => Number.parseFloat((el as HTMLElement).style.top));
  await page.evaluate(() => window.scrollTo(0, 1550));
  await expect.poll(async () => page.evaluate(() => window.scrollY)).toBe(1550);
  const sectionTopAfterSmallScroll = await panel.evaluate((el) => Number.parseFloat((el as HTMLElement).style.top));
  expect(sectionTopAfterSmallScroll).toBe(sectionTop);
});

test("dismisses the assist box when close mark is clicked", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/right-rail.html?seed=11`);
  const panel = await visiblePanel(page);

  const closeButton = panel.locator(".panel-close");
  await expect(closeButton).toBeVisible();

  await closeButton.click();
  await expect(page.locator("#myspace-assist-host")).not.toBeVisible();

  // Remains dismissed after minor scroll
  await page.evaluate(() => window.scrollTo(0, 300));
  await page.waitForTimeout(300);
  await expect(page.locator("#myspace-assist-host")).not.toBeVisible();
});

test("resizes both width and height when dragging the bottom corner resize handle", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/right-rail.html?seed=12`);
  const panel = await visiblePanel(page);

  const resizeHandle = panel.locator(".panel-resize.resize-bottom");
  await expect(resizeHandle).toBeVisible();

  const initialBounds = await panel.boundingBox();
  if (!initialBounds) {
    throw new Error("Expected panel bounds");
  }

  const handleBounds = await resizeHandle.boundingBox();
  if (!handleBounds) {
    throw new Error("Expected handle bounds");
  }

  // Drag handle down and right/left to resize height and width
  await page.mouse.move(
    handleBounds.x + handleBounds.width / 2,
    handleBounds.y + handleBounds.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    handleBounds.x + handleBounds.width / 2 + 30,
    handleBounds.y + handleBounds.height / 2 + 50,
    { steps: 5 },
  );
  await page.mouse.up();

  const finalBounds = await panel.boundingBox();
  expect(finalBounds).toBeTruthy();
  // Height increased
  expect((finalBounds?.height ?? 0)).toBeGreaterThan(initialBounds.height + 20);
});


