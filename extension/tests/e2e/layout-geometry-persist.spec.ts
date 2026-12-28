import type { Page } from "@playwright/test";
import { expect, test } from "./extension-fixture";

const URL_UNDER_TEST = "https://geometry-example.com/post/123";

const PAGE_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Post with fixed header and right sidebar</title>
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; font-family: system-ui, sans-serif; }
      header#top-header {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        height: 56px;
        background: #ffffff;
        border-bottom: 1px solid #d0d7de;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 24px;
        z-index: 10;
      }
      div#left-nav {
        position: fixed;
        top: 56px;
        left: 0;
        width: 220px;
        height: calc(100vh - 56px);
        background: #f6f8fa;
        padding: 16px;
      }
      div.main-container {
        margin: 56px 0 0 260px;
        width: 980px;
        display: grid;
        grid-template-columns: 660px 296px;
        gap: 24px;
      }
      main#main-content {
        min-height: 2400px;
        padding: 16px;
        background: #ffffff;
      }
      div#right-sidebar-container {
        min-height: 2400px;
        padding: 16px;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
      }
    </style>
  </head>
  <body>
    <header id="top-header">
      <a href="/">Brand</a>
      <button type="button">Account</button>
    </header>
    <div id="left-nav">
      <a href="/feed">Feed</a>
    </div>
    <div class="main-container">
      <main id="main-content">
        <h1>Discussion title</h1>
        <p>Main post body with enough height to scroll.</p>
      </main>
      <div id="right-sidebar-container">
        <h2>Community Info</h2>
        <p>Right side pane content.</p>
      </div>
    </div>
  </body>
</html>`;

async function configureForUrl(config: Page, extensionId: string, initialUrl: string) {
  await config.addInitScript((url) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    Object.defineProperty(chrome.tabs, "query", {
      value: async (info: chrome.tabs.QueryInfo) => {
        if (!info.active || !info.currentWindow) return query(info);
        const tabs = await query({});
        const target = tabs.find((tab) => tab.url === url);
        return target ? [target] : [];
      },
    });
  }, initialUrl);
  await config.goto("chrome-extension://" + extensionId + "/config.html");
}

test("moved right side pane stays in its custom position after scroll, async widget hydration, idle check, and resize", async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("https://geometry-example.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: PAGE_HTML }),
  );
  await page.goto(URL_UNDER_TEST);

  const sidebar = page.locator("#right-sidebar-container");
  const originalBox = await sidebar.boundingBox();
  expect(originalBox).not.toBeNull();

  // Open layout editor and drag the right side pane 100px to the right.
  const config = await context.newPage();
  await configureForUrl(config, extensionId, URL_UNDER_TEST);
  await config.getByRole("button", { name: "Create layout", exact: true }).click();

  const editor = page.locator("#altview-layout-editor");
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeVisible();

  await sidebar.click({ position: { x: 80, y: 80 } });
  const startX = originalBox!.x + 80;
  const startY = originalBox!.y + 80;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 100, startY, { steps: 8 });
  await page.mouse.up();

  await expect.poll(async () => (await sidebar.boundingBox())!.x).toBeGreaterThan(originalBox!.x + 80);
  const movedX = (await sidebar.boundingBox())!.x;

  // Save the layout (captures fingerprints so healIdle will run on subsequent loads).
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await editor.getByLabel("Layout name").fill("Moved right pane");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();

  // Reload the page and verify the custom view moves the right side pane.
  await page.reload();
  await expect.poll(async () => (await sidebar.boundingBox())!.x).toBeCloseTo(movedX, 0);

  // Immediately scroll down (so the sidebar passes underneath the fixed top header)
  // and hydrate an async iframe + form inside the right sidebar before healIdle fires at ~2s.
  await page.evaluate(() => {
    window.scrollTo(0, 400);
    const side = document.getElementById("right-sidebar-container")!;
    const frame = document.createElement("iframe");
    frame.src = "about:blank";
    frame.style.width = "200px";
    frame.style.height = "120px";
    const form = document.createElement("form");
    form.innerHTML = '<input type="text" aria-label="Search" />';
    side.append(frame, form);
  });

  // Wait past IDLE_MIN_DELAY_MS (2s) so healIdle runs its clean-page check and re-applies.
  await page.waitForTimeout(3000);
  const afterIdleBox = await sidebar.boundingBox();
  expect(afterIdleBox).not.toBeNull();
  expect(afterIdleBox!.x).toBeCloseTo(movedX, 0);

  // Also trigger a resize while scrolled and confirm the pane still stays moved.
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForTimeout(300);
  const afterResizeBox = await sidebar.boundingBox();
  expect(afterResizeBox).not.toBeNull();
  expect(afterResizeBox!.x).toBeCloseTo(movedX, 0);
});
