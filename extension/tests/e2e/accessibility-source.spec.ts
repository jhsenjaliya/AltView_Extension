import type { BrowserContext } from "@playwright/test";
import { SAFE_VIEWPORT_MARGIN } from "../../src/shared/constants";
import { expect, test } from "./extension-fixture";

const FIXTURE_ROOT = "http://127.0.0.1:4173/tests/fixtures";

const RAIL_PRESET = {
  hostnamePattern: "127.0.0.1",
  pathPrefix: "/tests/fixtures/right-rail.html",
  panelXPercent: 70,
  panelYPercent: 10,
  panelWidthPercent: 25,
  panelHeightPercent: 60,
  enabled: true,
};

async function setSyncPreferences(
  context: BrowserContext,
  extensionId: string,
  preferences: Record<string, unknown>,
): Promise<void> {
  const extensionPage = await context.newPage();
  await extensionPage.goto(`chrome-extension://${extensionId}/config.html`);
  await extensionPage.evaluate(async (value) => {
    await chrome.storage.sync.set({ myspace_user_preferences: { myContentEnabled: true, allowedDomains: ["127.0.0.1"], ...value } });
  }, preferences);
  await extensionPage.close();
}

test("always discloses externally sourced cards", async ({ page, context, extensionId }) => {
  let providerRequest: unknown = null;
  await context.route("https://provider.test/cards", async (route) => {
    providerRequest = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        cards: [
          {
            id: "e2e-remote-card",
            type: "remote",
            source: "remote",
            title: "Fixture recommendation",
            body: "Remote fixture body",
            source_label: "Fixture Provider",
            confidence: 0.98,
          },
        ],
      }),
    });
  });
  await setSyncPreferences(context, extensionId, {
    enabled: true,
    preferDomainPlacementPresets: true,
    domainPlacementPresets: [RAIL_PRESET],
    enabledContentTypes: ["remote"],
    fallbackMode: "calendar",
    contentSource: "remote",
    remoteEndpoint: "https://provider.test/cards",
    providerRecommendationsEnabled: true,
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/right-rail.html?seed=7`);
  const source = page.locator("#myspace-assist-host .source");
  await expect(source).toBeVisible();
  await expect(source).toContainText("Fixture Provider");
  expect(providerRequest).toMatchObject({
    request_id: expect.any(String),
    page_context: expect.objectContaining({ domain: "127.0.0.1" }),
    placement: expect.objectContaining({ mode: "panel" }),
    user_preferences: expect.any(Object),
  });
  expect(JSON.stringify(providerRequest)).not.toContain(`${FIXTURE_ROOT}/right-rail.html`);
});

test("supports keyboard-only panel resizing and reduced motion", async ({ page, context, extensionId }) => {
  await setSyncPreferences(context, extensionId, {
    enabled: true,
    preferDomainPlacementPresets: true,
    domainPlacementPresets: [RAIL_PRESET],
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/right-rail.html?seed=8`);
  const panel = page.locator("#myspace-assist-host");
  await expect(panel).toBeVisible();

  const closeButton = panel.locator(".panel-close");
  await expect(closeButton).toBeVisible();

  const bottomHandle = panel.locator(".resize-bottom");
  await expect(bottomHandle).toBeVisible();
  await bottomHandle.focus();
  const initialHeight = Math.round((await panel.boundingBox())?.height ?? 0);

  await bottomHandle.press("ArrowDown");
  await expect.poll(async () => Math.round((await panel.boundingBox())?.height ?? 0)).toBe(initialHeight + 1);
  await bottomHandle.press("Shift+ArrowDown");
  await expect.poll(async () => Math.round((await panel.boundingBox())?.height ?? 0)).toBe(initialHeight + 6);

  await bottomHandle.press("ArrowUp");
  await expect.poll(async () => Math.round((await panel.boundingBox())?.height ?? 0)).toBe(initialHeight + 5);

  await bottomHandle.press("End");
  const bottomEndBounds = await panel.boundingBox();
  expect(bottomEndBounds?.y ?? 0).toBeGreaterThanOrEqual(SAFE_VIEWPORT_MARGIN);
  expect(
    (bottomEndBounds?.y ?? 0) + (bottomEndBounds?.height ?? 0),
  ).toBeLessThanOrEqual(900 - SAFE_VIEWPORT_MARGIN);

  const transitionDuration = await bottomHandle.evaluate(
    (element) => getComputedStyle(element).transitionDuration,
  );
  expect(transitionDuration).toBe("0s");
});

test("cleans a failed injected host and logs only the first cycle failure", async ({ page, context, extensionId }) => {
  await setSyncPreferences(context, extensionId, { enabled: false });
  const warnings: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "warning" && message.text().includes("detection cycle failed")) {
      warnings.push(message.text());
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/right-rail.html?seed=9`);
  await page.evaluate((preset) => {
    // The manually injected main-world script needs its own explicit permission fixture.
    Object.defineProperty(chrome, "storage", {
      value: {
        sync: {
          get: (_key: string, callback: (value: Record<string, unknown>) => void) => callback({
            myspace_user_preferences: { myContentEnabled: true,
              allowedDomains: ["127.0.0.1"],
              domainPlacementPresets: [preset],
            },
          }),
        },
      },
    });
    document.querySelectorAll("[data-myspace-assistant], [data-myspace-assistant-debug]").forEach((node) => node.remove());
    const attachShadow = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function hostileAttachShadow(init: ShadowRootInit): ShadowRoot {
      if ((this as HTMLElement).id === "myspace-assist-host") {
        throw new Error("fixture rejected injected shadow host");
      }
      return attachShadow.call(this, init);
    };
  }, RAIL_PRESET);
  await page.addScriptTag({ url: "http://127.0.0.1:4173/dist/content.js" });
  await page.waitForTimeout(2_500);

  expect(warnings).toHaveLength(1);
  await expect(page.locator("#myspace-assist-host")).toHaveCount(0);
});
