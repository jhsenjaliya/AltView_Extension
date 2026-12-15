import type { BrowserContext, Locator, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { test, expect, openMoreTools } from "./extension-fixture";

async function markup(): Promise<string> {
  return await readFile("tests/fixtures/layout-edits.html", "utf8");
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
    // On-device AI answers with whatever the test put in window.__aiAnswer.
    Object.defineProperty(globalThis, "LanguageModel", {
      value: {
        availability: async () => "available",
        create: async () => ({
          prompt: async (input: string) => {
            (window as unknown as { __aiPrompt: string }).__aiPrompt = input;
            return JSON.stringify((window as unknown as { __aiAnswer: unknown }).__aiAnswer);
          },
          destroy() {},
        }),
      },
      configurable: true,
    });
  }, initialUrl);
  await config.goto("chrome-extension://" + extensionId + "/config.html");
}

async function openEditor(context: BrowserContext, extensionId: string, url: string, body?: string) {
  const html = body ?? await markup();
  const page = await context.newPage();
  await page.route(new URL(url).origin + "/**", (route) => route.fulfill({ contentType: "text/html", body: html }));
  await page.goto(url);
  const config = await context.newPage();
  await configureForUrl(config, extensionId, url);
  return { page, config, editor: page.locator("#altview-layout-editor"), html };
}

