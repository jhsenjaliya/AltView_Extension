import { expect, test } from "./extension-fixture";
import { readFile } from "node:fs/promises";
import path from "node:path";

const FIXTURE_ROOT = "http://127.0.0.1:4173/tests/fixtures";

test("Content Boxes default to hidden and URL rules react to same-page navigation", async ({ page, context, extensionId }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await page.goto(`${FIXTURE_ROOT}/right-rail.html?boxes=allowed`);
  await page.waitForTimeout(600);
  const panel = page.locator("#myspace-assist-host");
  await expect(panel).not.toBeVisible();

  await settings.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: { myContentEnabled: true, allowedUrlPatterns: ["[?]boxes=allowed$"] },
    });
  });
  await expect(panel).toBeVisible();
  await page.evaluate(() => history.pushState({}, "", "?boxes=denied"));
  await expect(panel).not.toBeVisible();
  await page.evaluate(() => history.replaceState({}, "", "?boxes=allowed"));
  await expect(panel).toBeVisible();

  // A matching block beats a matching URL rule, without a reload.
  await settings.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: { myContentEnabled: true,
        allowedUrlPatterns: ["[?]boxes=allowed$"],
        blockedDomains: ["127.0.0.1"],
      },
    });
  });
  await expect(panel).not.toBeVisible();
});

test("keeps Content Boxes off while my content is off, even with grants saved before it was hidden", async ({ page, context, extensionId }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await settings.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: {
        allowedDomains: ["127.0.0.1"], allowedUrlPatterns: [".*"],
        domainSettings: { "127.0.0.1": { contentBoxesEnabled: true } },
      },
    });
  });
  const panel = page.locator("#myspace-assist-host");
  await page.goto(`${FIXTURE_ROOT}/right-rail.html`);
  await page.waitForTimeout(600);
  await expect(panel).not.toBeVisible();

  await settings.evaluate(async () => {
    const current = (await chrome.storage.sync.get("myspace_user_preferences")).myspace_user_preferences as object;
    await chrome.storage.sync.set({ myspace_user_preferences: { ...current, myContentEnabled: true } });
  });
  await expect(panel).toBeVisible();
});

test("Site Views ignore Content Box rules and restore immediately when excluded", async ({ page, context, extensionId }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await settings.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: { myContentEnabled: true, blockedDomains: ["127.0.0.1"], allowedDomains: [] },
    });
  });
  await page.goto(`${FIXTURE_ROOT}/google-search-with-ai-overview.html`);
  await expect(page.locator("#ai-overview-block[data-myspace-ai-pinned]")).toBeVisible();
  await expect(page.locator("#myspace-assist-host")).toHaveCount(0);

  await settings.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: { myContentEnabled: true,
        allowedDomains: ["127.0.0.1"],
        siteViewsExcludedDomains: ["127.0.0.1"],
      },
    });
  });
  await expect(page.locator("#center_col #ai-overview-block")).toBeVisible();
  await expect(page.locator("#rhs-knowledge-panel")).toBeVisible();
  await expect(page.locator("#myspace-assist-host")).toHaveCount(0);

  await settings.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: { myContentEnabled: true, allowedDomains: [], siteViewsExcludedDomains: [] },
    });
  });
  await expect(page.locator("#ai-overview-block[data-myspace-ai-pinned]")).toBeVisible();
});

