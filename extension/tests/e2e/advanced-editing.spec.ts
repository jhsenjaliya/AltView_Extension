import type { BrowserContext, Locator, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { test, expect, openMoreTools } from "./extension-fixture";

const url = "https://layout-example.com/advanced";

async function open(context: BrowserContext, extensionId: string) {
  const html = await readFile("tests/fixtures/layout-edits.html", "utf8");
  const page = await context.newPage();
  await page.route("https://layout-example.com/**", (route) => route.fulfill({ contentType: "text/html", body: html }));
  await page.goto(url);
  const config = await context.newPage();
  await config.addInitScript((initialUrl) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    Object.defineProperty(chrome.tabs, "query", {
      value: async (info: chrome.tabs.QueryInfo) => {
        if (!info.active || !info.currentWindow) return query(info);
        const tabs = await query({});
        const target = tabs.find((tab) => tab.url === initialUrl);
        return target ? [target] : [];
      },
    });
  }, url);
  await config.goto("chrome-extension://" + extensionId + "/config.html");
  return { page, config, editor: page.locator("#altview-layout-editor") };
}

async function choose(target: Locator) {
  await target.click();
  await target.click();
}

const advancedSwitch = (config: Page) => config.getByRole("switch", { name: "Advanced editing" });

test("advanced editing is off by default and shows no advanced controls", async ({ context, extensionId }) => {
  const { config, editor } = await open(context, extensionId);
  await expect(advancedSwitch(config)).not.toBeChecked();
  await expect(config.locator("#siteAdvanced")).toBeHidden();
  // The switch sits just above "Request a feature", which stays last.
  const order = await config.locator("#advancedSection, #featureRequest").evaluateAll((nodes) => nodes.map((node) => node.id));
  expect(order).toEqual(["advancedSection", "featureRequest"]);
  await config.getByRole("button", { name: "Create layout", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Select parent" })).toBeHidden();
  await expect(editor.getByRole("button", { name: /All edits/ })).toBeHidden();
});

test("custom CSS applies on a page, and is removed at once when turned off", async ({ context, extensionId }) => {
  const { page, config } = await open(context, extensionId);
  await expect(page.locator("#beta")).toBeVisible();
  await advancedSwitch(config).check();
  const area = config.locator("#siteAdvanced");
  await expect(area).toBeVisible();
  await area.locator("summary").click();
  await config.locator("#siteCssCode").fill("#beta { display: none !important; }");
  await config.locator("#siteCssEnabled").check();
  await config.getByRole("button", { name: "Save CSS" }).click();
  await expect(page.locator("#beta")).toBeHidden();
  // It survives a reload, before any layout code runs.
  await page.reload();
  await expect(page.locator("#beta")).toBeHidden();

  await config.locator("#siteCssEnabled").uncheck();
  await expect(page.locator("#beta")).toBeVisible();
  await config.locator("#siteCssEnabled").check();
  await expect(page.locator("#beta")).toBeHidden();

  // Advanced editing off: the area disappears and the CSS stops, but stays saved.
  await advancedSwitch(config).uncheck();
  await expect(area).toBeHidden();
  await expect(page.locator("#beta")).toBeVisible();
  const saved = await config.evaluate(async () => (await chrome.storage.local.get("altview_site_css:layout-example.com"))["altview_site_css:layout-example.com"]);
  expect(saved).toEqual({ code: "#beta { display: none !important; }", enabled: true });

  // The global AltView switch also stops it.
  await advancedSwitch(config).check();
  await expect(page.locator("#beta")).toBeHidden();
  await config.getByRole("switch", { name: "Enable AltView" }).uncheck({ force: true });
  await expect(page.locator("#beta")).toBeVisible();
});

test("user JavaScript explains the permission and the Chrome switch it needs", async ({ context, extensionId }) => {
  const { config } = await open(context, extensionId);
  await advancedSwitch(config).check();
  await config.locator("#siteAdvanced summary").click();
  await expect(config.locator("#siteJsWarning")).toContainText("Only run code you trust");
  await expect(config.locator("#siteJsState")).toContainText("extra permission");
  await expect(config.getByRole("button", { name: /Allow user scripts/ })).toBeVisible();
});

test("the edit list names every edit and removes the one you pick", async ({ context, extensionId }) => {
  const { page, config, editor } = await open(context, extensionId);
  await advancedSwitch(config).check();
  await config.getByRole("button", { name: "Create layout", exact: true }).click();
  await expect(editor.getByRole("region", { name: "Layout editor" })).toBeVisible();
  await expect(editor.getByRole("button", { name: /All edits/ })).toBeHidden();
  await choose(page.getByRole("heading", { name: "Beta card" }));
  await editor.getByRole("button", { name: "Hide", exact: true }).click();
  await choose(page.getByRole("heading", { name: "Gamma card" }));
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Larger text" }).click();
  await openMoreTools(editor);
  await editor.getByRole("button", { name: "Larger text" }).click();
  await openMoreTools(editor);
  await expect(editor.getByRole("button", { name: "Select parent" })).toBeVisible();

  await editor.getByRole("button", { name: "All edits (2)" }).click();
  const rows = editor.locator(".edit-items li");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Hide ‘Beta card’");
  await expect(rows.nth(1)).toContainText("Text size +2 on ‘Gamma card’");
  await editor.getByRole("button", { name: "Remove: Hide ‘Beta card’" }).click();
  await expect(page.locator("#beta")).toBeVisible();
  await expect(editor.getByRole("button", { name: "All edits (1)" })).toBeVisible();
  await expect(rows).toHaveCount(1);
});
