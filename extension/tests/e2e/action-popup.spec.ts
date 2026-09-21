import { expect, test } from "./extension-fixture";

const FIXTURE_ROOT = "http://127.0.0.1:4173/tests/fixtures";

test("uses the manifest-owned config popup and never creates a detached surface", async ({ context, extensionId }) => {
  const extensionPage = await context.newPage();
  await extensionPage.goto(`chrome-extension://${extensionId}/config.html`);
  const normalTabsBefore = context
    .pages()
    .filter((candidate) => /^https?:/.test(candidate.url())).length;
  const result = await extensionPage.evaluate(async () => {
    const manifest = await fetch(chrome.runtime.getURL("manifest.json")).then(
      (response) => response.json(),
    ) as { action?: { default_popup?: string } };
    return {
      manifestPopup: manifest.action?.default_popup,
      popup: await chrome.action.getPopup({}),
    };
  });
  const cdp = await context.newCDPSession(extensionPage);
  const beforeTargets = await cdp.send("Target.getTargets");
  const beforeIds = new Set(
    beforeTargets.targetInfos.map((target) => target.targetId),
  );
  await extensionPage.evaluate(async () => {
    await chrome.action.openPopup();
  });
  await expect.poll(async () => {
    const current = await cdp.send("Target.getTargets");
    return current.targetInfos.filter(
      (target) =>
        !beforeIds.has(target.targetId) &&
        target.type === "page" &&
        target.url === `chrome-extension://${extensionId}/config.html`,
    ).length;
  }).toBe(1);
  const afterTargets = await cdp.send("Target.getTargets");
  const actionTarget = afterTargets.targetInfos.find(
    (target) =>
      !beforeIds.has(target.targetId) &&
      target.type === "page" &&
      target.url === `chrome-extension://${extensionId}/config.html`,
  );

  expect(result.manifestPopup).toBe("config.html");
  expect(result.popup).toContain("config.html");
  expect(actionTarget?.url).toBe(`chrome-extension://${extensionId}/config.html`);
  expect(
    context.pages().filter((candidate) => /^https?:/.test(candidate.url())),
  ).toHaveLength(normalTabsBefore);
});

test("has zero horizontal overflow at supported popup widths", async ({ context, extensionId }) => {
  const extensionPage = await context.newPage();
  for (const width of [480, 540, 560]) {
    await extensionPage.setViewportSize({ width, height: 720 });
    await extensionPage.goto(`chrome-extension://${extensionId}/config.html?width=${width}`);
    await expect(extensionPage.locator("#saveButton")).toBeVisible();
    const dimensions = await extensionPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(dimensions.scrollWidth).toBe(dimensions.clientWidth);
  }
});

test("supports keyboard-only config handles and reduced motion", async ({ context, extensionId }) => {
  const extensionPage = await context.newPage();
  await extensionPage.emulateMedia({ reducedMotion: "reduce" });
  await extensionPage.setViewportSize({ width: 540, height: 720 });
  await extensionPage.goto(`chrome-extension://${extensionId}/config.html`);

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
      myspace_user_preferences: {
        enabled: true,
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