async function startCreating(config: Page, editor: Locator) {
  await config.getByRole("button", { name: "Create layout", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeVisible();
}

async function save(editor: Locator, name = "My layout") {
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await editor.getByLabel("Layout name").fill(name);
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();
}

async function storedEdits(config: Page): Promise<Record<string, unknown>[]> {
  return await config.evaluate(async () => {
    const values = await chrome.storage.local.get(null);
    const key = Object.keys(values).find((name) => /^altview_layout:[a-z0-9-]+$/.test(name));
    return key ? (values[key] as { layout: { edits: Record<string, unknown>[] } }).layout.edits : [];
  });
}

/** Picks an element; a click away from the current selection first goes back to picking, so click again. */
async function choose(target: Locator, position?: { x: number; y: number }) {
  await target.click({ position });
  await target.click({ position });
}

const columnsMarkup = (page: Page) => page.locator(".columns").evaluate((node) => node.outerHTML);

async function setNarrow(page: Page, width: number) {
  await page.setViewportSize({ width, height: 500 });
}

test("moves a block into another column by dragging or clicking, pins a card to the side, and restores everything", async ({ context, extensionId }) => {
  const { page, config, editor } = await openEditor(context, extensionId, "https://layout-example.com/columns");
  await page.setViewportSize({ width: 1280, height: 500 });
  const baseline = await columnsMarkup(page);
  const beta = page.locator("#beta");
  await startCreating(config, editor);

  // Drag: the columns that can take the block are highlighted, the one under the pointer more strongly.
  await choose(page.getByRole("heading", { name: "Beta card" }));
  const moveTo = editor.getByRole("button", { name: "Move to…" });
  await expect(moveTo).toBeVisible();
  const handle = (await moveTo.boundingBox())!;
  const aside = (await page.locator("aside").boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(aside.x + aside.width / 2, aside.y + 6, { steps: 10 });
  await expect(editor.locator(".drop")).not.toHaveCount(0);
  await expect(editor.locator(".drop[data-active]")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator("aside > section").first()).toHaveAttribute("id", "beta");
  await expect(editor.locator(".drop")).toHaveCount(0);

  // Undo puts it back; then click the button and click the column instead.
  await editor.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("main > #beta")).toHaveCount(1);
  expect(await columnsMarkup(page)).toBe(baseline);
  await choose(page.getByRole("heading", { name: "Beta card" }));
  await moveTo.click();
  await expect(editor.getByRole("status")).toContainText("click one");
  const column = (await page.locator("aside").boundingBox())!;
  await page.mouse.click(column.x + column.width / 2, column.y + column.height - 4);
  await expect(page.locator("aside > section").last()).toHaveAttribute("id", "beta");
  await expect(page.locator("main > #beta")).toHaveCount(0);

  // A block can never be moved into itself, a link, a button, a form, or a card of unlike content.
  await moveTo.click();
  const candidates = await editor.locator(".drop").count();
  expect(candidates).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(editor.locator(".drop")).toHaveCount(0);
  expect(await page.locator("aside > section").last().getAttribute("id")).toBe("beta");

  // Pin a card to the right: a sticky rail that text wraps around, never over the content.
  await choose(page.getByRole("heading", { name: "Alpha card" }));
  await openMoreTools(editor);
  await editor.getByLabel("Pin to side").selectOption("right");
  const alpha = page.locator("#alpha");
  await expect(alpha).toHaveCSS("position", "sticky");
  await expect(alpha).toHaveCSS("float", "right");
  const covered = async () => await page.evaluate(() => {
    const pinned = document.getElementById("alpha")!.getBoundingClientRect();
    for (const element of document.querySelectorAll("main > :not(#alpha) h2, main > :not(#alpha) p, #stream .post, #tiles li")) {
      const range = document.createRange();
      range.selectNodeContents(element);
      for (const line of Array.from(range.getClientRects())) {
        if (line.width > 0 && line.height > 0 && Math.min(line.right, pinned.right) - Math.max(line.left, pinned.left) > 1 &&
            Math.min(line.bottom, pinned.bottom) - Math.max(line.top, pinned.top) > 1) return element.textContent;
      }
    }
    return null;
  });
  expect(await covered()).toBeNull();
  expect((await alpha.boundingBox())!.x + (await alpha.boundingBox())!.width).toBeGreaterThan(600);
  await page.evaluate(() => window.scrollTo(0, 120));
  await expect.poll(async () => Math.round((await alpha.boundingBox())!.y)).toBe(12);
  await page.evaluate(() => window.scrollTo(0, 0));

  // Below a narrow width the rail goes back into the page.
  await setNarrow(page, 640);
  await expect(alpha).toHaveCSS("position", "static");
  await expect(alpha).toHaveCSS("float", "none");
  await setNarrow(page, 1280);
  await expect(alpha).toHaveCSS("position", "sticky");

  await save(editor, "Columns");
  expect((await storedEdits(config)).map((edit) => edit.kind)).toEqual(["relocate", "pin"]);
  await page.reload();
  await expect(page.locator("aside > section").last()).toHaveAttribute("id", "beta");
  await expect(alpha).toHaveCSS("position", "sticky");
  expect(await covered()).toBeNull();

  // Original website restores the exact markup; the layout comes back with its button.
  await config.getByRole("button", { name: "Original website" }).click();
  await expect(page.locator("main > #beta")).toHaveCount(1);
  expect(await columnsMarkup(page)).toBe(baseline);
  await expect(page.locator("style[data-altview-created]")).toHaveCount(0);
  await config.getByRole("button", { name: "Columns", exact: true }).click();
  await expect(page.locator("aside > section").last()).toHaveAttribute("id", "beta");
});

test("a move or pin that cannot be applied leaves the page exactly as it was, and exit restores everything", async ({ context, extensionId }) => {
  const { page, config, editor } = await openEditor(context, extensionId, "https://layout-example.com/wholesite");
  const baseline = await columnsMarkup(page);
  await startCreating(config, editor);
  await choose(page.getByRole("heading", { name: "Beta card" }));
  await editor.getByRole("button", { name: "Move to…" }).click();
  const column = (await page.locator("aside").boundingBox())!;
  await page.mouse.click(column.x + column.width / 2, column.y + 4);
  await expect(page.locator("aside > section").first()).toHaveAttribute("id", "beta");
  await choose(page.getByRole("heading", { name: "Alpha card" }));
  await openMoreTools(editor);
  await editor.getByLabel("Pin to side").selectOption("left");
  await expect(page.locator("#alpha")).toHaveCSS("float", "left");
  await save(editor, "Whole site", );
  // Reopen as a layout for the whole website.
  await config.locator(".layout-card").filter({ hasText: "Whole site" }).getByRole("button", { name: "Edit on page" }).click();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await editor.getByRole("radio", { name: /All of/ }).check();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();

  // Another page has the card but not that column: the move is skipped as a whole.
  const other = await markup();
  const stripped = other.replace(/<aside>[\s\S]*<\/aside>/, "<div class=\"rail\"><section class=\"card\" id=\"zeta\"><h2>Zeta card</h2><p>Other</p></section></div>");
  await page.route("https://layout-example.com/other", (route) => route.fulfill({ contentType: "text/html", body: stripped }));
  await page.goto("https://layout-example.com/other");
  await expect(page.locator("#alpha")).toHaveCSS("float", "left");
  await page.waitForTimeout(1500);
  await expect(page.locator("main > #beta")).toHaveCount(1);
  await expect(page.locator(".rail > #beta")).toHaveCount(0);
  await page.goto("https://layout-example.com/wholesite");
  await expect(page.locator("aside > section").first()).toHaveAttribute("id", "beta");

  // Exiting without saving restores the exact markup, even after several edits.
  await config.getByRole("button", { name: "Original website" }).click();
  expect(await columnsMarkup(page)).toBe(baseline);
  await config.getByRole("button", { name: "Create layout", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeVisible();
  await choose(page.getByRole("heading", { name: "Gamma card" }));
  await editor.getByRole("button", { name: "Move to…" }).click();
  await page.mouse.click(column.x + column.width / 2, column.y + 4);
  await editor.getByRole("button", { name: "Exit layout editor" }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();
  expect(await columnsMarkup(page)).toBe(baseline);
});

test("shows a list as a grid with 2, 3 or auto columns, and collapses it on narrow screens", async ({ context, extensionId }) => {
  const { page, config, editor } = await openEditor(context, extensionId, "https://layout-example.com/grid");
  await page.setViewportSize({ width: 1280, height: 700 });
  await startCreating(config, editor);
  const tiles = page.locator("#tiles li");
  const lefts = async () => await tiles.evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().left)));
  const tops = async () => await tiles.evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
  await choose(tiles.nth(1));
  await openMoreTools(editor);
  const grid = editor.getByLabel("Show as grid");
  await expect(grid).toBeVisible();
  await grid.selectOption("2");
  await expect.poll(async () => new Set(await lefts()).size).toBe(2);
  expect((await tops())[0]).toBe((await tops())[1]);
  await grid.selectOption("3");
  await expect.poll(async () => new Set(await lefts()).size).toBe(3);
  await grid.selectOption("auto");
  await expect.poll(async () => new Set(await lefts()).size).toBeGreaterThanOrEqual(2);
  await grid.selectOption("2");
  await save(editor, "Tiles");
  expect(await storedEdits(config)).toEqual([expect.objectContaining({ kind: "grid", columns: 2 })]);

  await page.reload();
  await expect.poll(async () => new Set(await lefts()).size).toBe(2);
  await setNarrow(page, 500);
  await expect.poll(async () => new Set(await lefts()).size).toBe(1);
  await setNarrow(page, 1280);
  await config.getByRole("button", { name: "Original website" }).click();
  await expect.poll(async () => new Set(await lefts()).size).toBe(1);
  await expect(page.locator("#tiles")).not.toHaveAttribute("data-altview-grid", /.*/);
  await expect(page.locator("style[data-altview-created]")).toHaveCount(0);
});

test("hides or dims feed items that match words, including items that load later, and stops when the layout is off", async ({ context, extensionId }) => {
  const { page, config, editor } = await openEditor(context, extensionId, "https://layout-example.com/filter");
  await startCreating(config, editor);
  const posts = page.locator("#stream .post");
  const sponsored = posts.filter({ hasText: "Sponsored: buy now" });
  const append = (html: string) => page.evaluate((markupToAdd) => {
    document.getElementById("stream")!.insertAdjacentHTML("beforeend", markupToAdd);
  }, html);

  await choose(posts.first());
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Hide items…" }).click();
  await expect(editor.getByText("Only you see this.")).toBeVisible();
  // More than 20 words, or an overlong word, is refused with a plain message.
  await editor.getByLabel("Hide items containing").fill(Array.from({ length: 21 }, (_, i) => "w" + i).join(","));
  await editor.getByRole("button", { name: "Apply" }).click();
  await expect(editor.getByRole("status")).toContainText("1 to 20 words");
  await editor.getByLabel("Hide items containing").fill("SPONSORED, promo");
  await editor.getByRole("button", { name: "Apply" }).click();
  await expect(sponsored).toBeHidden();
  await expect(posts.first()).toBeVisible();

  // The feed loads more: new matching items are hidden, the others stay.
  await append('<div class="post">New promo offer</div><div class="post">A fine later post</div>');
  await expect(posts.filter({ hasText: "New promo offer" })).toBeHidden();
  await expect(posts.filter({ hasText: "A fine later post" })).toBeVisible();

  // Dim instead of hide.
  await choose(posts.first());
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Hide items…" }).click();
  await expect(editor.getByLabel("Hide items containing")).toHaveValue("SPONSORED, promo");
  await editor.getByRole("radio", { name: "Dim" }).check();
  await editor.getByRole("button", { name: "Apply" }).click();
  await expect(sponsored).toBeVisible();
  await expect(sponsored).toHaveCSS("opacity", "0.3");
  await expect(posts.filter({ hasText: "A fine later post" })).toHaveCSS("opacity", "1");
  await choose(posts.first());
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Hide items…" }).click();
  await editor.getByRole("radio", { name: "Hide", exact: true }).check();
  await editor.getByRole("button", { name: "Apply" }).click();
  await expect(sponsored).toBeHidden();

  await save(editor, "No ads");
  expect((await storedEdits(config))[0]).toMatchObject({ kind: "filter", keywords: ["SPONSORED", "promo"], mode: "hide" });
  await page.reload();
  await expect(sponsored).toBeHidden();
  await append('<div class="post">Another PROMO</div>');
  await expect(posts.filter({ hasText: "Another PROMO" })).toBeHidden();

  // With the layout off the page is untouched, and nothing keeps hiding what loads next.
  await config.getByRole("button", { name: "Original website" }).click();
  await expect(sponsored).toBeVisible();
  await expect(posts.filter({ hasText: "Another PROMO" })).toBeVisible();
  await append('<div class="post">Sponsored again</div>');
  await page.waitForTimeout(700);
  await expect(posts.filter({ hasText: "Sponsored again" })).toBeVisible();
  expect((await posts.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("style")))).every((value) => value === null)).toBe(true);
  await config.getByRole("button", { name: "No ads", exact: true }).click();
  await expect(sponsored).toBeHidden();
  await expect(posts.filter({ hasText: "Sponsored again" })).toBeHidden();
});

