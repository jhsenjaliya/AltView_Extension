import { expect, test } from "./extension-fixture";

const FIXTURE_ROOT = "http://127.0.0.1:4173/tests/fixtures";

test("shows switch state and drafts a versioned feature request", async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/config.html`);
  await expect(page.locator(".header-toggle-label .on")).toBeVisible();
  await page.locator(".switch-track").click();
  await expect(page.locator(".header-toggle-label .off")).toBeVisible();
  await page.locator(".switch-track").click();
  await expect(page.locator(".header-toggle-label .on")).toBeVisible();
  await expect(page.locator("#createAltView svg")).toBeVisible();
  await expect(page.locator("#featureIdea")).toBeHidden();
  await page.locator("#featureRequest summary").click();
  const submit = page.locator("#featureRequest button");
  await page.locator("#featureIdea").fill("   ");
  await expect(submit).toBeDisabled();
  const idea = "Add A & B #1\nDetails + examples";
  await page.locator("#featureIdea").fill(idea);
  const version = await page.evaluate(() => chrome.runtime.getManifest().version);
  await context.route("https://github.com/**", route => route.fulfill({ body: "Draft" }));
  const draft = context.waitForEvent("request", req => req.url().startsWith("https://github.com/"));
  await submit.click();
  const url = new URL((await draft).url());
  expect(url.pathname).toBe("/jhsenjaliya/AltView_Extension/issues/new");
  expect(url.searchParams.get("title")).toBe("Feature request: Add A & B #1");
  expect(url.searchParams.get("body")).toBe(`${idea}\n\nAltView version: ${version}`);
});

test("declares a side panel instead of a popup in the manifest", async ({ context, extensionId }) => {
  const extensionPage = await context.newPage();
  await extensionPage.goto(`chrome-extension://${extensionId}/config.html`);
  const result = await extensionPage.evaluate(async () => {
    const manifest = await fetch(chrome.runtime.getURL("manifest.json")).then(
      (response) => response.json(),
    ) as { action?: { default_popup?: string }; side_panel?: { default_path?: string } };
    return {
      manifestPopup: manifest.action?.default_popup,
      sidePanelPath: manifest.side_panel?.default_path,
    };
  });
  expect(result.manifestPopup).toBeUndefined();
  expect(result.sidePanelPath).toBe("config.html");
});

test("opens config.html as an extension page without layout overflow or removed sections", async ({ context, extensionId }) => {
  const extensionPage = await context.newPage();
  for (const width of [360, 400, 540]) {
    await extensionPage.setViewportSize({ width, height: 720 });
    await extensionPage.goto(`chrome-extension://${extensionId}/config.html`);
    await expect(extensionPage.locator("#enabled")).toBeAttached();
    await expect(extensionPage.locator("#siteDomain")).toBeVisible();
    await expect(extensionPage.locator("#addSiteButton")).toBeHidden();
    await expect(extensionPage.locator("#addSiteField")).toBeHidden();
    await expect(extensionPage.locator("#siteContentBoxesRow")).toBeHidden();
    await expect(extensionPage.locator("#siteContentBoxesRow")).toHaveAttribute("data-feature-stage", "beta");
    await expect(extensionPage.locator("#placementEngineSection")).toBeHidden();
    await expect(extensionPage.locator("#placementEngineSection")).toHaveAttribute("data-feature-stage", "beta");
    await expect(extensionPage.locator("#myContentSourcesSection")).toBeHidden();
    await expect(extensionPage.locator("#myContentSourcesSection")).toHaveAttribute("data-feature-stage", "beta");
    await expect(extensionPage.locator("#saveButton")).toHaveCount(0);
    await expect(extensionPage.locator("#closeButtonFooter")).toHaveCount(0);
    await expect(extensionPage.locator("#weatherLocation")).toHaveCount(0);
    await expect(extensionPage.locator("#remoteEndpoint")).toHaveCount(0);
    await expect(extensionPage.locator("#providerRecommendationsEnabled")).toHaveCount(0);
    await expect(extensionPage.locator('[data-content-type="ads"], [data-content-type="weather"]')).toHaveCount(0);
    await expect(extensionPage.locator('input[name="panelTheme"]')).toHaveCount(0);
    await expect(extensionPage.locator("#debugShowAllWhitespace")).toHaveCount(0);
    const dimensions = await extensionPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(dimensions.scrollWidth).toBe(dimensions.clientWidth);
  }
});

