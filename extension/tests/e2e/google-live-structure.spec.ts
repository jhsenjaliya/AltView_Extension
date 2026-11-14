import { readFileSync } from "node:fs";
import { expect, test } from "./extension-fixture";

for (const side of ["left", "right"] as const) {
  test(`keeps Google's complete AI component on the saved ${side} side through a transparent wrapper`, async ({ page, context, extensionId }) => {
    await page.setViewportSize({ width: 1657, height: 996 });
    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${extensionId}/config.html`);
    const enable = (enabled: boolean) => settings.evaluate(async ({ enabled, side }) => {
      await chrome.storage.sync.set({ myspace_user_preferences: {
        enabled, siteRestructuringEnabled: true, googleSearchAiOverviewSide: side, googleSearchExtraSections: "edge",
      } });
    }, { enabled, side });
    await enable(true);
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        document.querySelector("#native-questions button")?.addEventListener("click", (event) => {
          (event.currentTarget as HTMLElement).setAttribute("aria-expanded", "true");
        });
      });
    });
    const url = "http://127.0.0.1:4173/tests/fixtures/google-search-live-structure.html";
    await page.route(url, (route) => route.fulfill({ contentType: "text/html", body: readFileSync("tests/fixtures/google-search-live-structure.html", "utf8") }));
    await page.goto(url);
    await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
    const pane = page.locator("#native-ai-pane");
    await expect(pane.locator("#eKIzJc .lACQkd textarea")).toBeVisible();
    await expect(page.locator("#source-cards")).toBeHidden();
    await expect(page.locator(".myspace-ai-rail")).toHaveCount(0);
    const answer = (await page.locator("#native-answer").boundingBox())!;
    const followUp = (await page.locator(".lACQkd textarea").boundingBox())!;
    expect(followUp.y).toBeGreaterThanOrEqual(answer.y + answer.height);
    const ai = (await pane.boundingBox())!;
    const results = (await page.locator("#rso .g").boundingBox())!;
    expect(side === "left" ? ai.x + ai.width : results.x + results.width).toBeLessThanOrEqual(side === "left" ? results.x : ai.x);
    expect(await page.locator("#rcnt").evaluate((node) => parseFloat(getComputedStyle(node).gridTemplateColumns))).toBeLessThan(278);
    const trigger = page.locator("#myspace-google-paa > button");
    await expect(trigger).toBeVisible();
    const tools = (await page.locator("#hdtb-tls").boundingBox())!;
    const toolbar = (await page.locator("#myspace-google-search-options").boundingBox())!;
    expect(toolbar.x).toBeGreaterThanOrEqual(tools.x + tools.width);
    await trigger.click();
    const question = page.locator("#myspace-google-paa-panel #native-questions button");
    await expect(question).toBeVisible();
    await question.click();
    await expect(question).toHaveAttribute("aria-expanded", "true");
    await enable(false);
    await expect(page.locator("#myspace-google-search-options")).toHaveCount(0);
    await expect(page.locator("#rso > #native-questions")).toBeVisible();
    await expect(page.locator("#source-cards")).toBeVisible();
    expect(await page.locator("#source-cards").getAttribute("style")).toBeNull();
    await expect(page.locator("#transparent-wrapper > #native-ai-pane #eKIzJc")).toBeVisible();
    await settings.close();
  });
}

for (const side of ["left", "right"] as const) {
  test(`stacks Questions below Google's live AI component on the ${side}`, async ({ page, context, extensionId }) => {
    await page.setViewportSize({ width: 1657, height: 996 });
    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${extensionId}/config.html`);
    const enable = (enabled: boolean) => settings.evaluate(async ({ enabled, side }) => {
      await chrome.storage.sync.set({ myspace_user_preferences: {
        enabled, siteRestructuringEnabled: true, googleSearchAiOverviewSide: side, googleSearchExtraSections: "side",
      } });
    }, { enabled, side });
    await enable(true);
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        document.querySelector("#native-questions button")?.addEventListener("click", (event) => {
          (event.currentTarget as HTMLElement).setAttribute("aria-expanded", "true");
        });
      });
    });
    const url = "http://127.0.0.1:4173/tests/fixtures/google-search-live-structure.html";
    await page.route(url, (route) => route.fulfill({ contentType: "text/html", body: readFileSync("tests/fixtures/google-search-live-structure.html", "utf8") }));
    await page.goto(url);
    await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
    const questions = page.locator("#native-ai-pane > #native-questions");
    await expect(questions).toBeVisible();
    const answer = (await page.locator("#eKIzJc").boundingBox())!;
    const box = (await questions.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(answer.y + answer.height);
    const pane = (await page.locator("#native-ai-pane").boundingBox())!;
    const results = (await page.locator("#rso .g").boundingBox())!;
    expect(side === "left" ? pane.x + pane.width : results.x + results.width).toBeLessThanOrEqual(side === "left" ? results.x : pane.x);
    await expect(page.locator("#myspace-google-paa")).toHaveCount(0);
    await questions.locator("button").click();
    await expect(questions.locator("button")).toHaveAttribute("aria-expanded", "true");
    await enable(false);
    await expect(page.locator("#rso > #native-questions")).toBeVisible();
    await settings.close();
  });
}