test(`config.html auto-saves independent per-domain switches, URL limits and existing sources`, async ({ context, extensionId }) => {
  const settings = await context.newPage();
  await settings.setViewportSize({ width: 400, height: 720 });
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await settings.evaluate(async () => {
    await chrome.storage.sync.set({ myspace_user_preferences: { myContentEnabled: true,
      domainSettings: { "youtube.com": {} },
      contentSource: "hybrid", enabledContentTypes: ["calendar", "remote"],
      remoteEndpoint: "https://provider.example/cards", providerRecommendationsEnabled: false,
    } });
  });
  await settings.reload();
  await expect(settings.locator("#addSiteButton")).toBeHidden();
  await expect(settings.locator("#addSiteField")).toBeHidden();
  await expect(settings.locator("#siteContentBoxesRow")).toBeHidden();
  await expect(settings.locator("#placementEngineSection")).toBeHidden();
  await expect(settings.locator("#myContentSourcesSection")).toBeHidden();
  const section = settings.getByRole("region", { name: "Site preferences" });
  await expect(section.getByRole("switch")).toHaveCount(1);
  await expect(settings.locator("#siteDomain")).toHaveValue("");
  await expect(settings.locator("#placementEngineSection")).toBeHidden();

  // Reveal beta Show my content row to verify per-domain content box rules continue to work when enabled
  await settings.evaluate(() => {
    document.getElementById("siteContentBoxesRow")?.removeAttribute("hidden");
  });

  await settings.locator("#siteDomain").selectOption("google.com");
  await expect(settings.locator("#siteViewDescription")).toHaveText("Show AI Overview and search results side by side, with People also ask in a popover.");
  await expect(settings.locator('#googleSearchAiOverviewSide [data-ai-side="right"]')).toHaveAttribute("aria-pressed", "true");
  await expect(settings.locator("#siteViewTags")).toHaveText("AI Overview");
  await expect(settings.locator("#siteViewsExcludedDomains")).toHaveCount(0);
  await expect(settings.locator("#allowedDomains")).toHaveCount(0);
  await expect(settings.locator("#saveButton")).toHaveCount(0);
  await expect(settings.locator("#closeButtonFooter")).toHaveCount(0);
  await expect(settings.locator("#placementEngineSection")).toBeHidden();

  await settings.getByRole("switch", { name: "Alternate site view", exact: true }).uncheck();
  await expect(settings.locator('#googleSearchAiOverviewSide [data-ai-side="left"]')).toBeDisabled();
  await expect(settings.locator('#googleSearchAiOverviewSide [data-ai-side="right"]')).toBeDisabled();

  await settings.locator("#siteDomain").selectOption("youtube.com");
  await expect(settings.getByRole("switch", { name: "Alternate site view", exact: true })).toBeDisabled();
  await expect(settings.locator("#googleSearchLayout")).toBeHidden();
  await expect(settings.locator("#siteViewDescription")).not.toContainText("AI");
  await expect(settings.locator("#siteViewTags")).toHaveText("");

  await settings.getByRole("switch", { name: "Show my content", exact: true }).check();
  await expect(settings.locator("#placementEngineSection")).toBeVisible();
  await settings.locator("#sitePageRules summary").click();
  await settings.locator("#siteContentBoxScope").selectOption("matching");
  const patterns = settings.locator("#siteAllowedUrlPatterns");
  await patterns.fill("^https://youtube[.]com/\n[");
  await expect(settings.locator("#siteRuleError")).toContainText("rule 2 is invalid");
  await settings.locator("#siteDomain").selectOption("google.com");
  await expect(settings.locator("#siteDomain")).toHaveValue("youtube.com");
  const beforeFix = await settings.evaluate(async () =>
    (await chrome.storage.sync.get("myspace_user_preferences")).myspace_user_preferences as {
      domainSettings?: Record<string, { contentBoxesEnabled?: boolean; contentBoxUrlPatterns?: string[] }>;
    });
  expect(beforeFix?.domainSettings?.["youtube.com"]?.contentBoxUrlPatterns ?? []).toEqual([]);

  await patterns.fill("^https://youtube[.]com/watch");
  await expect(settings.locator("#siteRuleError")).toHaveText("");
  await settings.locator("#siteDomain").selectOption("google.com");
  await expect(settings.getByRole("switch", { name: "Alternate site view", exact: true })).not.toBeChecked();
  await expect(settings.getByRole("switch", { name: "Show my content", exact: true })).not.toBeChecked();
  await expect(settings.locator("#placementEngineSection")).toBeHidden();

  await expect.poll(async () => {
    const stored = await settings.evaluate(async () =>
      (await chrome.storage.sync.get("myspace_user_preferences")).myspace_user_preferences);
    return stored;
  }).toMatchObject({
    domainSettings: {
      "google.com": { alternateViewEnabled: false },
      "youtube.com": { contentBoxesEnabled: true, contentBoxUrlPatterns: ["^https://youtube[.]com/watch"] },
    },
    contentSource: "hybrid", enabledContentTypes: ["calendar", "remote"],
    remoteEndpoint: "https://provider.example/cards", providerRecommendationsEnabled: false,
  });

  await settings.reload();
  await settings.evaluate(() => {
    document.getElementById("siteContentBoxesRow")?.removeAttribute("hidden");
  });
  await expect(settings.locator("#siteDomain")).toBeEnabled();
  await settings.locator("#siteDomain").selectOption("youtube.com");
  await expect(settings.getByRole("switch", { name: "Show my content", exact: true })).toBeChecked();
  await expect(settings.locator("#placementEngineSection")).toBeVisible();
  await settings.locator("#sitePageRules summary").click();
  await expect(patterns).toHaveValue("^https://youtube[.]com/watch");
});