test("supports keyboard-only config handles, numeric box limit and reduced motion", async ({ context, extensionId }) => {
  const extensionPage = await context.newPage();
  await extensionPage.emulateMedia({ reducedMotion: "reduce" });
  await extensionPage.setViewportSize({ width: 400, height: 720 });
  await extensionPage.goto(`chrome-extension://${extensionId}/config.html`);
  await extensionPage.locator("#siteDomain").selectOption("google.com");
  await extensionPage.evaluate(() => {
    document.getElementById("siteContentBoxesRow")?.removeAttribute("hidden");
  });
  await extensionPage.getByRole("switch", { name: "Show my content", exact: true }).check();
  await expect(extensionPage.locator("#placementEngineSection")).toBeVisible();

  const panelHandle = extensionPage.locator("#panelCornerHandle");
  await panelHandle.focus();
  await panelHandle.press("Home");
  await expect(extensionPage.locator("#panelOccupancyPercent")).toHaveValue("40");
  await panelHandle.press("ArrowUp");
  await expect(extensionPage.locator("#panelOccupancyPercent")).toHaveValue("41");
  await panelHandle.press("Shift+ArrowUp");
  await expect(extensionPage.locator("#panelOccupancyPercent")).toHaveValue("46");
  await panelHandle.press("End");
  await expect(extensionPage.locator("#panelOccupancyPercent")).toHaveValue("88");

  const whitespaceHandle = extensionPage.locator("#whitespaceCornerHandle");
  await whitespaceHandle.focus();
  await whitespaceHandle.press("Home");
  await expect(whitespaceHandle).toHaveAttribute("aria-valuenow", "60");
  await whitespaceHandle.press("End");
  await expect(whitespaceHandle).toHaveAttribute("aria-valuenow", "100");

  const maxBoxes = extensionPage.locator("#maxAssistBoxes");
  await maxBoxes.fill("3");
  await maxBoxes.dispatchEvent("change");
  await expect.poll(async () =>
    extensionPage.evaluate(async () =>
      (await chrome.storage.sync.get("myspace_user_preferences")).myspace_user_preferences as {
        maxAssistBoxes?: number;
        panelOccupancyPercent?: number;
      }),
  ).toMatchObject({ maxAssistBoxes: 3, panelOccupancyPercent: 88 });

  const transitionDuration = await extensionPage.locator(".switch-track").evaluate(
    (element) => getComputedStyle(element).transitionDuration,
  );
  expect(transitionDuration).toBe("0s");
});

test("restores a persisted exact-page size override", async ({ page, context, extensionId }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixtureUrl = `${FIXTURE_ROOT}/right-rail.html?seed=6`;
  const extensionPage = await context.newPage();
  await extensionPage.goto(`chrome-extension://${extensionId}/config.html`);
  await extensionPage.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: { myContentEnabled: true,
        enabled: true,
        allowedDomains: ["127.0.0.1"],
        preferDomainPlacementPresets: true,
        domainPlacementPresets: [
          {
            hostnamePattern: "127.0.0.1",
            pathPrefix: "/tests/fixtures/right-rail.html",
            panelXPercent: 70,
            panelYPercent: 10,
            panelWidthPercent: 25,
            panelHeightPercent: 60,
            enabled: true,
          },
        ],
      },
    });
  });
  await page.goto(fixtureUrl);
  const panel = page.locator("#myspace-assist-host");
  await expect(panel).toBeVisible();
  const initial = await panel.boundingBox();
  if (!initial) {
    throw new Error("Expected initial panel geometry");
  }

  const targetHeight = Math.max(180, Math.round(initial.height - 40));
  await extensionPage.evaluate(
    async ({ pageKey, width, height }) => {
      await chrome.storage.local.set({
        myspace_page_panel_overrides: {
          [pageKey]: {
            pageKey,
            width,
            height,
            updatedAt: new Date().toISOString(),
          },
        },
      });
    },
    {
      pageKey: fixtureUrl,
      width: Math.round(initial.width),
      height: targetHeight,
    },
  );
  await extensionPage.close();

  await page.reload();
  await expect(panel).toBeVisible();
  await expect.poll(async () => Math.round((await panel.boundingBox())?.height ?? 0)).toBe(targetHeight);
});

test("resizes the preview with the mouse and ends the drag on release", async ({ context, extensionId }) => {
  const extensionPage = await context.newPage();
  await extensionPage.setViewportSize({ width: 400, height: 600 });
  await extensionPage.goto(`chrome-extension://${extensionId}/config.html`);
  await extensionPage.locator("#siteDomain").selectOption("google.com");
  await extensionPage.evaluate(() => {
    document.getElementById("siteContentBoxesRow")?.removeAttribute("hidden");
  });
  await extensionPage.getByRole("switch", { name: "Show my content", exact: true }).check();

  const occupancy = extensionPage.locator("#panelOccupancyPercent");
  await expect(occupancy).toHaveValue("50");

  await extensionPage.locator("#panelCornerHandle").scrollIntoViewIfNeeded();
  const handle = await extensionPage.locator("#panelCornerHandle").boundingBox();
  if (!handle) {
    throw new Error("Expected the occupancy handle to be on screen");
  }
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await extensionPage.mouse.move(x, y);
  await extensionPage.mouse.down();
  await extensionPage.mouse.move(x + 30, y + 20, { steps: 4 });
  await extensionPage.mouse.up();
  const afterDrag = Number(await occupancy.inputValue());
  expect(afterDrag).toBeGreaterThan(50);

  // Moving after release must not keep resizing.
  await extensionPage.mouse.move(x + 120, y + 90, { steps: 4 });
  await expect(occupancy).toHaveValue(String(afterDrag));

  await expect.poll(async () =>
    extensionPage.evaluate(async () =>
      ((await chrome.storage.sync.get("myspace_user_preferences")).myspace_user_preferences as {
        panelOccupancyPercent?: number;
      })?.panelOccupancyPercent),
  ).toBe(afterDrag);
});
