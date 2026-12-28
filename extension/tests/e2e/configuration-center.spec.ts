import { readFile } from "node:fs/promises";
import { test, expect } from "./extension-fixture";

test("browses ownership and switches between built-in, custom, and original layouts", async ({ context, extensionId }) => {
  const google = "https://www.google.com/search?q=private-example";
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  const html = await readFile("tests/fixtures/google-search-solar-panels.html", "utf8");
  await page.route("https://www.google.com/search**", route => route.fulfill({ contentType: "text/html", body: html }));
  await page.goto(google);

  const config = await context.newPage();
  await config.setViewportSize({ width: 320, height: 700 });
  await config.addInitScript((url) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: async (value: string) => { document.documentElement.dataset.copied = value; },
    });
    Object.defineProperty(chrome.tabs, "query", {
      value: async (info: chrome.tabs.QueryInfo) => info.active ? query({ url }) : query(info),
    });
  }, google);
  await config.goto("chrome-extension://" + extensionId + "/config.html");
  await config.evaluate(async (url) => {
    const keyFor = async (address: string) => {
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(address));
      return "altview_url_layout:" + Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
    };
    const googleKey = await keyFor(url);
    const redditKey = await keyFor("https://www.reddit.com/r/webdev/");
    const layout = { version: 1, name: "Research layout", edits: [
      { kind: "enhance", target: null, enhancement: { kind: "headings" } },
      { kind: "enhance", target: null, enhancement: { kind: "note", text: "private note" } },
    ] };
    // The panel has already looked at an empty store, so it saw nothing to move. Start over as an
    // upgrade would: older keys present and no record of a finished move.
    await chrome.storage.local.remove("altview_layout_migration");
    await chrome.storage.local.set({
      [googleKey]: layout,
      [googleKey + ":site"]: "https://www.google.com/search",
      [googleKey + ":view"]: { choice: "built-in", paused: false },
      [redditKey]: { ...layout, name: "Compact feed" },
      [redditKey + ":site"]: "https://www.reddit.com/r/webdev/",
    });
  }, google);
  // The authoring runtime injects per URL on navigation.
  await page.reload();

  const picker = config.getByLabel("Website", { exact: true });
  await expect(picker).toHaveValue("google.com");
  await expect(config.locator("#layoutDomainBuiltIn")).toBeVisible();
  await expect(config.locator("#layoutDomainYours")).toBeVisible();
  await expect(picker.locator("option:checked")).toHaveText("Current page · google.com · Yours");
  const pinned = page.locator("[data-myspace-ai-pinned]");
  const custom = page.locator("[data-altview-created]");

  await expect(pinned.first()).toBeVisible();
  await expect(config.getByRole("button", { name: "AI Split view", exact: true })).toHaveAttribute("aria-pressed", "true");
  await config.getByRole("button", { name: "Original View", exact: true }).click();
  await expect(pinned).toHaveCount(0);
  await page.reload();
  await expect(pinned).toHaveCount(0);
  await config.getByRole("button", { name: "AI Split view", exact: true }).click();
  await expect(pinned.first()).toBeVisible();

  await config.getByRole("button", { name: "Original View", exact: true }).click();
  await expect(pinned).toHaveCount(0);
  await page.evaluate(() => history.pushState({}, "", "/search?q=different-page"));
  await expect(pinned.first()).toBeVisible();
  await page.evaluate(url => history.pushState({}, "", url), google);
  await expect(pinned).toHaveCount(0);
  await config.getByRole("button", { name: "AI Split view", exact: true }).click();
  await expect(pinned.first()).toBeVisible();

  await config.getByRole("button", { name: "Use this layout" }).click();
  await expect(config.locator("#currentLayoutStatus")).toHaveText("Showing Research layout");
  await expect(pinned).toHaveCount(0);
  await expect(custom.first()).toBeVisible();
  await config.getByRole("button", { name: "Original View", exact: true }).click();
  await expect(custom).toHaveCount(0);
  // The page's switch lists the layout by its name.
  await config.getByRole("button", { name: "Research layout", exact: true }).click();
  await expect(custom.first()).toBeVisible();

  await picker.selectOption("reddit.com");
  await expect(config.locator("#layoutDomainBuiltIn")).toBeHidden();
  await expect(config.getByRole("heading", { name: "Compact feed" })).toBeVisible();
  await expect(config.getByRole("button", { name: "Original View", exact: true })).toBeHidden();
  await expect(custom.first()).toBeVisible();
  await config.getByLabel(/^More actions for /).first().click();
  await config.getByRole("button", { name: "Submit as PR" }).click();
  const payload = config.getByLabel("Public JSON");
  await expect(payload).toHaveValue(/reddit\.com\/r\/webdev/);
  await expect(payload).not.toHaveValue(/private note|private-example/);
  await config.getByRole("button", { name: "Copy public JSON" }).click();
  await expect(config.locator("html")).toHaveAttribute("data-copied", /Compact feed/);
  await context.route("https://github.com/jhsenjaliya/AltView_Extension/new/main?*", route => route.fulfill({
    contentType: "text/html", body: "<title>GitHub handoff fixture</title>",
  }));
  const popup = context.waitForEvent("page");
  await config.getByRole("link", { name: "Continue to GitHub" }).click();
  const github = await popup;
  await expect(github).toHaveTitle("GitHub handoff fixture");
  expect(new URL(github.url()).searchParams.get("filename")).toMatch(/^contributions\/layouts\/.+\.json$/);
  await github.close();
  expect(await config.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await picker.selectOption("google.com");
  await expect(payload).toBeHidden();
  await config.getByLabel(/^More actions for /).first().click();
  await config.getByRole("button", { name: "Submit as PR" }).click();
  await expect(payload).toHaveValue(/https:\/\/www\.google\.com\/search"/);
  await expect(payload).not.toHaveValue(/private-example/);

  await config.getByRole("button", { name: "Close", exact: true }).click();
  await config.getByRole("button", { name: "AI Split view", exact: true }).click();
  await expect(custom).toHaveCount(0);
  await expect(pinned.first()).toBeVisible();
  await config.getByLabel("More actions for Research layout").click();
  await config.getByRole("button", { name: "Rename", exact: true }).click();
  await config.getByLabel("Layout name", { exact: true }).fill("My research");
  await config.getByRole("button", { name: "Save name" }).click();
  await expect(config.getByRole("heading", { name: "My research" })).toBeVisible();
  await config.getByRole("button", { name: "Delete My research", exact: true }).click();
  await config.getByRole("button", { name: "Delete layout", exact: true }).click();
  await expect(config.locator("#layoutDomainYours")).toBeHidden();
  await expect(config.locator("#layoutDomainBuiltIn")).toBeVisible();
});

