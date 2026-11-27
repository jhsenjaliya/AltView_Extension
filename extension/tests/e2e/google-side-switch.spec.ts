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
