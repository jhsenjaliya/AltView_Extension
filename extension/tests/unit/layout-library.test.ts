import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LayoutLibrary } from "../../src/settings/layout-library";
import { initializeLayoutAuthoring } from "../../src/settings/layout-authoring";
import { renderCreateStatus } from "../../src/settings/create-status";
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
  expect(document.getElementById("createAltViewStatus")!.textContent).toContain("off for this website");

  toggle.checked = true;
  library.render();
  expect(use().disabled).toBe(false);
});

const status = () => document.getElementById("createAltViewStatus")!.textContent;
const startButton = () => document.getElementById("createAltView") as HTMLButtonElement;
const buttonLabel = () => document.getElementById("createAltViewLabel")!.textContent;

it("has one status line and no manual enhance, hint or back-to-page controls", () => {
  expect(document.querySelectorAll('[role="status"][id^="createAltView"]')).toHaveLength(1);
  for (const id of ["createAltViewHint", "createAltViewBackToPage", "createAltViewEnhanceMode", "createAltViewManage",
    "createAltViewIndex", "createAltViewEmphasis", "createAltViewNote"]) {
    expect(document.getElementById(id), id).toBeNull();
  }
  expect(document.getElementById("createAltViewAIStatus")).not.toBeNull();
  expect(startButton().textContent).toContain("Create layout");
});

it("shows one labelled button and one status for each page state", async () => {
  const key = await pageLayoutKey(url);
  const stored: Record<string, unknown> = {};
  vi.stubGlobal("chrome", {
    storage: { local: { get: vi.fn(async () => stored) }, onChanged: { addListener: vi.fn() } },
    runtime: { sendMessage: vi.fn(async () => ({ ok: true })) },
  });
  const toggle = document.getElementById("siteAlternateViewEnabled") as HTMLInputElement;
  toggle.disabled = false;
  toggle.checked = true;
  const library = new LayoutLibrary(sites(), () => ({ id: 7, url }));
  await library.refresh();
  expect(buttonLabel()).toBe("Create layout");
  expect(startButton().disabled).toBe(false);
  expect(status()).toBe("Create a layout for this page.");

  Object.assign(stored, { [key]: layout, [key + ":site"]: url });
  await library.refresh();
  expect(buttonLabel()).toBe("Edit this page’s layout");
  expect(startButton().disabled).toBe(false);
  expect(status()).toContain("This page already has a layout");

  toggle.checked = false;
  library.render();
  expect(startButton().disabled).toBe(true);
  expect(status()).toContain("off for this website");
});

it("shows a transient message first and editing state while the page editor is open", async () => {
  vi.stubGlobal("chrome", {
    tabs: { query: vi.fn(async () => []), get: vi.fn(async () => { throw new Error("No tab with id: 7"); }), sendMessage: vi.fn() },
    runtime: {},
  });
  startButton().dataset.status = "Create a layout for this page.";
  startButton().dataset.transient = "Reload the page and try again.";
  renderCreateStatus();
  expect(status()).toBe("Reload the page and try again.");
  startButton().dataset.transient = "";
  startButton().dataset.editing = "true";
  renderCreateStatus();
  expect(status()).toContain("Editing on the page");
  startButton().dataset.editing = "false";
  renderCreateStatus();
  expect(status()).toBe("Create a layout for this page.");
});

it("does not leave an unhandled rejection when Create layout cannot read the tab", async () => {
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
  startButton().click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(unhandled).not.toHaveBeenCalled();
  expect(status()).toContain("Could not open the page editor");
  process.off("unhandledRejection", unhandled);
});

it("shows Apply to only while the page has a selection and focuses the prompt on Ask AI", async () => {
  const state = (patch: object) => ({
    ok: true, state: { active: true, askRequest: 0, selection: null, revision: 1, saved: null, original: false,
      preview: false, session: "s", ...patch },
  });
  let reply = state({});
  vi.stubGlobal("chrome", {
    tabs: { query: vi.fn(async () => []), get: vi.fn(async () => ({ id: 7, url })), sendMessage: vi.fn(async () => reply) },
    runtime: {},
  });
  initializeLayoutAuthoring(() => ({ id: 7, url }));
  const field = document.getElementById("createAltViewScopeField")!;
  const ask = document.getElementById("createAltViewEnhance")!;
  await vi.waitFor(() => expect(ask.hidden).toBe(false));
  expect(field.hidden).toBe(true);
  expect(startButton().disabled).toBe(true);
  expect(buttonLabel()).toBe("Editing on the page");

  reply = state({ selection: "<article>", revision: 2 });
  await vi.waitFor(() => expect(field.hidden).toBe(false), { timeout: 2000 });
  const prompt = document.getElementById("createAltViewPrompt")!;
  expect(document.activeElement).not.toBe(prompt);
  reply = state({ selection: "<article>", revision: 3, askRequest: 1 });
  await vi.waitFor(() => expect(document.activeElement).toBe(prompt), { timeout: 2000 });
  reply = state({ revision: 4, askRequest: 1 });
  await vi.waitFor(() => expect(field.hidden).toBe(true), { timeout: 2000 });
});
