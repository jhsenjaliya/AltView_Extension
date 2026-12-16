import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LayoutLibrary } from "../../src/settings/layout-library";
import { initializeLayoutAuthoring } from "../../src/settings/layout-authoring";
import { renderCreateStatus } from "../../src/settings/create-status";
import { pageLayoutKey, type SavedLayout } from "../../src/shared/layout-authoring";
import { MIGRATION_KEY, siteIndexKey, type LayoutRecord } from "../../src/shared/layout-store";
import { emptyShape, giveUp, healKey, shapeKey, type HealState, type ShapeState } from "../../src/shared/heal-store";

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

const done = { [MIGRATION_KEY]: { version: 2, skipped: [] } };

async function saved(patch: Partial<LayoutRecord> = {}, name = "Docs"): Promise<LayoutRecord> {
  return { layout: { ...layout, name }, url, domain: "example.com", appliesTo: "page", enabled: true, savedAt: 1,
    pageKey: await pageLayoutKey(url), ...patch };
}
afterEach(() => vi.unstubAllGlobals());

it("re-renders card buttons when only the site switch changes", async () => {
  const key = await pageLayoutKey(url);
  const stored = { ...done, "altview_layout:docs": await saved(), [key + ":view"]: { choice: "custom", paused: true } };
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
  const stored: Record<string, unknown> = { ...done };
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

  Object.assign(stored, { "altview_layout:docs": await saved(), [siteIndexKey("example.com")]: [] });
  await library.refresh();
  // A page that has layouts still offers a new one; changing one happens from its card.
  expect(buttonLabel()).toBe("Create layout");
  expect(startButton().disabled).toBe(false);
  expect(status()).toContain("This page already has a layout");
  expect(status()).toContain("adds another");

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


function cards(): string[] {
  return Array.from(document.querySelectorAll(".layout-card"), (card) => card.textContent ?? "");
}

it("shows where each layout applies, and offers every layout that applies to the page", async () => {
  const key = await pageLayoutKey(url);
  const stored: Record<string, unknown> = {
    ...done,
    "altview_layout:a": await saved({ savedAt: 2 }, "Page layout"),
    "altview_layout:b": await saved({ appliesTo: "site", savedAt: 3 }, "Site layout"),
    "altview_layout:c": await saved({ appliesTo: "page", pageKey: await pageLayoutKey("https://example.com/else"), url: "https://example.com/else" }, "Elsewhere"),
    [key + ":view"]: { choice: "custom", paused: false },
  };
  const send = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal("chrome", {
    storage: { local: { get: vi.fn(async () => stored) }, onChanged: { addListener: vi.fn() } }, runtime: { sendMessage: send },
  });
  const toggle = document.getElementById("siteAlternateViewEnabled") as HTMLInputElement;
  toggle.disabled = false;
  toggle.checked = true;
  const library = new LayoutLibrary(sites(), () => ({ id: 7, url }));
  await library.refresh();

  const list = cards();
  expect(list).toHaveLength(3);
  expect(list.find((text) => text.includes("Page layout"))).toContain("This page");
  expect(list.find((text) => text.includes("Site layout"))).toContain("All of example.com");
  const buttons = () => Array.from(document.querySelectorAll<HTMLButtonElement>("#layoutChoices button"), (node) => node.textContent?.trim());
  // The newest layout of the same level is not preferred over the page's own layout.
  expect(buttons()).toEqual(["Page layout", "Site layout"]);
  expect(document.querySelector('#layoutChoices [aria-pressed="true"]')?.textContent).toContain("Page layout");

  document.querySelectorAll<HTMLButtonElement>("#layoutChoices button")[1].click();
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({
    action: "view", view: { choice: "custom", paused: false, layout: "altview_layout:b" },
  })));

  // Changing where a layout applies goes through the same checked message.
  const appliesSelect = () => document.querySelector<HTMLSelectElement>('[data-layout-action="altview_layout:aapplies"]')!;
  await vi.waitFor(() => expect(appliesSelect().disabled).toBe(false));
  const applies = appliesSelect();
  expect(Array.from(applies.options, (option) => option.textContent)).toEqual(["This page only", "Pages like this on example.com", "All of example.com"]);
  applies.value = "site";
  applies.dispatchEvent(new Event("change"));
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({
    action: "applies", id: "altview_layout:a", appliesTo: "site",
  })));
});