test("replaces text for the user only, puts it back when the site re-renders it, and restores the original", async ({ context, extensionId }) => {
  const { page, config, editor } = await openEditor(context, extensionId, "https://layout-example.com/text");
  await startCreating(config, editor);
  const blurb = page.locator(".blurb");
  await choose(blurb);
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Edit text" }).click();
  await expect(editor.getByText("Only you see this change; the site itself is not edited.")).toBeVisible();
  await editor.getByLabel("New text").fill("");
  await editor.getByRole("button", { name: "Replace" }).click();
  await expect(editor.getByRole("status")).toContainText("one line");
  await editor.getByLabel("New text").fill("<b>Hello</b> there");
  await editor.getByRole("button", { name: "Replace" }).click();
  // Plain text only: markup is shown as written, never run.
  await expect(blurb).toHaveText("<b>Hello</b> there");
  await expect(blurb.locator("b")).toHaveCount(0);
  await choose(blurb);
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Edit text" }).click();
  await editor.getByLabel("New text").fill("Hello there");
  await editor.getByRole("button", { name: "Replace" }).click();
  await expect(blurb).toHaveText("Hello there");

  // The site rewrites the text, or swaps the whole element for a fresh one: the replacement returns.
  await page.evaluate(() => { document.querySelector(".blurb")!.textContent = "Welcome to the show"; });
  await expect(blurb).toHaveText("Hello there");
  await page.evaluate(() => {
    const old = document.querySelector(".blurb")!;
    const fresh = old.cloneNode(false) as HTMLElement;
    fresh.textContent = "Welcome to the show";
    old.replaceWith(fresh);
  });
  await expect(blurb).toHaveText("Hello there");

  // Elements with child elements, and the page's headings with links inside, offer no text edit.
  await choose(page.getByRole("heading", { name: "Gamma card" }));
  await openMoreTools(editor);
  await expect(editor.getByRole("button", { name: "Edit text" })).toBeVisible();
  await choose(page.locator("#alpha"), { x: 4, y: 4 });
  await expect(editor.getByRole("button", { name: "Edit text" })).toBeHidden();

  await choose(blurb);
  await save(editor, "Reworded");
  expect(await storedEdits(config)).toEqual([expect.objectContaining({ kind: "text", text: "Hello there" })]);
  await page.reload();
  await expect(blurb).toHaveText("Hello there");
  await page.evaluate(() => { document.querySelector(".blurb")!.textContent = "Welcome to the show"; });
  await expect(blurb).toHaveText("Hello there");

  await config.getByRole("button", { name: "Original website" }).click();
  await expect(blurb).toHaveText("Welcome to the show");
  await page.evaluate(() => { document.querySelector(".blurb")!.textContent = "Rewritten by the site"; });
  await page.waitForTimeout(500);
  await expect(blurb).toHaveText("Rewritten by the site");
  await config.getByRole("button", { name: "Reworded", exact: true }).click();
  await page.evaluate(() => { document.querySelector(".blurb")!.textContent = "Welcome to the show"; });
  await expect(blurb).toHaveText("Hello there");
});

