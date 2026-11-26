import { expect, test } from "./extension-fixture";

// Ask anything → AI Mode must keep working with the extension active. This loads the built
// extension on a fixture with Google's real AI Mode hiding rule and a simulation of Google's
// submit handler (tests/fixtures/google-ai-mode-sim.js), for both the live layout (AI Overview
// beside #center_col) and the nested one (AI Overview inside #rso, pinned over a right-rail slot).
const QUESTION = "what should a seed pitch deck include";
const BASE = "http://127.0.0.1:4173/tests/fixtures/google-search-ai-mode-handoff.html";

async function setPreferences(context: import("@playwright/test").BrowserContext, extensionId: string, enabled: boolean, side: "left" | "right") {
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await settings.evaluate(async ({ enabled, side }) => {
    await chrome.storage.sync.set({ myspace_user_preferences: {
      enabled, siteRestructuringEnabled: enabled, preferencesVersion: 2,
      googleSearchAiOverviewSide: side, googleSearchExtraSections: "side",
    } });
  }, { enabled, side });
  await settings.close();
}

for (const layout of ["live", "nested"] as const) {
  test(`control: the fixture's simulated Google opens AI Mode natively (${layout} layout)`, async ({ page, context, extensionId }) => {
    await setPreferences(context, extensionId, false, "right");
    await page.setViewportSize({ width: 1666, height: 996 });
    await page.goto(`${BASE}?q=pitch+vc&layout=${layout}`);
    await page.locator("textarea.ITIRGe").fill(QUESTION);
    await page.locator("textarea.ITIRGe").press("Enter");
    await expect(page.locator("#aim-question")).toHaveText(QUESTION);
    await expect(page.locator("#aim-answer")).toBeVisible();
    await expect(page.locator("#organic-1")).toBeHidden();
  });

  for (const side of ["right", "left"] as const) {
    for (const trigger of ["Enter", "Send"] as const) {
      test(`Ask anything ${trigger} opens a visible AI Mode with the extension on (${layout} layout, AI on the ${side})`, async ({ page, context, extensionId }) => {
        await setPreferences(context, extensionId, true, side);
        await page.setViewportSize({ width: 1666, height: 996 });
        await page.goto(`${BASE}?q=pitch+vc&layout=${layout}`);
        await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
        if (layout === "nested") {
          // Shown in the rail, but never moved out of its native parent.
          await expect(page.locator("#aio-native-parent > #eKIzJc[data-myspace-ai-pinned]")).toHaveCount(1);
          await expect(page.locator("#rhs > .myspace-ai-slot")).toHaveCount(1);
        }
        const ai = (await page.locator("#eKIzJc").boundingBox())!;
        const results = (await page.locator("#organic-1").boundingBox())!;
        expect(side === "right" ? ai.x : results.x, "the two-column layout is active")
          .toBeGreaterThanOrEqual(side === "right" ? results.x + results.width : ai.x + ai.width);

        const askAnything = page.locator("#eKIzJc textarea.ITIRGe");
        await askAnything.click();
        await askAnything.fill(QUESTION);
        if (trigger === "Enter") await askAnything.press("Enter");
        else await page.locator("#aio-send").click();

        // Google walked the overview's native ancestors, not a rail the extension created.
        const chain = await page.evaluate(() => (window as unknown as { __aiModeChainAtSubmit: string[] }).__aiModeChainAtSubmit);
        expect(chain).toContain("aio-native-parent");
        expect(chain).toContain("main");
        expect(chain).not.toContain("rhs");
        expect(new URL(page.url()).searchParams.get("udm")).toBe("50");

        // AI Mode renders on screen, full width, like it does without the extension.
        await expect(page.locator("#aim-question")).toHaveText(QUESTION);
        await expect(page.locator("#aim-question")).toBeVisible();
        await expect(page.locator("#aim-answer")).toBeVisible();
        await expect(page.locator("#aim-input")).toBeVisible();
        // AI Mode fills its native container, as without the extension (no leftover pane widths).
        const answer = (await page.locator("#aim-answer").boundingBox())!;
        const container = (await page.locator("#aio-native-parent").boundingBox())!;
        expect(answer.width).toBeGreaterThan(layout === "live" ? 600 : 400);
        expect(Math.abs(answer.width - container.width)).toBeLessThanOrEqual(1);
        await expect(page.locator("#organic-1")).toBeHidden();

        // The extension stood down and left nothing behind.
        await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "restored");
        await expect(page.locator("#rhs, .myspace-ai-rail, [data-myspace-managed]")).toHaveCount(0);
        await expect(page.locator("#aio-native-parent > #eKIzJc")).toHaveCount(1);
        // It must not re-apply the layout on AI Mode afterwards.
        await page.waitForTimeout(1500);
        await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "restored");
        await expect(page.locator("#aim-answer")).toBeVisible();
      });
    }
  }
}