it("switches to a list when more than two layouts apply and names the one to edit on the page", async () => {
  const stored: Record<string, unknown> = { ...done };
  for (const [index, name] of ["One", "Two", "Three"].entries()) {
    stored["altview_layout:l" + index] = await saved({ appliesTo: "site", savedAt: index }, name);
  }
  vi.stubGlobal("chrome", {
    storage: { local: { get: vi.fn(async () => stored) }, onChanged: { addListener: vi.fn() } },
    runtime: { sendMessage: vi.fn(async () => ({ ok: true })) },
  });
  const toggle = document.getElementById("siteAlternateViewEnabled") as HTMLInputElement;
  toggle.disabled = false;
  toggle.checked = true;
  const library = new LayoutLibrary(sites(), () => ({ id: 7, url }));
  await library.refresh();
  const select = document.querySelector<HTMLSelectElement>("#layoutChoices select")!;
  expect(Array.from(select.options, (option) => option.textContent)).toEqual(["Choose a layout", "Three", "Two", "One"]);
  expect(select.selectedOptions[0].textContent).toBe("Three");

  const start = document.getElementById("createAltView") as HTMLButtonElement;
  let named: string | undefined;
  start.addEventListener("click", () => { named = start.dataset.editLayout; });
  document.querySelector<HTMLButtonElement>('[data-layout-action="altview_layout:l1edit"]')!.click();
  expect(named).toBe("altview_layout:l1");
  expect(start.dataset.editLayout).toBeUndefined();
});

it("removes the site from the dropdown when its last layout is gone, and asks for the older layouts once", async () => {
  const stored: Record<string, unknown> = { "altview_layout:l": await saved() };
  const send = vi.fn(async () => ({ ok: true }));
  const setLayoutDomains = vi.fn();
  vi.stubGlobal("chrome", {
    storage: { local: { get: vi.fn(async () => stored) }, onChanged: { addListener: vi.fn() } }, runtime: { sendMessage: send },
  });
  const library = new LayoutLibrary({ ...(sites() as object), setLayoutDomains } as never, () => ({ id: 7, url }));
  await library.refresh();
  await library.refresh();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith({ type: "ALTVIEW_LAYOUT_SETTINGS", action: "migrate" });
  expect(setLayoutDomains).toHaveBeenLastCalledWith(new Set(["example.com"]));
  delete stored["altview_layout:l"];
  await library.refresh();
  expect(setLayoutDomains).toHaveBeenLastCalledWith(new Set());
});

it("lists each layout on one row with its description, a visible Delete, and a summary when it has none", async () => {
  const stored: Record<string, unknown> = {
    ...done,
    "altview_layout:a": { ...await saved({ savedAt: 2 }, "Described"), description: "Clean reading view" },
    "altview_layout:b": await saved({ appliesTo: "site", savedAt: 3 }, "Plain"),
  };
  const send = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal("chrome", {
    storage: { local: { get: vi.fn(async () => stored) }, onChanged: { addListener: vi.fn() } }, runtime: { sendMessage: send },
  });
  const library = new LayoutLibrary(sites(), () => ({ id: 7, url }));
  await library.refresh();

  const rows = Array.from(document.querySelectorAll<HTMLElement>(".layout-row"));
  expect(rows).toHaveLength(2);
  const description = (name: string) => rows.find((row) => row.textContent?.includes(name))!.querySelector(".layout-description")!;
  expect(description("Described").textContent).toBe("Clean reading view");
  expect(description("Plain").textContent).toBe("Adds a heading index.");
  expect((description("Plain") as HTMLElement).dataset.source).toBe("summary");

  const remove = document.querySelector<HTMLButtonElement>('[aria-label="Delete Plain"]')!;
  expect(remove).not.toBeNull();
  remove.click();
  Array.from(document.querySelectorAll<HTMLButtonElement>(".layout-confirm button"))
    .find((node) => node.textContent === "Delete layout")!.click();
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ action: "delete", id: "altview_layout:b" })));
});

const VERSION = "0.1.0";
const anchor = { tag: "div", signature: "0123abcd.89ef4567" };
const fingerprint = {
  tag: "div", role: null, landmark: null, label: "Results", stableId: "rso", classes: [],
  parent: { tag: "div", id: null }, siblings: { count: 1, index: 0 },
};
const viewId = "altview_layout:docs";
const shapeOf = (template: string, id = viewId) => shapeKey("example.com", "other", template, id);
const confirmed = (): ShapeState => ({
  ...emptyShape(), rebinds: { a: { target: anchor, fingerprint, state: "confirmed" } },
  overrides: { a: fingerprint },
});
const givenUp = (version = VERSION): ShapeState => giveUp(emptyShape(), 5, version);
const healState = (shapes: Record<string, ShapeState>): HealState => ({ version: 1, shapes });
const healLine = () => document.querySelector<HTMLElement>(".layout-heal-status");
const healButton = (label: string) =>
  Array.from(healLine()?.querySelectorAll("button") ?? []).find((node) => node.textContent === label);