test("moves a layout saved by an older version to the new format when its page is revisited", async ({ context, extensionId }) => {
  const address = "https://layout-example.com/notes?private=value";
  const config = await context.newPage();
  await config.goto("chrome-extension://" + extensionId + "/config.html");
  await config.evaluate(async (url) => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
    const key = "altview_url_layout:" + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    await chrome.storage.local.remove("altview_layout_migration");
    await chrome.storage.local.set({
      [key]: { version: 1, name: "Existing layout", edits: [
        { kind: "enhance", target: null, enhancement: { kind: "headings" } },
      ] },
    });
  }, address);

  const page = await context.newPage();
  await page.route(address, route => route.fulfill({
    contentType: "text/html", body: "<main><h1>Notes</h1><h2>First heading</h2><h2>Second heading</h2></main>",
  }));
  await page.goto(address);
  await expect.poll(() => config.evaluate(async () => {
    const values = await chrome.storage.local.get(null);
    return Object.entries(values).filter(([key]) => key.startsWith("altview_layout:"))
      .map(([, record]) => (record as { url: string; appliesTo: string }).url + " " + (record as { appliesTo: string }).appliesTo);
  })).toEqual(["https://layout-example.com/notes page"]);

  await page.close();
  const picker = config.getByLabel("Website", { exact: true });
  await picker.selectOption("layout-example.com");
  await expect(config.locator("#layoutDomainYours")).toBeVisible();
  await expect(config.getByRole("heading", { name: "Existing layout" })).toBeVisible();
  await config.getByRole("button", { name: "Pause layout" }).click();
  await expect(config.getByRole("button", { name: "Resume layout" })).toBeVisible();
  await config.getByRole("button", { name: "Resume layout" }).click();
  await expect(config.getByRole("button", { name: "Pause layout" })).toBeVisible();
});
