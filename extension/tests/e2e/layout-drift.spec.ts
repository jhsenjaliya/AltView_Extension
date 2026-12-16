import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { test, expect } from "./extension-fixture";

const URL_UNDER_TEST = "https://drift-example.com/feed";

// Real time is used throughout: the idle check runs 2 s after load, the first repair attempt and the
// verification on the next load are not held back by the 60 s gap between attempts, so nothing needs a mocked clock.

async function fixture(name: string): Promise<string> {
  return await readFile("tests/fixtures/" + name, "utf8");
}

/** Redirects the extension's page picker to the tab under test, as the other layout specs do. */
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

interface StoredLayout { id: string; layout: { edits: unknown[]; fingerprints?: Record<string, unknown> } }

async function storedLayouts(page: Page): Promise<StoredLayout[]> {
  return await page.evaluate(async () => {
    const values = await chrome.storage.local.get(null);
    return Object.keys(values).filter((key) => /^altview_layout:[a-z0-9-]+$/.test(key)).map((key) => values[key] as StoredLayout);
  });
}

interface StoredRebind { state: "pending" | "confirmed" }

/** Rebinds of every shape of the site's heal state. */
async function storedRebinds(page: Page): Promise<StoredRebind[]> {
  return await page.evaluate(async () => {
    const values = await chrome.storage.local.get(null);
    const rebinds: StoredRebind[] = [];
    for (const key of Object.keys(values).filter((name) => name.startsWith("altview_heal:"))) {
      const shapes = (values[key] as { shapes?: Record<string, { rebinds?: Record<string, StoredRebind> }> }).shapes ?? {};
      for (const shape of Object.values(shapes)) rebinds.push(...Object.values(shape.rebinds ?? {}));
    }
    return rebinds;
  });
}

/**
 * Gives the content scripts of the tab under test an on-device model that picks the candidate labelled `label`
 * (or "none"), and counts its prompts. It lives in the extension's isolated world, so it lasts until the next load.
 */
async function stubModelInTab(config: Page, label: string): Promise<void> {
  await config.evaluate(async ({ url, label }) => {
    const [tab] = (await chrome.tabs.query({})).filter((candidate) => candidate.url === url);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id! },
      world: "ISOLATED",
      args: [label],
      func: (wanted: string) => {
        const state = globalThis as unknown as { __altviewPrompts: number };
        state.__altviewPrompts = 0;
        Object.defineProperty(globalThis, "LanguageModel", {
          configurable: true,
          value: {
            availability: async () => "available",
            create: async () => ({
              prompt: async (input: string) => {
                state.__altviewPrompts++;
                const lines = input.split("\n").filter((line) => /^\d+\. /.test(line));
                const index = lines.findIndex((line) => line.includes(`label "${wanted}"`));
                return JSON.stringify({ choice: index < 0 ? "none" : index + 1 });
              },
              destroy() {},
            }),
          },
        });
      },
    });
  }, { url: URL_UNDER_TEST, label });
}

/** Prompts the stubbed model has answered on the tab under test since it was stubbed. */
async function modelPrompts(config: Page): Promise<number> {
  return await config.evaluate(async (url) => {
    const [tab] = (await chrome.tabs.query({})).filter((candidate) => candidate.url === url);
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id! },
      world: "ISOLATED",
      func: () => (globalThis as unknown as { __altviewPrompts?: number }).__altviewPrompts ?? -1,
    });
    return result.result as number;
  }, URL_UNDER_TEST);
}

// Two ways the digest block loses its id. When the whole feed gains a wrapper, the block keeps its parent and
// siblings and is a clear winner by the rules alone (about 0.76, leading by 0.2), so no model is involved.
// When only the block gains a wrapper it loses its parent and siblings while its old siblings keep theirs
// (about 0.75 against 0.68), so it is close and the on-device model judges; here a stub plays the model.
for (const { name, afterFixture, model } of [
  { name: "its feed gains a wrapper", afterFixture: "drift-feed-after.html", model: false },
  { name: "only that block gains a wrapper", afterFixture: "drift-feed-after-single-wrap.html", model: true },
] as const) test(`a saved view survives the site restructuring its page (${name}): repaired in the background, applied on the next load`, async ({ context, extensionId }) => {
  const [before, after] = await Promise.all([fixture("drift-feed-before.html"), fixture(afterFixture)]);
  let served = before;

  const page = await context.newPage();
  await page.route("https://drift-example.com/**", (route) => route.fulfill({ contentType: "text/html", body: served }));
  await page.goto(URL_UNDER_TEST);
  const config = await context.newPage();
  await configureForUrl(config, extensionId, URL_UNDER_TEST);

  // 1. Save a view that hides the digest block, then see it hidden and stored with fingerprints.
  const editor = page.locator("#altview-layout-editor");
  await config.getByRole("button", { name: "Create layout", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeVisible();
  const heading = page.getByRole("heading", { name: "Weekly digest" });
  await heading.click();
  await heading.click();
  await editor.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(page.locator("#digest")).toBeHidden();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await editor.getByLabel("Layout name").fill("Quiet feed");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeHidden();
  await expect(page.locator("#digest")).toBeHidden();
  await expect.poll(async () => (await storedLayouts(config)).length).toBe(1);
  const [saved] = await storedLayouts(config);
  expect(saved.layout.edits).toHaveLength(1);
  expect(Object.keys(saved.layout.fingerprints ?? {})).not.toHaveLength(0);
  expect(await storedRebinds(config)).toEqual([]);

  // 2. The site restructures: the block loses its id and gains a wrapper. The view is skipped, so the
  //    block shows, and it keeps showing: nothing is rearranged late. Repair runs quietly in the background.
  served = after;
  await page.reload();
  // The repair waits for the page to be idle at least 2 s after load, so the stub is in place well before it.
  if (model) await stubModelInTab(config, "Weekly digest");
  const digest = page.getByRole("heading", { name: "Weekly digest" });
  await expect(digest).toBeVisible();
  await expect(page.locator("#digest")).toHaveCount(0);
  await expect.poll(async () => (await storedRebinds(config)).map(({ state }) => state), { timeout: 15_000 }).toEqual(["pending"]);
  if (model) expect(await modelPrompts(config)).toBe(1);
  await expect(digest).toBeVisible();
  await page.waitForTimeout(5_000);
  await expect(digest).toBeVisible();
  expect((await storedRebinds(config)).map(({ state }) => state)).toEqual(["pending"]);

  // 3. The next load applies the repaired view and, at its idle check, confirms the repair.
  await page.reload();
  await expect(digest).toBeHidden();
  await expect.poll(async () => (await storedRebinds(config)).map(({ state }) => state), { timeout: 15_000 }).toEqual(["confirmed"]);
  await expect(digest).toBeHidden();

  const centre = await context.newPage();
  await configureForUrl(centre, extensionId, URL_UNDER_TEST);
  await expect(centre.getByText("Repaired automatically after the site changed")).toBeVisible();
});