async function healLibrary(heal: unknown) {
  const stored: Record<string, unknown> = { ...done, [viewId]: await saved() };
  if (heal !== undefined) stored[healKey("example.com")] = heal;
  const listeners: Array<(changes: Record<string, unknown>, area: string) => void> = [];
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: vi.fn(async (keys: unknown) => keys === null ? { ...stored } :
          Object.fromEntries([keys].flat().map((key) => [key as string, stored[key as string]]))),
        set: vi.fn(async (values: Record<string, unknown>) => { Object.assign(stored, values); }),
      },
      onChanged: { addListener: vi.fn((listener) => listeners.push(listener)) },
    },
    runtime: { sendMessage: vi.fn(async () => ({ ok: true })), getManifest: () => ({ version: VERSION }) },
  });
  const library = new LayoutLibrary(sites(), () => ({ id: 7, url }));
  await library.refresh();
  return { stored, library, listeners };
}

it("shows no repair line when the heal store is empty or holds nothing for the view", async () => {
  await healLibrary(undefined);
  expect(healLine()).toBeNull();
  await healLibrary(healState({ [shapeOf("/", "altview_layout:other")]: confirmed() }));
  expect(healLine()).toBeNull();
  await healLibrary(healState({ [shapeOf("/")]: emptyShape() }));
  expect(healLine()).toBeNull();
});

it("says a view was repaired and undoes the repair of every shape of that view only", async () => {
  const other = shapeOf("/", "altview_layout:other");
  const { stored } = await healLibrary(healState({ [shapeOf("/a")]: confirmed(), [shapeOf("/b")]: confirmed(), [other]: confirmed() }));
  expect(healLine()!.textContent).toContain("Repaired automatically after the site changed");
  expect(healLine()!.closest(".layout-row")!.textContent).toContain("Docs");
  expect(healButton("Edit view")).toBeUndefined();
  // Another tab writes a shape while the card is open: it must survive the undo.
  const late = shapeOf("/c", "altview_layout:late");
  (stored[healKey("example.com")] as HealState).shapes[late] = confirmed();
  healButton("Undo repair")!.click();
  await vi.waitFor(() => {
    const shapes = (stored[healKey("example.com")] as HealState).shapes;
    expect(shapes[shapeOf("/a")].rebinds).toEqual({});
    expect(shapes[shapeOf("/a")].overrides).toEqual({});
    expect(shapes[shapeOf("/b")].rebinds).toEqual({});
    expect(Object.keys(shapes[other].rebinds)).toEqual(["a"]);
    expect(Object.keys(shapes[late].rebinds)).toEqual(["a"]);
  });
});

it("says a given-up view could not be repaired and opens the editor like Edit on page", async () => {
  await healLibrary(healState({ [shapeOf("/")]: givenUp() }));
  expect(healLine()!.textContent).toContain("The site changed and this view could not be repaired");
  expect(healButton("Undo repair")).toBeUndefined();
  const seen: Array<string | undefined> = [];
  startButton().addEventListener("click", () => seen.push(startButton().dataset.editLayout));
  const edit = healButton("Edit view") as HTMLButtonElement;
  edit.disabled = false;
  edit.click();
  expect(seen).toEqual([viewId]);
  expect(startButton().dataset.editLayout).toBeUndefined();
});

it("ignores a give-up from another extension version", async () => {
  await healLibrary(healState({ [shapeOf("/")]: givenUp("0.0.9") }));
  expect(healLine()).toBeNull();
});

it("shows only the given-up line when a view has both a repair and a give-up", async () => {
  await healLibrary(healState({ [shapeOf("/a")]: confirmed(), [shapeOf("/b")]: givenUp() }));
  const text = healLine()!.textContent!;
  expect(text).toContain("The site changed and this view could not be repaired");
  expect(text).not.toContain("Repaired automatically");
});

it("updates the line when a content script writes heal state", async () => {
  const { stored, listeners } = await healLibrary(undefined);
  expect(healLine()).toBeNull();
  stored[healKey("example.com")] = healState({ [shapeOf("/")]: confirmed() });
  for (const listener of listeners) listener({ [healKey("example.com")]: {} }, "local");
  await vi.waitFor(() => expect(healLine()!.textContent).toContain("Repaired automatically after the site changed"));
});