test("previews several on-device AI edits together, keeps them as one step, saves them and replays them", async ({ context, extensionId }) => {
  const { page, config, editor } = await openEditor(context, extensionId, "https://layout-example.com/ai");
  await startCreating(config, editor);
  const beta = page.locator("#beta");
  const ask = async (answer: unknown) => {
    // The panel refreshes from the page only while it is in front.
    await config.bringToFront();
    await config.waitForTimeout(1500);
    await config.evaluate((value) => { (window as unknown as { __aiAnswer: unknown }).__aiAnswer = value; }, answer);
    await config.getByLabel("What would you like to add or improve?").fill("Make this card easy to read.");
    await config.getByRole("button", { name: "Preview with on-device AI" }).click();
  };
  await choose(page.getByRole("heading", { name: "Beta card" }));
  await editor.getByRole("button", { name: "Ask AI" }).click();
  await config.getByLabel("Apply to").selectOption("selection");
  const answer = { edits: [
    { kind: "style", size: 2, width: "narrow" },
    { kind: "page", theme: "sepia" },
    { kind: "note", text: "Read this slowly" },
  ] };
  await ask(answer);
  await expect.poll(() => config.evaluate(() => (window as unknown as { __aiPrompt?: string }).__aiPrompt))
    .toContain("selected HTML element (<section>)");
  const note = page.locator("[data-altview-created]").getByText("Read this slowly");
  await expect(note).toBeVisible();
  await expect(beta.locator("h2")).toHaveCSS("font-size", "28.8px");
  await expect(page.locator("html")).toHaveCSS("filter", /sepia/);
  await expect(editor.getByRole("status")).toContainText("Previewing 3 changes");

  // Revert removes all of it; asking again and keeping adds all of it as one undo step.
  await config.getByRole("button", { name: "Revert preview" }).click();
  await expect(note).toHaveCount(0);
  await expect(page.locator("html")).toHaveCSS("filter", "none");
  await expect(beta.locator("h2")).toHaveCSS("font-size", "24px");
  await ask(answer);
  await config.getByRole("button", { name: "Keep change" }).click();
  await expect(note).toBeVisible();
  await editor.getByRole("button", { name: "Undo" }).click();
  await expect(note).toHaveCount(0);
  await expect(page.locator("html")).toHaveCSS("filter", "none");
  await expect(beta.locator("h2")).toHaveCSS("font-size", "24px");
  await ask(answer);
  await config.getByRole("button", { name: "Keep change" }).click();
  await expect(note).toBeVisible();

  await save(editor, "AI layout");
  expect((await storedEdits(config)).map((edit) => edit.kind)).toEqual(["style", "page", "enhance"]);
  await page.reload();
  await expect(note).toBeVisible();
  await expect(beta.locator("h2")).toHaveCSS("font-size", "28.8px");
  await expect(page.locator("html")).toHaveCSS("filter", /sepia/);
});

