import type { Page } from "@playwright/test";
import { expect, test } from "../e2e/extension-fixture";

// Opt-in: contacts the real google.com. Run with
//   MYVIEW_LIVE_GOOGLE=1 [MYVIEW_HEADED=1] npx playwright test -c playwright.live.config.ts google-ask-anything
// Verifies the AI Overview "Ask anything" follow-up hands off to AI Mode with the extension active,
// against the same flow with the extension off (Google's native behavior) as the control.
test.skip(process.env.MYVIEW_LIVE_GOOGLE !== "1", "Opt-in live Google verification");

const QUERY = process.env.MYVIEW_ASK_ANYTHING_QUERY || "pitch vc";
const QUESTION = "what should a seed pitch deck include";

/** Whether a rendered element containing the submitted question is on screen. */
const questionRendered = (page: Page) => page.evaluate((question) => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node.textContent || "").toLowerCase().includes(question)) continue;
    const element = node.parentElement;
    if (!element || element.closest("textarea, input, [contenteditable='true']")) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0 && element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
      return true;
    }
  }
  return false;
}, QUESTION);

for (const enabled of [false, true]) {
  test(`live Google: Ask anything opens AI Mode with the extension ${enabled ? "on" : "off (control)"}`, async ({ page, context, extensionId }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1666, height: 996 });
    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${extensionId}/config.html`);
    await settings.evaluate(async (value) => {
      await chrome.storage.sync.set({ myspace_user_preferences: {
        enabled: value, siteRestructuringEnabled: value, preferencesVersion: 2,
        googleSearchAiOverviewSide: "right", googleSearchExtraSections: "side",
        domainSettings: { "google.com": { alternateViewEnabled: value, contentBoxesEnabled: false } },
      } });
    }, enabled);
    await settings.close();
    const evidence = async (name: string) => {
      await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
    };

    const url = new URL("https://www.google.com/search");
    url.searchParams.set("q", QUERY);
    url.searchParams.set("hl", "en");
    await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 25_000 });
    if (/consent[.]google|\/sorry\//.test(page.url()) ||
      /before you continue to google|unusual traffic|not a robot/i.test(await page.locator("body").innerText())) {
      await evidence("blocked");
      test.skip(true, "Consent or challenge page: run manually in a normal browser");
    }

    if (enabled) {
      await expect(page.locator("html"), "the extension should lay out the AI Overview")
        .toHaveAttribute("data-myspace-adapter-state", "transformed", { timeout: 20_000 });
    }
    const askAnything = page.locator('textarea[aria-label="Ask anything" i], textarea.ITIRGe').first();
    try {
      await askAnything.waitFor({ state: "visible", timeout: 20_000 });
    } catch {
      await evidence("no-ask-anything");
      test.skip(true, "Google did not show an AI Overview with Ask anything for this query right now");
    }
    await evidence("before-submit");

    await askAnything.click();
    await askAnything.fill(QUESTION);
    await askAnything.press("Enter");

    await expect.poll(() => new URL(page.url()).searchParams.get("udm"), { timeout: 20_000 }).toBe("50");
    await expect.poll(() => questionRendered(page), {
      timeout: 30_000, message: "AI Mode should render the submitted question on screen",
    }).toBe(true);
    // AI Mode's own follow-up input must be usable.
    await expect(page.locator('textarea[aria-label="Ask anything" i], textarea.ITIRGe').first()).toBeVisible();
    // The extension stands down on AI Mode and leaves no layout behind.
    await expect(page.locator("html")).not.toHaveAttribute("data-myspace-adapter-state", "transformed");
    await expect(page.locator(".myspace-ai-rail")).toHaveCount(0);
    await evidence("ai-mode");
  });
}