test("preserves legacy URL grants and exclusions when saving an unrelated setting", async ({ context, extensionId }) => {
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await settings.evaluate(async () => {
    await chrome.storage.sync.set({ myspace_user_preferences: { myContentEnabled: true,
      siteRestructuringEnabled: false, allowedUrlPatterns: ["/guides/"],
      blockedDomains: ["private.example.com"], siteViewsExcludedDomains: ["google.com"],
    } });
  });
  await settings.reload();
  await settings.evaluate(() => {
    document.getElementById("myContentSourcesSection")?.removeAttribute("hidden");
  });
  await settings.click('[data-content-type="reminder"]');
  await expect(settings.locator("#status")).toHaveText("Saved");
  const stored = await settings.evaluate(async () =>
    (await chrome.storage.sync.get("myspace_user_preferences")).myspace_user_preferences);
  expect(stored).toMatchObject({
    domainSettings: {}, allowedUrlPatterns: ["/guides/"], siteRestructuringEnabled: false,
    blockedDomains: ["private.example.com"], siteViewsExcludedDomains: ["google.com"],
  });
});

test("renders cached site copy as text and keeps generic labels on every domain", async ({ context, extensionId }) => {
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await settings.evaluate(async () => {
    await chrome.storage.local.set({ myspace_site_view_catalog: {
      version: 1, checkedAt: Date.now(), sites: [{
        domain: "google.com", alternateView: {
          description: "<img src=x onerror=alert(1)> Move summaries right.",
          tags: ["AI Overview", "Search layout"], adapterIds: ["google-search-ai-overview"],
        }, contentBoxes: { description: "Google-specific whitespace description." },
      }],
    } });
  });
  await settings.reload();
  await settings.locator("#siteDomain").selectOption("google.com");
  await expect(settings.locator("#siteViewDescription")).toContainText("<img src=x");
  await expect(settings.locator("#siteViewDescription img")).toHaveCount(0);
  await expect(settings.locator("#siteViewTags .site-view-tag")).toHaveCount(2);
  await expect(settings.getByRole("switch", { name: "Alternate site view", exact: true })).toBeEnabled();
  await expect(settings.locator("#contentBoxDescription")).toHaveText("Google-specific whitespace description.");
  for (const width of [320, 400, 540]) {
    await settings.setViewportSize({ width, height: 720 });
    expect(await settings.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
  }
});

test("auto-selects google.com when active and toggles Google live without reloading", async ({ page, context, extensionId }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await context.route("https://www.google.com/**", async (route) => {
    if (route.request().resourceType() !== "document") { await route.fulfill({ status: 204 }); return; }
    await route.fulfill({ contentType: "text/html", body: await readFile(path.resolve("tests/fixtures/google-search-with-ai-overview.html"), "utf8") });
  });
  await page.goto("https://www.google.com/search?q=fixture");
  await expect(page.locator("#ai-overview-block[data-myspace-ai-pinned]")).toBeVisible();

  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await expect(settings.locator("#siteDomain")).toHaveValue("google.com");
  await expect(settings.getByRole("switch", { name: "Alternate site view", exact: true })).toBeChecked();

  await settings.getByRole("switch", { name: "Alternate site view", exact: true }).uncheck();
  await expect(page.locator("#center_col #ai-overview-block")).toBeVisible();
  await expect(settings.locator("#siteContentBoxesEnabled")).not.toBeChecked();
  await settings.getByRole("switch", { name: "Alternate site view", exact: true }).check();
  await expect(page.locator("#ai-overview-block[data-myspace-ai-pinned]")).toBeVisible();
});

test("leaves selector empty on an unlisted site and hides add-site and beta content controls by default", async ({ page, context, extensionId }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${FIXTURE_ROOT}/right-rail.html`);

  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await expect(settings.locator("#siteDomain")).toHaveValue("");
  await expect(settings.locator("#addSiteButton")).toBeHidden();
  await expect(settings.locator("#addSiteField")).toBeHidden();
  await expect(settings.locator("#siteContentBoxesRow")).toBeHidden();
  await expect(settings.locator("#placementEngineSection")).toBeHidden();
  await expect(settings.locator("#myContentSourcesSection")).toBeHidden();
  await expect(settings.locator("#siteContentBoxesEnabled")).not.toBeChecked();
  await expect(page.locator("#myspace-assist-host")).toHaveCount(0);
});
