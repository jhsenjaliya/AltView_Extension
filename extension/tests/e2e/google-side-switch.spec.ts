import type { Page } from "@playwright/test";
import { expect, test } from "./extension-fixture";

const FIXTURE_ROOT = "http://127.0.0.1:4173/tests/fixtures";
type Side = "left" | "right";

// Every element the layout writes to, with its inline declarations and rounded box.
const snapshot = (page: Page) => page.evaluate(() => {
  const elements = Array.from(document.querySelectorAll<HTMLElement>(
    "[data-myspace-managed], [data-myspace-ai-pinned], #center_col, #rhs, #rso",
  ));
  return elements.map((element) => {
    const rect = element.getBoundingClientRect();
    return {
      element: element.id || element.className || element.tagName,
      style: Object.fromEntries(Array.from(element.style, (name) =>
        [name, `${element.style.getPropertyValue(name)} ${element.style.getPropertyPriority(name)}`])),
      box: [rect.left, rect.top, rect.width, rect.height].map(Math.round).join(","),
    };
  });
});

const cases = [
  { fixture: "google-search-solar-panels.html", layout: "flex", maximize: false },
  { fixture: "google-search-live-structure.html", layout: "grid", maximize: false },
  { fixture: "google-search-live-structure.html", layout: "grid", maximize: true },
] as const;

for (const { fixture, layout, maximize } of cases) {
  test(`switches sides in place to the layout a fresh ${layout} load produces${maximize ? " with centering" : ""}`, async ({ page, context, extensionId }) => {
    await page.setViewportSize({ width: 1657, height: 996 });
    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${extensionId}/config.html`);
    const choose = (side: Side) => settings.evaluate(async ({ side, maximize }) => {
      await chrome.storage.sync.set({ myspace_user_preferences: {
        enabled: true, siteRestructuringEnabled: true, preferencesVersion: 2, googleSearchAiOverviewSide: side,
        googleSearchExtraSections: "side", googleSearchMaximizeContentSpace: maximize,
      } });
    }, { side, maximize });
    const settle = async () => {
      await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
      await page.waitForTimeout(1200);
    };
    const freshLoad = async (side: Side) => {
      await choose(side);
      await page.goto(`${FIXTURE_ROOT}/${fixture}`);
      await settle();
      return snapshot(page);
    };
    const left = await freshLoad("left");
    const right = await freshLoad("right");
    expect(left).not.toEqual(right);

    // The page loaded on the right: record every adapter state it passes through from here on.
    await page.evaluate(() => {
      const states: string[] = [];
      (window as unknown as { __states: string[] }).__states = states;
      new MutationObserver(() => states.push(document.documentElement.dataset.myspaceAdapterState ?? "none"))
        .observe(document.documentElement, { attributes: true, attributeFilter: ["data-myspace-adapter-state"] });
    });
    await choose("left");
    await expect.poll(() => snapshot(page)).toEqual(left);
    await page.waitForTimeout(600);
    expect(await snapshot(page)).toEqual(left);
    await choose("right");
    await expect.poll(() => snapshot(page)).toEqual(right);
    // The layout stayed applied: no restore and no re-apply in between.
    expect(await page.evaluate(() => (window as unknown as { __states: string[] }).__states)).toEqual([]);
    await settings.close();
  });
}

test("keeps right-side placement anchored and adds extra gap only when maximized", async ({ page, context, extensionId }) => {
  await page.setViewportSize({ width: 1657, height: 996 });
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  const configure = (siteRestructuringEnabled: boolean, googleSearchMaximizeContentSpace: boolean) => settings.evaluate(async (preferences) => {
    await chrome.storage.sync.set({ myspace_user_preferences: {
      enabled: true, preferencesVersion: 2, googleSearchAiOverviewSide: "right",
      googleSearchExtraSections: "results", googleSearchResultDensity: "native", ...preferences,
    } });
  }, { siteRestructuringEnabled, googleSearchMaximizeContentSpace });
  const gapPadding = () => page.locator("#native-ai-pane").evaluate((pane) => parseFloat(getComputedStyle(pane).paddingLeft));
  const results = page.locator("#center_col");
  const fixture = `${FIXTURE_ROOT}/google-search-live-structure.html`;

  await configure(false, false);
  await page.goto(fixture);
  await page.evaluate(() => {
    document.documentElement.style.overflowAnchor = "none";
    const first = document.querySelector("#rso .g")!;
    for (let i = 0; i < 35; i++) {
      const result = first.cloneNode(true) as HTMLElement;
      result.id = `result-${i}`;
      first.parentElement!.append(result);
    }
    window.scrollTo(0, document.getElementById("result-10")!.offsetTop - 120);
  });
  const visibleResult = page.locator("#result-10");
  const nativeResult = (await visibleResult.boundingBox())!;
  const nativeColumn = (await results.boundingBox())!;
  expect(nativeResult.y).toBeGreaterThan(0);
  expect(nativeResult.y).toBeLessThan(400);

  await configure(true, false);
  await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
  const uncheckedResult = (await visibleResult.boundingBox())!;
  expect(uncheckedResult.x).toBeCloseTo(nativeResult.x, 0);
  expect(uncheckedResult.width).toBeCloseTo(nativeResult.width, 0);
  expect(uncheckedResult.y).toBeCloseTo(nativeResult.y, 0);
  const uncheckedPadding = await gapPadding();

  await configure(true, true);
  await expect.poll(gapPadding).toBeGreaterThanOrEqual(uncheckedPadding + 30);
  await expect.poll(async () => (await results.boundingBox())!.x).toBeCloseTo(nativeColumn.x * 0.65, 0);
  await page.setViewportSize({ width: 1240, height: 996 });
  await expect.poll(gapPadding).toBeGreaterThan(uncheckedPadding);
  expect(await gapPadding()).toBeLessThan(uncheckedPadding + 30);

  await configure(true, false);
  await expect.poll(gapPadding).toBe(uncheckedPadding);
  await expect.poll(async () => (await results.boundingBox())!.x).toBeCloseTo(nativeColumn.x, 0);
  await page.setViewportSize({ width: 1100, height: 996 });
  await expect(page.locator("#native-ai-pane")).not.toHaveAttribute("data-myspace-managed", "true");
  expect((await page.locator("#native-ai-pane").boundingBox())!.y).toBeLessThan((await results.boundingBox())!.y);
  await settings.close();
});
