import type { Locator, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { test, expect } from "./extension-fixture";

const fixture = "http://127.0.0.1:4173/tests/fixtures/reddit-community-feed.html";

test("creates a Reddit layout from Configuration Center and replays both edit modes", async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(fixture);
  const config = await context.newPage();
  // Playwright does not expose Chrome's side panel as a page. Use the same config
  // document with the fixture tab returned by the side panel's active-tab query.
  await config.addInitScript((url) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    Object.defineProperty(chrome.tabs, "query", {
      value: async (info: chrome.tabs.QueryInfo) =>
        info.active && info.currentWindow ? query({ url }) : query(info),
    });
    Object.defineProperty(globalThis, "LanguageModel", {
      value: {
        availability: async () => "available",
        create: async () => ({
          prompt: async (input: string) => {
            if (!input.includes("selected HTML element (<h2>)")) throw new Error("Selection was not sent");
            return JSON.stringify({ kind: "emphasis", text: "" });
          },
          destroy() {},
        }),
      },
      configurable: true,
    });
  }, fixture);
  await config.goto("chrome-extension://" + extensionId + "/config.html");
  const toggle = config.getByRole("button", { name: "Create AltView", exact: true });
  await toggle.click();
  await expect(config.getByRole("button", { name: "Creation mode is on" })).toBeVisible();

  const editor = page.locator("#altview-layout-editor");
  const title = page.getByRole("heading", { name: "Compare tactile switches" });
  const articles = page.locator("shreddit-feed > article");
  await title.click();
  await expect(editor.getByRole("status")).toContainText("<h2>");
  await editor.getByRole("button", { name: "Select parent" }).click();
  await expect(editor.getByRole("status")).toContainText("<article>");

  const handle = await editor.getByRole("button", { name: "Drag selected element" }).boundingBox();
  const first = await articles.first().boundingBox();
  expect(handle).not.toBeNull();
  expect(first).not.toBeNull();
  await page.mouse.move(handle!.x + 5, handle!.y + 8);
  await page.mouse.down();
  await page.mouse.move(first!.x + 100, first!.y + first!.height * 0.2, { steps: 12 });
  await expect.poll(() => articles.first().evaluate((el) => getComputedStyle(el).translate)).not.toBe("none");
  await expect(articles.first()).toHaveAttribute("id", "split");
  await page.mouse.up();
  await expect(articles.first()).toHaveAttribute("id", "switches");

  await editor.getByRole("button", { name: "Show original" }).click();
  await expect(articles.first()).toHaveAttribute("id", "split");
  await editor.getByRole("button", { name: "Show draft" }).click();
  await expect(articles.first()).toHaveAttribute("id", "switches");

  await editor.getByRole("button", { name: "Pick element" }).click();
  await title.click();
  await editor.getByRole("button", { name: "Enhance", exact: true }).click();
  const scope = config.getByLabel("Apply to");
  const request = config.getByLabel("What would you like to add or improve?");
  await scope.selectOption("selection");
  await request.fill("Make this title bigger and more prominent.");
  await config.getByRole("button", { name: "Preview with on-device AI" }).click();
  await expect(title).toHaveCSS("font-size", "29.28px");
  await config.getByRole("button", { name: "Keep change" }).click();

  await scope.selectOption("page");
  await config.getByRole("button", { name: "Add heading index" }).click();
  const index = page.locator("[data-altview-created]").getByText("On this page", { exact: true });
  await expect(index).toBeVisible();
  await config.getByRole("button", { name: "Revert preview" }).click();
  await expect(index).toHaveCount(0);
  await config.getByRole("button", { name: "Add heading index" }).click();
  await config.getByRole("button", { name: "Keep change" }).click();

  await editor.getByRole("button", { name: "Finish" }).click();
  await editor.getByLabel("Layout name").fill("My community feed");
  await editor.getByRole("button", { name: "Save and use" }).click();
  await expect(editor.getByRole("region", { name: "Create AltView" })).toBeHidden();

  for (let attempt = 0; attempt < 2; attempt++) {
    await page.reload();
    await expect(articles.first()).toHaveAttribute("id", "switches");
    await expect(title).toHaveCSS("font-size", "29.28px");
    await expect(index).toHaveCount(1);
    await expect(editor.getByRole("region", { name: "Create AltView" })).toBeHidden();
  }

  await config.getByRole("button", { name: "Use original Reddit" }).click();
  await expect(articles.first()).toHaveAttribute("id", "split");
  await expect(index).toHaveCount(0);
  await config.getByRole("button", { name: "Use saved layout" }).click();
  await expect(articles.first()).toHaveAttribute("id", "switches");
  await expect(index).toHaveCount(1);
});


