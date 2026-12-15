import path from "node:path";
import {
  chromium,
  expect,
  test as base,
  type BrowserContext,
  type Locator,
} from "@playwright/test";

const EXTENSION_PATH = path.resolve(process.cwd(), "dist");

export const test = base.extend<{
  context: BrowserContext;
  extensionId: string;
}>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      // MYVIEW_HEADED=1 shows the browser, e.g. for opt-in live Google runs.
      headless: process.env.MYVIEW_HEADED !== "1",
      args: [
        `--disable-extensions-except=${path.resolve(EXTENSION_PATH)}`,
        `--load-extension=${path.resolve(EXTENSION_PATH)}`,
      ],
    });

    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent("serviceworker");
    }
    const extensionId = serviceWorker.url().split("/")[2];
    if (!extensionId) {
      throw new Error(`Unable to resolve extension id from ${serviceWorker.url()}`);
    }
    await use(extensionId);
  },
});

export { expect };

/** Opens the "⋯" menu of the selected element's toolbar, where the less common actions live. */
export async function openMoreTools(editor: Locator): Promise<void> {
  const more = editor.getByRole("button", { name: "More actions for the selection" });
  if (await more.getAttribute("aria-expanded") !== "true") await more.click();
}
