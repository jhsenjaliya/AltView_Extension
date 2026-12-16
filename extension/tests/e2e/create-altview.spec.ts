import type { BrowserContext, Locator, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { test, expect, openMoreTools } from "./extension-fixture";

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
            if (!input.includes("selected HTML element (<article>)")) throw new Error("Selection was not sent");
            return JSON.stringify({ kind: "emphasis", text: "" });
          },
          destroy() {},
        }),
      },
      configurable: true,
    });
  }, fixture);
  await config.goto("chrome-extension://" + extensionId + "/config.html");
  const toggle = config.getByRole("button", { name: "Create layout", exact: true });
  await toggle.click();
  await expect(config.getByRole("button", { name: "Editing on the page" })).toBeVisible();

  const editor = page.locator("#altview-layout-editor");
  const title = page.getByRole("heading", { name: "Compare tactile switches" });
  const articles = page.locator("shreddit-feed > article");
  await title.click();
  await expect(editor.getByRole("status")).toContainText("<article>");
  // Advanced selection controls stay out of the simple toolbar.
  await expect(editor.getByRole("button", { name: "Select parent" })).toHaveCount(0);
  await expect(editor.getByRole("button", { name: "Select main section" })).toHaveCount(0);

  await openMoreTools(editor);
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

  await title.click();
  // The page's Ask AI opens the panel's prompt; "Apply to" appears because something is selected.
  await expect(config.getByLabel("Apply to")).toBeVisible();
  await editor.getByRole("button", { name: "Ask AI" }).click();
  const scope = config.getByLabel("Apply to");
  const request = config.getByLabel("What would you like to add or improve?");
  await expect(request).toBeFocused();
  await scope.selectOption("selection");
  await request.fill("Make this title bigger and more prominent.");
  await config.getByRole("button", { name: "Preview with on-device AI" }).click();
  await expect(title).toHaveCSS("font-size", "29.28px");
  await config.getByRole("button", { name: "Keep change" }).click();

  // With nothing selected, Add applies to the whole page.
  await page.keyboard.press("Escape");
  await expect(config.getByLabel("Apply to")).toBeHidden();
  const addHeadingIndex = async () => {
    await editor.getByRole("button", { name: "Add ▾" }).click();
    await editor.getByRole("button", { name: "Heading index" }).click();
  };
  await addHeadingIndex();
  const index = page.locator("[data-altview-created]").getByText("On this page", { exact: true });
  await expect(index).toBeVisible();
  await editor.getByRole("button", { name: "Undo" }).click();
  await expect(index).toHaveCount(0);
  await addHeadingIndex();
  await expect(index).toBeVisible();

  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await editor.getByLabel("Layout name").fill("My community feed");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();

  for (let attempt = 0; attempt < 2; attempt++) {
    await page.reload();
    await expect(articles.first()).toHaveAttribute("id", "switches");
    await expect(title).toHaveCSS("font-size", "29.28px");
    await expect(index).toHaveCount(1);
    await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();
  }

  await config.getByRole("button", { name: "Original website" }).click();
  await expect(articles.first()).toHaveAttribute("id", "split");
  await expect(index).toHaveCount(0);
  await config.getByRole("button", { name: "My community feed", exact: true }).click();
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
  await config.getByRole("button", { name: "Create layout", exact: true }).click();
  await expect(config.locator("html")).toHaveAttribute("data-test-closed-window", /^\d+$/);
  await expect(editor.getByRole("button", { name: "Exit layout editor" })).toBeVisible();

  const cards = page.locator("main > article");
  await page.getByRole("heading", { name: "Compare tactile switches" }).click();
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Move earlier" }).click();
  await expect(cards.first()).toHaveAttribute("id", "switches");

  await editor.getByRole("button", { name: "Exit layout editor" }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();
  await expect(cards.first()).toHaveAttribute("id", "split");
  await expect(config.getByRole("button", { name: "Create layout", exact: true })).toBeEnabled();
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
  await config.getByRole("button", { name: "Create layout", exact: true }).click();

  const editor = page.locator("#altview-layout-editor");
  const sidebar = page.locator("#recent-posts");
  const center = page.locator("#split");
  const startingBox = await bounds(sidebar);
  const startingCenter = await bounds(center);
  await sidebar.click({ position: { x: 6, y: 6 } });

  const position = async () => {
    await openMoreTools(editor);
    return editor.getByRole("button", { name: "Move selected element into whitespace" });
  };
  const resize = editor.getByRole("button", { name: "Resize selected element" });
  await expect(await position()).toBeVisible();
  // Moving the card into occupied center content is rejected.
  await dragBy(page, await position(), -150, 0);
  expect(await bounds(sidebar)).toEqual(startingBox);

  // Position preview is real, and Escape must restore it before the pointer is released.
  await dragBy(page, await position(), 88, 0, async () => {
    await expect.poll(async () => (await bounds(sidebar)).x).toBeCloseTo(startingBox.x + 88);
    await page.keyboard.press("Escape");
    expect(await bounds(sidebar)).toEqual(startingBox);
  });
  await dragBy(page, await position(), 88, 0);
  await expect.poll(async () => (await bounds(sidebar)).x).toBeCloseTo(startingBox.x + 88);

  await dragBy(page, resize, 56, 16, async () => {
    await expect.poll(async () => (await bounds(sidebar)).width).toBeCloseTo(startingBox.width + 56);
  });
  await expect.poll(async () => (await bounds(sidebar)).height).toBeCloseTo(startingBox.height + 16);
  await expect(sidebar.getByRole("link")).toBeVisible();

  const changed = editor.locator(".changed");
  await expect(changed).toHaveCount(1);
  await expect(changed).toHaveCSS("border-style", "solid");
  await center.click({ position: { x: 6, y: 6 } });
  expect(await bounds(changed)).toEqual(await bounds(sidebar));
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

  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();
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


/** The advanced editing preference has no settings UI yet; set it the way a future switch would. */
async function enableAdvancedEditing(config: Page) {
  await config.evaluate(async () => {
    const key = "myspace_user_preferences";
    const stored = (await chrome.storage.sync.get(key))[key] ?? {};
    await chrome.storage.sync.set({ [key]: { ...stored, advancedEditing: true } });
  });
}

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

test("reclaims empty tracks on the Reddit home URL and reuses both edits only on compatible pages", async ({ context, extensionId }) => {
  const home = "https://www.reddit.com/?feed=home";
  const alternate = "https://www.reddit.com/r/webdev/new/";
  const markup = `<!doctype html><meta charset="utf-8"><title>Reddit home</title>
    <style>
      body { margin: 35px; font: 16px system-ui; }
      .rail { display:grid; grid-template-columns:220px 100px 180px; }
      .clip { overflow:hidden; }
      .empty { background:#fff; }
      #recent { box-sizing:border-box; width:100%; height:100px; padding:10px; border:1px solid #222; }
      .stack { display:grid; grid-template-rows:100px 70px 90px; width:220px; margin-top:28px; }
      #notes { box-sizing:border-box; height:100px; padding:10px; border:1px solid #222; }
    </style>
    <main>
      <div class="rail">
        <div class="clip"><article id="recent"><h2>Recent posts</h2><a href="#notes">Read notes</a></article></div>
        <div class="empty" id="gutter"></div>
        <aside id="neighbor">Leave this panel in place</aside>
      </div>
      <div class="stack">
        <div class="clip"><section id="notes"><h2>Notes</h2><p>Leave text readable</p></section></div>
        <div class="empty" id="vertical-gap"></div>
        <section id="below">Leave this section in place</section>
      </div>
    </main>`;
  const page = await context.newPage();
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.route("https://www.reddit.com/**", route => route.fulfill({ contentType: "text/html", body: markup }));
  await page.goto(home);
  const config = await context.newPage();
  await configureForUrl(config, extensionId, home);
  await config.getByRole("button", { name: "Create layout", exact: true }).click();
  const editor = page.locator("#altview-layout-editor");
  const recent = page.locator("#recent");
  const gutter = page.locator("#gutter");
  const neighborX = (await bounds(page.locator("#neighbor"))).x;
  const belowY = (await bounds(page.locator("#below"))).y;
  const resize = editor.getByRole("button", { name: "Resize selected element" });

  await recent.click({ position: { x: 6, y: 6 } });
  await dragBy(page, resize, 64, 0, async () => {
    await expect.poll(async () => (await bounds(recent)).width).toBe(284);
    expect((await bounds(gutter)).width).toBe(36);
  });
  expect((await bounds(page.locator("#neighbor"))).x).toBe(neighborX);
  await expect(recent.getByRole("link")).toBeVisible();

  await page.locator("#notes").click({ position: { x: 6, y: 6 } });
  await dragBy(page, resize, 0, 32);
  expect((await bounds(page.locator("#notes"))).height).toBe(132);
  expect((await bounds(page.locator("#vertical-gap"))).height).toBe(38);
  expect((await bounds(page.locator("#below"))).y).toBe(belowY);

  await editor.getByRole("button", { name: "Show original" }).click();
  expect((await bounds(gutter)).width).toBe(100);
  expect((await bounds(page.locator("#vertical-gap"))).height).toBe(70);
  await editor.getByRole("button", { name: "Show draft" }).click();
  await saveLayout(editor, "Other feed pages on reddit.com");

  await page.evaluate(url => history.pushState({}, "", url), alternate);
  await expect.poll(async () => (await bounds(recent)).width).toBe(284);
  await page.evaluate(url => history.pushState({}, "", url), home);
  await expect.poll(async () => (await bounds(recent)).width).toBe(284);
  await page.goto(alternate);
  await expect.poll(async () => (await bounds(recent)).width).toBe(284);
  await expect.poll(async () => (await bounds(page.locator("#vertical-gap"))).height).toBe(38);
  // Another feed whose markup differs: the edits that still find their place apply.
  await page.route("https://www.reddit.com/r/other/", route => route.fulfill({
    contentType: "text/html", body: markup.replace('id="notes"', 'id="different"'),
  }), { times: 1 });
  await page.goto("https://www.reddit.com/r/other/");
  await expect.poll(async () => (await bounds(recent)).width).toBe(284);
  expect((await bounds(page.locator("#vertical-gap"))).height).toBe(70);
  // A post page is another kind of page: nothing applies, even with the same markup.
  await page.goto("https://www.reddit.com/r/other/comments/abc123/a_post/");
  await page.waitForTimeout(2400); // Include all hydration retries.
  expect((await bounds(recent)).width).toBe(220);
  expect((await bounds(page.locator("#vertical-gap"))).height).toBe(70);
  await page.goto(home);
  await expect.poll(async () => (await bounds(gutter)).width).toBe(36);
  expect((await bounds(page.locator("#vertical-gap"))).height).toBe(38);
});

test("widens a clipped Recent Posts rail into the right gutter without shifting the feed", async ({ context, extensionId }) => {
  const url = "https://www.reddit.com/?feed=home";
  const page = await context.newPage();
  await page.setViewportSize({ width: 1665, height: 900 });
  await page.route(url, route => route.fulfill({ contentType: "text/html", body: `<!doctype html>
    <title>Reddit home right rail</title>
    <style>
      body { margin: 56px 0 0; font: 16px system-ui; }
      .grid { display:grid; grid-template-columns:732px 316px; gap:24px; margin-left:433px; width:1072px; }
      #right-sidebar-container { display:flex; position:sticky; height:420px; overflow-x:hidden; overflow-y:auto; }
      #right-sidebar-contents { flex:1; min-width:0; }
      recent-posts { display:block; width:calc(100% + 18px); min-height:800px; background:#eee; }
      main { background:#eee; padding:16px; }
    </style>
    <div class="grid">
      <main id="main-content">
        <div style="display:contents"><h2>Home feed</h2></div>
        <form><button type="button">Feed filters</button></form>
        <shreddit-post style="display:block;padding:12px"><h3>First post</h3></shreddit-post>
      </main>
      <div id="right-sidebar-container"><div id="right-sidebar-contents"><recent-posts></recent-posts></div></div>
      <aside style="display:contents"></aside>
    </div>
    <script>
      const recent = document.querySelector("recent-posts");
      recent.attachShadow({mode:"open"}).innerHTML =
        '<div style="padding:16px"><h3>Recent Posts</h3><p>Latest discussion</p></div>';
      recent.append(document.createTextNode(performance.timeOrigin));
      document.querySelector("shreddit-post").setAttribute("post-id", "t3_" + Math.floor(performance.timeOrigin).toString(36));
    </script>` }));
  await page.goto(url);
  const config = await context.newPage();
  await configureForUrl(config, extensionId, url);
  await enableAdvancedEditing(config);
  await config.getByRole("button", { name: "Create layout", exact: true }).click();
  const editor = page.locator("#altview-layout-editor");
  const recent = page.locator("recent-posts");
  const rail = page.locator("#right-sidebar-container");
  const feed = page.locator("#main-content");
  const original = await bounds(recent);
  const originalFeed = await bounds(feed);

  await page.getByRole("heading", { name: "Recent Posts" }).click();
  // Focusing the heading can scroll the clipped rail by a few pixels.
  await rail.evaluate(node => node.scrollTo(0, 0));
  expect(await bounds(recent)).toEqual(original);
  const position = async () => {
    await openMoreTools(editor);
    return editor.getByRole("button", { name: "Move selected element into whitespace" });
  };
  await dragBy(page, await position(), 48, 0, async () => {
    await expect.poll(async () => (await bounds(recent)).x).toBe(original.x + 48);
    expect((await bounds(recent)).width).toBe(original.width);
  });
  const resize = editor.getByRole("button", { name: "Resize selected element" });
  await dragBy(page, resize, 56, 0, async () => {
    await expect.poll(async () => (await bounds(recent)).width).toBe(original.width + 56);
    expect((await bounds(rail)).width).toBe(original.width + 104);
  });
  await dragBy(page, await position(), 0, 20);
  expect((await bounds(recent)).y).toBe(original.y + 20);
  const bottom = editor.getByRole("button", { name: "Resize from bottom", exact: true });
  await dragBy(page, bottom, 0, 44);
  expect((await bounds(recent)).height).toBe(original.height + 44);
  expect(await rail.evaluate(node => node.scrollHeight)).toBe(original.height + 64);
  expect(await bounds(feed)).toEqual(originalFeed);
  const reset = editor.getByRole("button", { name: "Reset selected block" });
  const picking = editor.getByRole("status");
  const handles = editor.locator(".resize-handle:visible");
  await expect(reset).toBeVisible();
  await page.mouse.click(85, 90);
  await expect(picking).toContainText("Click an element");
  await expect(handles).toHaveCount(0);
  await expect(reset).toBeHidden();
  await expect(editor.locator(".changed:visible")).toHaveCount(1);

  const feedHeading = page.getByRole("heading", { name: "Home feed" });
  await page.getByRole("heading", { name: "First post" }).click();
  await expect(handles).toHaveCount(8);
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Select main section" }).click();
  await expect(editor.getByRole("status")).toContainText("<main> selected");
  await expect(await position()).toBeVisible();
  await expect(handles).toHaveCount(8);
  await dragBy(page, resize, 48, 0);
  expect((await bounds(feed)).width).toBe(originalFeed.width + 48);

  await editor.getByRole("button", { name: "Show original" }).click();
  expect(await bounds(recent)).toEqual(original);
  expect(await bounds(feed)).toEqual(originalFeed);
  await editor.getByRole("button", { name: "Show draft" }).click();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();
  await page.reload();
  await expect.poll(async () => (await bounds(recent)).x).toBe(original.x + 48);
  expect((await bounds(recent)).width).toBe(original.width + 56);
  expect((await bounds(recent)).y).toBe(original.y + 20);
  expect((await bounds(recent)).height).toBe(original.height + 44);
  expect((await bounds(feed)).width).toBe(originalFeed.width + 48);

  // Reopening a saved layout allows reset of one block without losing the other.
  await config.getByRole("button", { name: "Edit on page", exact: true }).click();
  await page.getByRole("heading", { name: "Recent Posts" }).click();
  await expect(reset).toBeVisible();
  await expect(await position()).toBeVisible();
  await expect(handles).toHaveCount(8);
  await reset.click();
  await expect(editor.getByRole("status")).toContainText("Reset that block first");
  expect((await bounds(recent)).x).toBe(original.x + 48);

  // Clicking outside an unarmed selection returns to picking and keeps both edits.
  await page.mouse.click(85, 90);
  await expect(picking).toContainText("Click an element");
  await expect(handles).toHaveCount(0);
  await expect(editor.locator(".changed:visible")).toHaveCount(2);
  await feedHeading.click();
  await reset.click();
  expect(await bounds(feed)).toEqual(originalFeed);
  expect((await bounds(recent)).x).toBe(original.x + 48);
  await expect(reset).toBeHidden();
  await expect(handles).toHaveCount(8);
  await editor.getByRole("button", { name: "Undo" }).click();
  expect((await bounds(feed)).width).toBe(originalFeed.width + 48);
  await reset.click();
  await page.mouse.click(85, 90);
  await page.getByRole("heading", { name: "Recent Posts" }).click();
  await reset.click();
  await expect(editor.locator(".changed:visible")).toHaveCount(0);
  expect(await bounds(feed)).toEqual(originalFeed);
  expect(await bounds(recent)).toEqual(original);
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();
  await page.reload();
  await expect.poll(() => bounds(recent)).toEqual(original);
  expect(await bounds(feed)).toEqual(originalFeed);
});

test("moves in both axes, resizes on every edge, and tracks changed elements while selecting the next one", async ({ context, extensionId }) => {
  const url = "https://www.reddit.com/?feed=home";
  const page = await context.newPage();
  await page.setViewportSize({ width: 1520, height: 900 });
  await page.route(url, route => route.fulfill({ contentType: "text/html", body: `<!doctype html>
    <title>Page layout edges</title>
    <style>
      body { margin: 40px 120px; font: 16px system-ui; }
      .columns { display:grid; grid-template-columns:100px 220px 100px 200px; gap:12px; }
      .rows { display:grid; grid-template-rows:80px 160px 80px 55px; gap:12px; width:220px; margin-top:44px; }
      .clip { overflow:hidden; }
      article { box-sizing:border-box; width:100%; height:100%; padding:12px; border:1px solid #333; }
      h2 { margin:0 0 8px; }
      .spacer { background:#fff; }
    </style>
    <main>
      <div class="columns">
        <div class="spacer" id="left-gap"></div>
        <div class="clip"><article id="wide" style="height:144px"><h2>Width</h2></article></div>
        <div class="spacer" id="right-gap"></div>
        <aside id="adjacent">Adjacent content</aside>
      </div>
      <div class="rows">
        <div class="spacer" id="top-gap"></div>
        <div class="clip"><article id="tall"><h2>Height</h2></article></div>
        <div class="spacer" id="bottom-gap"></div>
        <aside id="following">Following content</aside>
      </div>
    </main>` }));
  await page.goto(url);
  const config = await context.newPage();
  await configureForUrl(config, extensionId, url);
  await config.getByRole("button", { name: "Create layout", exact: true }).click();
  const editor = page.locator("#altview-layout-editor");
  const changed = editor.locator(".changed:visible");
  const position = async () => {
    await openMoreTools(editor);
    return editor.getByRole("button", { name: "Move selected element into whitespace" });
  };
  const edge = (name: string) => editor.getByRole("button", { name: "Resize from " + name, exact: true });
  const wide = page.locator("#wide");
  const tall = page.locator("#tall");
  const start = await bounds(wide);
  const startTall = await bounds(tall);
  const adjacent = await bounds(page.locator("#adjacent"));
  const following = await bounds(page.locator("#following"));

  await wide.click({ position: { x: 6, y: 6 } });
  await expect(editor.locator(".resize-handle:visible")).toHaveCount(8);
  // Pressing and dragging the selected block itself positions it, like the Position handle.
  await dragBy(page, wide, -32, 0, async () => {
    await expect.poll(() => bounds(wide)).toEqual({ ...start, x: start.x - 32 });
  });
  await expect(changed).toHaveCount(1);
  await expect(changed).toHaveCSS("border-style", "solid");
  await dragBy(page, edge("left"), -24, 0);
  expect(await bounds(wide)).toEqual({ ...start, x: start.x - 56, width: start.width + 24 });
  await dragBy(page, edge("right"), 52, 0);
  expect(await bounds(wide)).toEqual({ ...start, x: start.x - 56, width: start.width + 76 });
  expect((await bounds(page.locator("#right-gap"))).width).toBe(80);
  await dragBy(page, edge("left"), 8, 0);
  await dragBy(page, edge("right"), -12, 0);
  expect(await bounds(wide)).toEqual({ ...start, x: start.x - 48, width: start.width + 56 });
  expect(await bounds(page.locator("#adjacent"))).toEqual(adjacent);

  await tall.click({ position: { x: 6, y: 6 } });
  await expect(changed).toHaveCount(1);
  expect(await bounds(changed)).toEqual(await bounds(wide));
  await dragBy(page, await position(), 0, 36);
  expect(await bounds(tall)).toEqual({ ...startTall, y: startTall.y + 36 });
  await dragBy(page, edge("top"), 0, -58);
  expect(await bounds(tall)).toEqual({ ...startTall, y: startTall.y - 22, height: startTall.height + 58 });
  await dragBy(page, edge("bottom"), 0, 28);
  expect(await bounds(tall)).toEqual({ ...startTall, y: startTall.y - 22, height: startTall.height + 86 });
  await dragBy(page, edge("top"), 0, 10);
  await dragBy(page, edge("bottom"), 0, -8);
  expect(await bounds(tall)).toEqual({ ...startTall, y: startTall.y - 12, height: startTall.height + 68 });
  expect(await bounds(page.locator("#following"))).toEqual(following);
  await expect(changed).toHaveCount(2);

  await editor.getByRole("button", { name: "Show original" }).click();
  await expect(changed).toHaveCount(0);
  expect(await bounds(wide)).toEqual(start);
  expect(await bounds(tall)).toEqual(startTall);
  await editor.getByRole("button", { name: "Show draft" }).click();
  await expect(changed).toHaveCount(2);
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(changed).toHaveCount(0);
  await page.reload();
  await expect.poll(() => bounds(wide)).toEqual({ ...start, x: start.x - 48, width: start.width + 56 });
  expect(await bounds(tall)).toEqual({ ...startTall, y: startTall.y - 12, height: startTall.height + 68 });
  await expect(changed).toHaveCount(0);
});

for (const url of [
  "https://www.reddit.com/r/MechanicalKeyboards/comments/layout-pilot/?sort=old",
  "https://layout-example.com/notes",
]) {
  test(`creates and replays an exact-page layout at ${url}`, async ({ context, extensionId }) => {
    const markup = (await readFile("tests/fixtures/reddit-community-feed.html", "utf8"))
      .replace(/<\/?shreddit-feed[^>]*>/g, "");
    const page = await context.newPage();
    await page.route(new URL(url).origin + "/**", route => route.fulfill({ contentType: "text/html", body: markup }));
    await page.goto(url);
    const config = await context.newPage();
    await configureForUrl(config, extensionId, url);
    await config.getByRole("button", { name: "Create layout", exact: true }).click();
    const editor = page.locator("#altview-layout-editor");
    await expect(editor.getByRole("button", { name: "Exit layout editor" })).toBeVisible();
    const articles = page.locator("main > article");
    await articles.nth(1).click({ position: { x: 6, y: 6 } });
    await openMoreTools(editor);
    await editor.getByRole("button", { name: "Move earlier" }).click();
    await expect(articles.first()).toHaveAttribute("id", "switches");
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();
    await page.reload();
    await expect(articles.first()).toHaveAttribute("id", "switches");
    // A layout made for this page only does not follow the user to other pages, whatever their
    // structure; reuse across pages is chosen on save (covered below).
    await page.route(new URL("/another-page", url).href, route => route.fulfill({
      contentType: "text/html", body: markup.replace("<main>", '<main style="display:grid">'),
    }));
    await page.goto(new URL("/another-page", url).href);
    await page.waitForTimeout(2400); // Include all hydration retries.
    await expect(articles.first()).toHaveAttribute("id", "split");
    if (new URL(url).hostname !== "www.reddit.com") await expect(editor).toHaveCount(0);
  });
}

async function openExactPage(context: BrowserContext, extensionId: string, url: string, markup: string) {
  const page = await context.newPage();
  await page.route(new URL(url).origin + "/**", route => route.fulfill({ contentType: "text/html", body: markup }));
  await page.goto(url);
  const config = await context.newPage();
  await configureForUrl(config, extensionId, url);
  return { page, config, editor: page.locator("#altview-layout-editor") };
}

async function saveLayout(editor: Locator, appliesTo?: string, name?: string) {
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  // New layouts apply to this page only unless the form says otherwise.
  await expect(editor.getByRole("radio", { name: "This page only" })).toBeChecked();
  if (appliesTo) await editor.getByRole("radio", { name: appliesTo }).check();
  if (name) await editor.getByLabel("Layout name").fill(name);
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();
}

async function storedEdits(config: Page): Promise<{ kind: string; preset?: object }[]> {
  return await config.evaluate(async () => {
    const values = await chrome.storage.local.get(null);
    const key = Object.keys(values).find((name) => /^altview_layout:[a-z0-9-]+$/.test(name));
    return key ? (values[key] as { layout: { edits: { kind: string; preset?: object }[] } }).layout.edits : [];
  });
}

test("hides, collapses and restyles elements, merges style changes and restores the page", async ({ context, extensionId }) => {
  const markup = (await readFile("tests/fixtures/reddit-community-feed.html", "utf8")).replace(/<\/?shreddit-feed[^>]*>/g, "");
  const { page, config, editor } = await openExactPage(context, extensionId, "https://layout-example.com/simple-edits", markup);
  await config.getByRole("button", { name: "Create layout", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeVisible();

  const guide = page.locator("#guide");
  const split = page.locator("#split");
  const switches = page.locator("#switches");

  await page.getByRole("heading", { name: "Guide to keycaps" }).click();
  await editor.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(guide).toBeHidden();

  await page.getByRole("heading", { name: "Build a split keyboard" }).click();
  await editor.getByRole("button", { name: "Collapse", exact: true }).click();
  await expect(split).toBeHidden();
  const toggle = page.getByRole("button", { name: "Show Build a split keyboard" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(split).toBeVisible();
  await expect(page.getByRole("button", { name: "Hide Build a split keyboard" })).toHaveAttribute("aria-expanded", "true");
  // Opening and closing a collapsed block at view time is not an edit: one Undo removes the collapse.
  await editor.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("[data-altview-created]")).toHaveCount(0);
  await expect(split).toBeVisible();
  await page.getByRole("heading", { name: "Build a split keyboard" }).click();
  await editor.getByRole("button", { name: "Collapse", exact: true }).click();
  await expect(split).toBeHidden();

  await page.getByRole("heading", { name: "Compare tactile switches" }).click();
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Larger text" }).click();
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Larger text" }).click();
  await expect(switches.locator("h2")).toHaveCSS("font-size", "28.8px");
  await expect(switches.locator("p")).toHaveCSS("font-size", "19.2px");
  await openMoreTools(editor);
  await editor.getByLabel("Width").selectOption("narrow");
  await expect(switches).toHaveCSS("max-width", "672px");
  await openMoreTools(editor);
  await editor.getByLabel("Spacing").selectOption("roomy");
  await expect(switches).toHaveCSS("line-height", "34.56px");
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Smaller text" }).click();
  await expect(switches.locator("h2")).toHaveCSS("font-size", "26.4px");
  await editor.getByRole("button", { name: "Reset selected block" }).click();
  await expect(switches.locator("h2")).toHaveCSS("font-size", "24px");
  await editor.getByRole("button", { name: "Undo" }).click();
  await expect(switches.locator("h2")).toHaveCSS("font-size", "26.4px");

  await editor.getByRole("button", { name: "Show original" }).click();
  await expect(guide).toBeVisible();
  await expect(split).toBeVisible();
  await expect(switches.locator("h2")).toHaveCSS("font-size", "24px");
  await editor.getByRole("button", { name: "Show draft" }).click();
  await expect(guide).toBeHidden();
  await expect(split).toBeHidden();

  await saveLayout(editor);
  // Repeated style changes to one element are stored as a single edit.
  const edits = await storedEdits(config);
  expect(edits.map((edit) => edit.kind)).toEqual(["hide", "collapse", "style"]);
  expect(edits[2].preset).toEqual({ textSize: 1, width: "narrow", spacing: "roomy" });

  await page.reload();
  await expect(guide).toBeHidden();
  await expect(split).toBeHidden();
  await expect(switches.locator("h2")).toHaveCSS("font-size", "26.4px");
  await expect(switches).toHaveCSS("max-width", "672px");
  await page.getByRole("button", { name: "Show Build a split keyboard" }).click();
  await expect(split).toBeVisible();

  await config.getByRole("button", { name: "Original website" }).click();
  await expect(guide).toBeVisible();
  await expect(split).toBeVisible();
  await expect(page.locator("[data-altview-created]")).toHaveCount(0);
  await expect(switches.locator("h2")).toHaveCSS("font-size", "24px");
  expect(await switches.getAttribute("style")).toBeNull();
  expect(await guide.getAttribute("style")).toBeNull();
  await config.getByRole("button", { name: "My layout", exact: true }).click();
  await expect(guide).toBeHidden();
  await expect(split).toBeHidden();
});

test("reader mode and themes replay after reload, never invert media and restore on exit and Show original", async ({ context, extensionId }) => {
  const markup = (await readFile("tests/fixtures/reddit-community-feed.html", "utf8")).replace(/<\/?shreddit-feed[^>]*>/g, "")
    .replace("<h2>Build a split keyboard</h2>", '<h2>Build a split keyboard</h2><img id="pic" alt="" width="40" height="40" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">');
  const { page, config, editor } = await openExactPage(context, extensionId, "https://layout-example.com/reader", markup);
  await page.setViewportSize({ width: 1300, height: 800 });
  const aside = page.locator("aside");
  const heading = page.getByRole("heading", { name: "r/MechanicalKeyboards" });
  const main = page.locator("main");
  const create = config.getByRole("button", { name: "Create layout", exact: true });
  const reader = editor.getByRole("button", { name: "Reader mode" });
  const filter = (selector: string) => page.locator(selector).evaluate((node) => getComputedStyle(node).filter);
  const asideBox = await aside.boundingBox();
  expect(asideBox).not.toBeNull();

  // Exiting without saving puts the page back exactly.
  await create.click();
  await reader.click();
  await expect(reader).toHaveAttribute("aria-pressed", "true");
  await expect(aside).toBeHidden();
  await expect(heading).toBeHidden();
  await editor.getByRole("button", { name: "Exit layout editor" }).click();
  await expect(aside).toBeVisible();
  await expect(heading).toBeVisible();
  expect(await aside.boundingBox()).toEqual(asideBox);
  expect(await aside.getAttribute("style")).toBeNull();

  await expect(create).toBeEnabled();
  await create.click();
  await reader.click();
  await editor.getByLabel("Theme").selectOption("dark");
  const article = await main.boundingBox();
  expect(article!.width).toBeLessThanOrEqual(704.5);
  expect(article!.x + article!.width / 2).toBeCloseTo(650, 0);
  expect(await filter("html")).toContain("invert(1)");
  // Photos are flipped back, so they are not turned into negatives.
  expect(await filter("#pic")).toContain("invert(1)");
  await editor.getByRole("button", { name: "Show original" }).click();
  await expect(aside).toBeVisible();
  expect(await filter("html")).toBe("none");
  await editor.getByRole("button", { name: "Show draft" }).click();
  await expect(aside).toBeHidden();
  expect(await filter("html")).toContain("invert(1)");
  await editor.getByLabel("Theme").selectOption("sepia");
  expect(await filter("html")).toContain("sepia(");
  expect(await filter("html")).not.toContain("invert");
  await saveLayout(editor);
  expect((await storedEdits(config)).map((edit) => edit.kind)).toEqual(["page"]);

  await page.reload();
  await expect(aside).toBeHidden();
  await expect(heading).toBeHidden();
  expect(await filter("html")).toContain("sepia(");
  expect((await main.boundingBox())!.width).toBeLessThanOrEqual(704.5);

  await config.getByRole("button", { name: "Original website" }).click();
  await expect(aside).toBeVisible();
  await expect(heading).toBeVisible();
  expect(await filter("html")).toBe("none");
  await expect(page.locator("style[data-altview-created]")).toHaveCount(0);
  expect(await aside.boundingBox()).toEqual(asideBox);
  await config.getByRole("button", { name: "My layout", exact: true }).click();
  await expect(aside).toBeHidden();
});

test("adds a note from the page's Add menu with its own text field and keeps it after reload", async ({ context, extensionId }) => {
  const markup = (await readFile("tests/fixtures/reddit-community-feed.html", "utf8")).replace(/<\/?shreddit-feed[^>]*>/g, "");
  const { page, config, editor } = await openExactPage(context, extensionId, "https://layout-example.com/note", markup);
  await config.getByRole("button", { name: "Create layout", exact: true }).click();
  await editor.getByRole("button", { name: "Add ▾" }).click();
  await expect(editor.getByText("Adds to the whole page.")).toBeVisible();
  await editor.getByRole("button", { name: "Note…" }).click();
  await editor.getByLabel("Note text").fill("Remember the switch review");
  await editor.getByRole("button", { name: "Add note" }).click();
  const note = page.locator("[data-altview-created]").getByText("Remember the switch review");
  await expect(note).toBeVisible();
  await saveLayout(editor);
  await page.reload();
  await expect(note).toBeVisible();
  await config.getByRole("button", { name: "Original website" }).click();
  await expect(note).toHaveCount(0);
});

async function plainMarkup(): Promise<string> {
  return (await readFile("tests/fixtures/reddit-community-feed.html", "utf8")).replace(/<\/?shreddit-feed[^>]*>/g, "");
}

async function openSite(context: BrowserContext, extensionId: string, url: string, markup: string) {
  const opened = await openExactPage(context, extensionId, url, markup);
  const articles = opened.page.locator("main > article");
  return { ...opened, articles };
}

async function createLayout(config: Page, editor: Locator, make: () => Promise<void>, appliesTo?: string, name?: string) {
  await config.getByRole("button", { name: "Create layout", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeVisible();
  await make();
  await saveLayout(editor, appliesTo, name);
}

test("a layout for all of a website applies on its other pages, without the page's structure, on any host", async ({ context, extensionId }) => {
  const markup = await plainMarkup();
  const { page, config, editor, articles } = await openSite(context, extensionId, "https://sitewide-example.com/notes", markup);
  await createLayout(config, editor, async () => {
    await articles.nth(1).click({ position: { x: 6, y: 6 } });
    await openMoreTools(editor);
    await editor.getByRole("button", { name: "Move earlier" }).click();
    await expect(articles.first()).toHaveAttribute("id", "switches");
  }, "All of sitewide-example.com", "Whole site");

  // Another page of the same website, built differently, picks it up on a host AltView has no special case for.
  const other = "https://sitewide-example.com/other-page";
  await page.route(other, route => route.fulfill({ contentType: "text/html", body: markup.replace("<main>", '<main style="display:grid">') }));
  await page.goto(other);
  await expect(articles.first()).toHaveAttribute("id", "switches");
  await expect(editor).toHaveCount(1);
  expect(await config.evaluate(async () => {
    const values = await chrome.storage.local.get(null);
    return Object.entries(values).filter(([key]) => key.startsWith("altview_layout:"))
      .map(([, record]) => (record as { appliesTo: string }).appliesTo);
  })).toEqual(["site"]);
});

test("a layout for this page only does not follow the user to the website's other pages", async ({ context, extensionId }) => {
  const markup = await plainMarkup();
  const { page, config, editor, articles } = await openSite(context, extensionId, "https://onepage-example.com/notes", markup);
  await createLayout(config, editor, async () => {
    await articles.nth(1).click({ position: { x: 6, y: 6 } });
    await openMoreTools(editor);
    await editor.getByRole("button", { name: "Move earlier" }).click();
  });
  await page.reload();
  await expect(articles.first()).toHaveAttribute("id", "switches");
  await page.route("https://onepage-example.com/other-page", route => route.fulfill({ contentType: "text/html", body: markup }));
  await page.goto("https://onepage-example.com/other-page");
  await page.waitForTimeout(1500);
  await expect(articles.first()).toHaveAttribute("id", "split");
  await expect(editor).toHaveCount(0);
  await page.goto("https://onepage-example.com/notes");
  await expect(articles.first()).toHaveAttribute("id", "switches");
});

test("keeps several layouts on one page and switches between them from the panel", async ({ context, extensionId }) => {
  const markup = await plainMarkup();
  const { page, config, editor, articles } = await openSite(context, extensionId, "https://two-layouts-example.com/notes", markup);
  await createLayout(config, editor, async () => {
    await articles.nth(1).click({ position: { x: 6, y: 6 } });
    await openMoreTools(editor);
    await editor.getByRole("button", { name: "Move earlier" }).click();
  }, undefined, "Reordered");
  // A second layout does not replace the first one.
  await expect(config.getByRole("button", { name: "Create layout", exact: true })).toBeEnabled();
  await createLayout(config, editor, async () => {
    await page.getByRole("heading", { name: "Guide to keycaps" }).click();
    await editor.getByRole("button", { name: "Hide", exact: true }).click();
    await expect(page.locator("#guide")).toBeHidden();
  }, "All of two-layouts-example.com", "Without guide");

  // The page shows what was just saved; the panel lists both layouts and Original website.
  await expect(page.locator("#guide")).toBeHidden();
  await expect(articles.first()).toHaveAttribute("id", "split");
  const reordered = config.getByRole("button", { name: "Reordered", exact: true });
  const withoutGuide = config.getByRole("button", { name: "Without guide", exact: true });
  await expect(reordered).toBeVisible();
  await expect(withoutGuide).toHaveAttribute("aria-pressed", "true");
  await reordered.click();
  await expect(articles.first()).toHaveAttribute("id", "switches");
  await expect(page.locator("#guide")).toBeVisible();
  await expect(reordered).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(articles.first()).toHaveAttribute("id", "switches");
  await withoutGuide.click();
  await expect(page.locator("#guide")).toBeHidden();
  await config.getByRole("button", { name: "Original website", exact: true }).click();
  await expect(page.locator("#guide")).toBeVisible();
  await expect(articles.first()).toHaveAttribute("id", "split");

  // Each card says where it applies and the second one is editable on the page.
  await expect(config.locator(".layout-card").filter({ hasText: "Reordered" })).toContainText("This page");
  await expect(config.locator(".layout-card").filter({ hasText: "Without guide" })).toContainText("All of two-layouts-example.com");
  await config.locator(".layout-card").filter({ hasText: "Reordered" }).getByRole("button", { name: "Edit on page" }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeVisible();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByLabel("Layout name")).toHaveValue("Reordered");
  await expect(editor.getByRole("radio", { name: "This page only" })).toBeChecked();
});

for (const withAddress of [true, false]) {
  test(`applies a layout saved by an older version ${withAddress ? "with" : "without"} its page address`, async ({ context, extensionId }) => {
    const markup = await plainMarkup();
    const url = "https://migrated-example.com/notes";
    const { page, config, editor, articles } = await openSite(context, extensionId, url, markup);
    await createLayout(config, editor, async () => {
      await articles.nth(1).click({ position: { x: 6, y: 6 } });
      await openMoreTools(editor);
      await editor.getByRole("button", { name: "Move earlier" }).click();
    });
    // Turn the saved data back into what the previous version stored.
    await config.evaluate(async (indexed) => {
      const values = await chrome.storage.local.get(null);
      const id = Object.keys(values).find((key) => key.startsWith("altview_layout:"))!;
      const record = values[id] as { pageKey: string; url: string; layout: unknown };
      await chrome.storage.local.remove([id, "altview_site_layouts:migrated-example.com", "altview_layout_migration"]);
      await chrome.storage.local.set({
        [record.pageKey]: record.layout, [record.pageKey + ":view"]: { choice: "custom", paused: false },
        ...(indexed ? { [record.pageKey + ":site"]: record.url } : {}),
      });
    }, withAddress);
    await page.reload();
    await expect(articles.first()).toHaveAttribute("id", "switches");
    await expect.poll(() => config.evaluate(async () => {
      const values = await chrome.storage.local.get(null);
      return Object.entries(values).filter(([key]) => key.startsWith("altview_layout:"))
        .map(([, record]) => (record as { appliesTo: string }).appliesTo);
    })).toEqual(["page"]);
    // The older keys stay in place as a fallback.
    expect(await config.evaluate(async () => Object.keys(await chrome.storage.local.get(null))
      .filter((key) => key.startsWith("altview_url_layout:")).length)).toBeGreaterThan(0);
    await page.reload();
    await expect(articles.first()).toHaveAttribute("id", "switches");
  });
}