test("starts from Reddit home with manifest access, closes the panel and exits without saving", async ({ context, extensionId }) => {
  const reddit = "https://www.reddit.com/";
  const markup = await readFile("tests/fixtures/reddit-community-feed.html", "utf8");
  const page = await context.newPage();
  // Exercise the production host match and the alternative feed markup.
  await page.route(reddit, route => route.fulfill({
    contentType: "text/html",
    body: markup.replace(/<\/?shreddit-feed[^>]*>/g, ""),
  }));
  await page.goto(reddit);
  const config = await context.newPage();
  await config.addInitScript((url) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    Object.defineProperty(chrome.tabs, "query", {
      value: async (info: chrome.tabs.QueryInfo) =>
        info.active && info.currentWindow ? query({ url }) : query(info),
    });
    Object.defineProperty(chrome.permissions, "request", {
      value: async () => { throw new Error("Editor launch must not request permission"); },
    });
    Object.defineProperty(chrome.sidePanel, "close", {
      value: async ({ windowId }: chrome.sidePanel.CloseOptions) => {
        document.documentElement.dataset.testClosedWindow = String(windowId);
      },
    });
  }, reddit);
  await config.goto("chrome-extension://" + extensionId + "/config.html");

  // The static, manifest-scoped script is present before creation begins.
  const editor = page.locator("#altview-layout-editor");
  await expect(editor).toHaveCount(1);
  await config.getByRole("button", { name: "Create AltView", exact: true }).click();
  await expect(config.locator("html")).toHaveAttribute("data-test-closed-window", /^\d+$/);
  await expect(editor.getByRole("button", { name: "Exit Create AltView" })).toBeVisible();

  const cards = page.locator("main > article");
  await page.getByRole("heading", { name: "Compare tactile switches" }).click();
  await editor.getByRole("button", { name: "Select movable block" }).click();
  await editor.getByRole("button", { name: "Move earlier" }).click();
  await expect(cards.first()).toHaveAttribute("id", "switches");

  await editor.getByRole("button", { name: "Exit Create AltView" }).click();
  await expect(editor.getByRole("region", { name: "Create AltView" })).toBeHidden();
  await expect(cards.first()).toHaveAttribute("id", "split");
  await expect(config.getByRole("button", { name: "Create AltView", exact: true })).toBeEnabled();
});


async function bounds(locator: Locator) {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error("Element has no visible bounds");
  return rect;
}

async function dragBy(page: Page, handle: Locator, dx: number, dy: number, beforeRelease?: () => Promise<void>) {
  const start = await bounds(handle);
  const x = start.x + start.width / 2;
  const y = start.y + start.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy);
  await beforeRelease?.();
  await page.mouse.up();
}

test("positions and resizes a sidebar card, then uses the released space for the feed", async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1520, height: 900 });
  await page.goto(fixture);
  const config = await context.newPage();
  await config.addInitScript((url) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    Object.defineProperty(chrome.tabs, "query", {
      value: async (info: chrome.tabs.QueryInfo) =>
        info.active && info.currentWindow ? query({ url }) : query(info),
    });
  }, fixture);
  await config.goto("chrome-extension://" + extensionId + "/config.html");
  await config.getByRole("button", { name: "Create AltView", exact: true }).click();

  const editor = page.locator("#altview-layout-editor");
  const sidebar = page.locator("#recent-posts");
  const center = page.locator("#split");
  const startingBox = await bounds(sidebar);
  const startingCenter = await bounds(center);
  await sidebar.click({ position: { x: 6, y: 6 } });

  const position = editor.getByRole("button", { name: "Move selected element into whitespace" });
  const resize = editor.getByRole("button", { name: "Resize selected element" });
  await expect(position).toBeVisible();
  // Moving the card into occupied center content is rejected.
  await dragBy(page, position, -150, 0);
  expect(await bounds(sidebar)).toEqual(startingBox);

  // Position preview is real, and Escape must restore it before the pointer is released.
  await dragBy(page, position, 88, 0, async () => {
    await expect.poll(async () => (await bounds(sidebar)).x).toBeCloseTo(startingBox.x + 88);
    await page.keyboard.press("Escape");
    expect(await bounds(sidebar)).toEqual(startingBox);
  });
  await dragBy(page, position, 88, 0);
  await expect.poll(async () => (await bounds(sidebar)).x).toBeCloseTo(startingBox.x + 88);

  await dragBy(page, resize, 56, 16, async () => {
    await expect.poll(async () => (await bounds(sidebar)).width).toBeCloseTo(startingBox.width + 56);
  });
  await expect.poll(async () => (await bounds(sidebar)).height).toBeCloseTo(startingBox.height + 16);
  await expect(sidebar.getByRole("link")).toBeVisible();

  await editor.getByRole("button", { name: "Pick element" }).click();
  await center.click({ position: { x: 6, y: 6 } });
  await resize.press("Shift+ArrowRight");
  await resize.press("Shift+ArrowRight");
  const widened = await bounds(center);
  expect(widened.width).toBeCloseTo(startingCenter.width + 48);
  expect(widened.x + widened.width).toBeLessThan((await bounds(sidebar)).x);

  await editor.getByRole("button", { name: "Undo" }).click();
  expect((await bounds(center)).width).toBeCloseTo(startingCenter.width + 24);
  await resize.press("Shift+ArrowRight");
  await editor.getByRole("button", { name: "Show original" }).click();
  expect(await bounds(sidebar)).toEqual(startingBox);
  expect(await bounds(center)).toEqual(startingCenter);
  await editor.getByRole("button", { name: "Show draft" }).click();

  await editor.getByRole("button", { name: "Finish" }).click();
  await editor.getByRole("button", { name: "Save and use" }).click();
  await expect(editor.getByRole("region", { name: "Create AltView" })).toBeHidden();
  await page.reload();
  await expect.poll(async () => (await bounds(sidebar)).width).toBeCloseTo(startingBox.width + 56);
  expect((await bounds(sidebar)).x).toBeCloseTo(startingBox.x + 88);
  expect((await bounds(center)).width).toBeCloseTo(startingCenter.width + 48);

  // Saved geometry must not cause overflow when less whitespace is available.
  await page.setViewportSize({ width: 1000, height: 900 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(1000);
  await page.setViewportSize({ width: 1520, height: 900 });
  await expect.poll(async () => (await bounds(sidebar)).width).toBeCloseTo(startingBox.width + 56);
});