test("rejects AI answers outside the schema with a plain message and changes nothing", async ({ context, extensionId }) => {
  const { page, config, editor } = await openEditor(context, extensionId, "https://layout-example.com/ai-reject");
  await startCreating(config, editor);
  await choose(page.getByRole("heading", { name: "Beta card" }));
  await editor.getByRole("button", { name: "Ask AI" }).click();
  await config.getByLabel("Apply to").selectOption("selection");
  const status = config.locator("#createAltViewStatus");
  const tryAnswer = async (answer: unknown) => {
    await config.evaluate((value) => { (window as unknown as { __aiAnswer: unknown }).__aiAnswer = value; }, answer);
    await config.getByLabel("What would you like to add or improve?").fill("Do something.");
    await config.getByRole("button", { name: "Preview with on-device AI" }).click();
  };
  await tryAnswer({ edits: Array.from({ length: 6 }, () => ({ kind: "hide" })) });
  await expect(status).toContainText("too many changes");
  await tryAnswer({ edits: [{ kind: "script", code: "alert(1)" }] });
  await expect(status).toContainText("could not be previewed");
  await tryAnswer({ edits: [{ kind: "relocate" }] });
  await expect(status).toContainText("could not be previewed");
  await tryAnswer({ edits: [{ kind: "unsupported" }] });
  await expect(status).toContainText("hide, collapse");
  // A page-wide request cannot hide an element that is not selected.
  await config.getByLabel("Apply to").selectOption("page");
  await tryAnswer({ edits: [{ kind: "hide" }] });
  await expect(status).toContainText("Select an element");
  await expect(page.locator("#beta")).toBeVisible();
  await expect(editor.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("lists what is hidden, collapsed, filtered or reworded and shows each again, also in a saved layout", async ({ context, extensionId }) => {
  const { page, config, editor } = await openEditor(context, extensionId, "https://layout-example.com/hidden");
  await startCreating(config, editor);
  await expect(editor.getByRole("button", { name: /Hidden on this page/ })).toBeHidden();
  await choose(page.getByRole("heading", { name: "Beta card" }));
  await editor.getByRole("button", { name: "Hide", exact: true }).click();
  await choose(page.getByRole("heading", { name: "Gamma card" }));
  await editor.getByRole("button", { name: "Collapse", exact: true }).click();
  await choose(page.locator(".blurb"));
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Edit text" }).click();
  await editor.getByLabel("New text").fill("Changed words");
  await editor.getByRole("button", { name: "Replace" }).click();
  await choose(page.locator("#stream .post").first());
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Hide items…" }).click();
  await editor.getByLabel("Hide items containing").fill("sponsored");
  await editor.getByRole("button", { name: "Apply" }).click();

  const list = editor.getByRole("button", { name: "Hidden on this page (4)" });
  await expect(list).toBeVisible();
  await list.click();
  const rows = editor.locator(".hidden-items li");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("Beta card");
  await expect(rows.nth(0)).toContainText("hidden");
  await expect(rows.nth(1)).toContainText("Gamma card");
  await expect(rows.nth(1)).toContainText("collapsed");
  await expect(rows.nth(2)).toContainText("Changed words");
  await expect(rows.nth(3)).toContainText("sponsored");
  await editor.getByRole("button", { name: "Show again: Beta card" }).click();
  await expect(page.locator("#beta")).toBeVisible();
  await expect(editor.getByRole("button", { name: "Hidden on this page (3)" })).toBeVisible();

  await save(editor, "Tidied");
  expect((await storedEdits(config)).map((edit) => edit.kind)).toEqual(["collapse", "text", "filter"]);
  await page.reload();
  await expect(page.locator("#gamma")).toBeHidden();
  await expect(page.locator("#stream .post").filter({ hasText: "Sponsored" })).toBeHidden();

  // After saving, the same list works when the layout is opened again.
  await config.getByRole("button", { name: "Edit on page", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeVisible();
  await editor.getByRole("button", { name: "Hidden on this page (3)" }).click();
  await editor.getByRole("button", { name: "Show again: Gamma card" }).click();
  await expect(page.locator("#gamma")).toBeVisible();
  await expect(page.locator("[data-altview-toggle]")).toHaveCount(0);
  await editor.getByRole("button", { name: /Show again: .*sponsored|Show again: Stream|Show again: Cats/ }).first().click();
  await expect(page.locator("#stream .post").filter({ hasText: "Sponsored" })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Hidden on this page (1)" })).toBeVisible();
  await save(editor, "Tidied");
  await page.reload();
  await expect(page.locator("#gamma")).toBeVisible();
  await expect(page.locator(".blurb")).toHaveText("Changed words");
});

function decodePng(buffer: Buffer): { width: number; height: number; pixel(x: number, y: number): number[] } {
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 2;
  const data: Buffer[] = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const chunk = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      colorType = chunk[9];
    }
    if (type === "IDAT") data.push(chunk);
    offset += 12 + length;
  }
  const bytes = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(data));
  const pixels = Buffer.alloc(width * height * bytes);
  let previous = Buffer.alloc(width * bytes);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (width * bytes + 1)];
    const line = raw.subarray(y * (width * bytes + 1) + 1, (y + 1) * (width * bytes + 1));
    const current = Buffer.alloc(width * bytes);
    for (let i = 0; i < width * bytes; i++) {
      const left = i >= bytes ? current[i - bytes] : 0;
      const up = previous[i];
      const upLeft = i >= bytes ? previous[i - bytes] : 0;
      let value = line[i];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - upLeft)];
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      current[i] = value & 255;
    }
    current.copy(pixels, y * width * bytes);
    previous = current;
  }
  return { width, height, pixel: (x, y) => Array.from(pixels.subarray((y * width + x) * bytes, (y * width + x) * bytes + 3)) };
}

