import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LayoutLibrary } from "../../src/settings/layout-library";
import { initializeLayoutAuthoring } from "../../src/settings/layout-authoring";
import { pageLayoutKey, type SavedLayout } from "../../src/shared/layout-authoring";

const url = "https://example.com/docs";
const layout: SavedLayout = { version: 1, name: "Docs", edits: [{ kind: "enhance", target: null, enhancement: { kind: "headings" } }] };

function loadConfigPage(): void {
  const html = readFileSync(resolve(process.cwd(), "config.html"), "utf8");
  const body = new DOMParser().parseFromString(html, "text/html").body;
  document.body.replaceChildren(...Array.from(body.childNodes).filter((node) => (node as Element).tagName !== "SCRIPT"));
}

function sites() {
  return {
    selectedDomain: "example.com", currentDomain: "example.com", supportsBuiltIn: false, enabled: true,
    setLayoutDomains: vi.fn(),
  } as never;
}

beforeEach(() => loadConfigPage());
afterEach(() => vi.unstubAllGlobals());

it("re-renders card buttons when only the site switch changes", async () => {
  const key = await pageLayoutKey(url);
  const stored = { [key]: layout, [key + ":site"]: "https://example.com/docs", [key + ":view"]: { choice: "custom", paused: true } };
  vi.stubGlobal("chrome", {
    storage: { local: { get: vi.fn(async () => stored) }, onChanged: { addListener: vi.fn() } },
    runtime: { sendMessage: vi.fn(async () => ({ ok: true })) },
  });
  const toggle = document.getElementById("siteAlternateViewEnabled") as HTMLInputElement;
  toggle.disabled = false;
  toggle.checked = true;
  const library = new LayoutLibrary(sites(), () => ({ id: 7, url }));
  await library.refresh();
  const use = () => document.querySelector<HTMLButtonElement>('[data-layout-action$="use"]')!;
  expect(use().disabled).toBe(false);

  toggle.checked = false;
  library.render();
  expect(use().disabled).toBe(true);
  expect((document.getElementById("createAltView") as HTMLButtonElement).disabled).toBe(true);
  expect(document.getElementById("createAltViewHint")!.textContent).toContain("off for this website");

  toggle.checked = true;
  library.render();
  expect(use().disabled).toBe(false);
});

it("does not leave an unhandled rejection when Back to page cannot read the tab", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  vi.stubGlobal("chrome", {
    tabs: {
      query: vi.fn(async () => []), get: vi.fn(async () => { throw new Error("No tab with id: 7"); }),
      sendMessage: vi.fn(async () => undefined),
    },
    runtime: {},
  });
  initializeLayoutAuthoring(() => ({ id: 7, url }));
  (document.getElementById("createAltViewBackToPage") as HTMLButtonElement).click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(unhandled).not.toHaveBeenCalled();
  process.off("unhandledRejection", unhandled);
});
