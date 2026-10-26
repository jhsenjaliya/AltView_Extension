import { expect, test } from "./extension-fixture";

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
      myspace_user_preferences: { allowedUrlPatterns: ["[?]boxes=allowed$"] },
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
      myspace_user_preferences: {
        allowedUrlPatterns: ["[?]boxes=allowed$"],
        blockedDomains: ["127.0.0.1"],
      },
    });
  });
  await expect(panel).not.toBeVisible();
});

test("Site Views ignore Content Box rules and restore immediately when excluded", async ({ page, context, extensionId }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await settings.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: { blockedDomains: ["127.0.0.1"], allowedDomains: [] },
    });
  });
  await page.goto(`${FIXTURE_ROOT}/google-search-with-ai-overview.html`);
  await expect(page.locator("#rhs #ai-overview-block")).toBeVisible();
  await expect(page.locator("#myspace-assist-host")).toHaveCount(0);

  await settings.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: {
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
      myspace_user_preferences: { allowedDomains: [], siteViewsExcludedDomains: [] },
    });
  });
  await expect(page.locator("#rhs #ai-overview-block")).toBeVisible();
});

for (const surface of ["config.html", "options.html"]) {
  test(`${surface} separates settings, rejects invalid regexes, and preserves content sources`, async ({ context, extensionId }) => {
    const settings = await context.newPage();
    // Match the side panel's no-op close behavior in a normal extension tab.
    await settings.addInitScript(() => { window.close = () => {}; });
    await settings.setViewportSize({ width: 400, height: 720 });
    await settings.goto(`chrome-extension://${extensionId}/${surface}`);
    await settings.evaluate(async () => {
      await chrome.storage.sync.set({
        myspace_user_preferences: {
          contentSource: "hybrid",
          enabledContentTypes: ["calendar", "remote"],
          remoteEndpoint: "https://provider.example/cards",
          providerRecommendationsEnabled: false,
        },
      });
    });
    await settings.reload();
    await expect(settings.getByRole("heading", { name: "Site Views", exact: true })).toBeVisible();
    await expect(settings.getByRole("heading", { name: "Content Boxes", exact: true })).toBeVisible();
    await expect(settings.locator('[data-content-type="remote"]')).toHaveAttribute("aria-pressed", "true");

    await settings.getByLabel("Exclude domains from Site Views (one per line)").fill("google.com");
    await settings.getByLabel("Allow Content Boxes on domains (one per line)").fill("example.com");
    const patterns = settings.locator("#allowedUrlPatterns");
    await patterns.fill("^https://example[.]com/\n[");
    await settings.click("#saveButton");
    await expect(settings.locator("#status")).toContainText("rule 2 is invalid");
    expect(await patterns.evaluate((input: HTMLTextAreaElement) => input.validity.valid)).toBe(false);
    const beforeSave = await settings.evaluate(async () =>
      (await chrome.storage.sync.get("myspace_user_preferences")).myspace_user_preferences,
    );
    expect(beforeSave).not.toHaveProperty("siteViewsExcludedDomains");

    await patterns.fill("^https://docs[.]example[.]com/Guide");
    await settings.click("#saveButton");
    await expect(settings.locator("#status")).toHaveText("Saved");
    const stored = await settings.evaluate(async () =>
      (await chrome.storage.sync.get("myspace_user_preferences")).myspace_user_preferences,
    );
    expect(stored).toMatchObject({
      siteViewsExcludedDomains: ["google.com"],
      allowedDomains: ["example.com"],
      allowedUrlPatterns: ["^https://docs[.]example[.]com/Guide"],
      contentSource: "hybrid",
      enabledContentTypes: ["calendar", "remote"],
      remoteEndpoint: "https://provider.example/cards",
      providerRecommendationsEnabled: false,
    });
    await settings.reload();
    await expect(patterns).toHaveValue("^https://docs[.]example[.]com/Guide");
    await expect(settings.locator("#siteViewsExcludedDomains")).toHaveValue("google.com");
  });
}