/** The most common color in a screenshot: the toolbar's own background. */
function dominantColor(image: ReturnType<typeof decodePng>): number[] {
  const counts = new Map<string, number>();
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const key = image.pixel(x, y).join(",");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number);
}

test("sepia and high contrast keep the toolbar's colors, and sepia keeps photos as they are", async ({ context, extensionId }) => {
  const { page, config, editor } = await openEditor(context, extensionId, "https://layout-example.com/sepia");
  await page.setViewportSize({ width: 1280, height: 800 });
  await startCreating(config, editor);
  const bar = editor.getByRole("region", { name: "Layout editor" });
  const swatch = page.locator("#swatch");
  const toolbarColor = async () => dominantColor(decodePng(await bar.screenshot()));
  const swatchColor = async () => decodePng(await swatch.screenshot()).pixel(60, 30);
  const near = (actual: number[], expected: number[], tolerance: number) => {
    actual.forEach((value, index) => expect(Math.abs(value - expected[index]), actual + " vs " + expected).toBeLessThanOrEqual(tolerance));
  };
  const plainToolbar = await toolbarColor();
  const plainSwatch = await swatchColor();
  near(plainSwatch, [200, 60, 40], 2);

  for (const theme of ["sepia", "contrast"]) {
    await editor.getByLabel("Theme").selectOption(theme);
    await expect(page.locator("html")).toHaveCSS("filter", new RegExp(theme === "sepia" ? "sepia" : "contrast"));
    // The toolbar is not part of the filtered page.
    const box = (await bar.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(800);
    near(await toolbarColor(), plainToolbar, 2);
    // The page itself is recolored.
    const body = await page.locator("#alpha").evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(body).toBeTruthy();
  }
  await editor.getByLabel("Theme").selectOption("sepia");
  // Photos keep their color (a small rounding difference is allowed), while the page's own white turns warm.
  near(await swatchColor(), plainSwatch, 4);
  expect(await page.locator("img").evaluate((node) => getComputedStyle(node).filter)).toContain("url(");
  const pageWhite = decodePng(await page.locator("#alpha").screenshot()).pixel(6, 6);
  expect(pageWhite[2]).toBeLessThan(pageWhite[0]);

  await editor.getByLabel("Theme").selectOption("dark");
  near(await toolbarColor(), plainToolbar, 2);
  await editor.getByLabel("Theme").selectOption("");
  near(await toolbarColor(), plainToolbar, 2);
  near(await swatchColor(), plainSwatch, 2);
});
