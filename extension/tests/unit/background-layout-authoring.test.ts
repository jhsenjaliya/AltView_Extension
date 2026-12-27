import { beforeEach, describe, expect, it, vi } from "vitest";
import { pageLayoutKey, type SavedLayout } from "../../src/shared/layout-authoring";
import { listLayoutEntries, MIGRATION_KEY, readSiteIndex, siteIndexKey, type LayoutRecord } from "../../src/shared/layout-store";

type Handler = (message: unknown, sender: unknown, reply: (value: unknown) => void) => boolean;
type Updated = (tabId: number, change: object, tab: { url?: string }) => void;

const url = "https://example.com/docs";
const layout: SavedLayout = { version: 1, name: "Docs", edits: [{ kind: "enhance", target: null, enhancement: { kind: "headings" } }] };
const panel = { id: "altview", url: "chrome-extension://altview/config.html?x=1" };
const id = "altview_layout:docs-1";
let store: Record<string, unknown>;
let handler: Handler;
let updated: Updated;
let tabUrl: string;
let get: ReturnType<typeof vi.fn>;
let executeScript: ReturnType<typeof vi.fn>;

async function record(patch: Partial<LayoutRecord> = {}, recordId = id): Promise<LayoutRecord> {
  const value: LayoutRecord = {
    layout, url, domain: "example.com", appliesTo: "page", enabled: true, savedAt: 1, pageKey: await pageLayoutKey(url), ...patch,
  };
  store[recordId] = value;
  store[siteIndexKey(value.domain)] = [
    ...readSiteIndex(store[siteIndexKey(value.domain)]).filter((entry) => entry.id !== recordId),
    { id: recordId, appliesTo: value.appliesTo, enabled: value.enabled, ...(value.pageKey ? { pageKey: value.pageKey } : {}) },
  ];
  return value;
}

beforeEach(async () => {
  vi.resetModules();
  store = { [MIGRATION_KEY]: { version: 2, skipped: [] } };
  tabUrl = url;
  const pick = (keys: string | string[] | null) => keys === null ? { ...store } :
    Object.fromEntries([keys].flat().filter((key) => key in store).map((key) => [key, store[key]]));
  get = vi.fn(async (keys: string | string[] | null) => pick(keys));
  executeScript = vi.fn(async () => undefined);
  vi.stubGlobal("chrome", {
    runtime: {
      getURL: (path: string) => "chrome-extension://altview/" + path,
      onInstalled: { addListener: vi.fn() },
      onMessage: { addListener: (listener: Handler) => { handler = listener; } },
    },
    tabs: {
      onUpdated: { addListener: (listener: Updated) => { updated = listener; } },
      get: vi.fn(async () => ({ id: 5, url: tabUrl, windowId: 1 })), sendMessage: vi.fn(async () => undefined),
    },
    scripting: { executeScript, unregisterContentScripts: vi.fn(async () => undefined) },
    permissions: { contains: vi.fn(async () => true) },
    sidePanel: { open: vi.fn(async () => undefined) },
    storage: {
      sync: { get: (_key: string, done: (value: object) => void) => done({}) },
      local: {
        get,
        set: vi.fn(async (values: Record<string, unknown>) => { Object.assign(store, values); }),
        remove: vi.fn(async (key: string) => { delete store[key]; }),
      },
    },
  });
  (await import("../../src/background/layout-authoring")).installLayoutAuthoring();
});

function send(message: unknown, sender: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    if (!handler(message, sender, resolve)) resolve(undefined);
  });
}

const settings = (message: object) => send({ type: "ALTVIEW_LAYOUT_SETTINGS", ...message }, panel);
const entries = () => listLayoutEntries(store);

it("only accepts layout management from the Configuration Center", async () => {
  await record();
  const message = { type: "ALTVIEW_LAYOUT_SETTINGS", action: "delete", id, expected: layout };
  expect(await send(message, { id: "altview", url, tab: { id: 5 }, frameId: 0 })).toBeUndefined();
  expect(entries()).toHaveLength(1);
  expect(await send(message, panel)).toEqual({ ok: true });
  expect(entries()).toHaveLength(0);
  // Deleting the last layout of a website removes its index, so the site leaves the dropdown.
  expect(store[siteIndexKey("example.com")]).toBeUndefined();
});

it("refuses to rename or delete a layout that changed since the panel read it", async () => {
  await record({ layout: { ...layout, name: "Newer" } });
  expect(await settings({ action: "rename", id, expected: layout, name: "X" })).toMatchObject({ ok: false });
  expect(await settings({ action: "delete", id, expected: layout })).toMatchObject({ ok: false });
  expect(entries()[0].layout.name).toBe("Newer");
  expect(await settings({ action: "delete", id: "not an id", expected: layout })).toEqual({ ok: false });
});

it("renames, pauses and resumes a stored layout", async () => {
  const key = await pageLayoutKey(url);
  await record();
  expect(await settings({ action: "rename", id, expected: layout, name: " Renamed " })).toEqual({ ok: true });
  expect(entries()[0].layout.name).toBe("Renamed");
  const renamed = entries()[0].layout;
  store[key + ":view"] = { choice: "custom", paused: false, layout: id };
  await settings({ action: "enabled", id, expected: renamed, enabled: false });
  expect(entries()[0].enabled).toBe(false);
  expect(readSiteIndex(store[siteIndexKey("example.com")])[0].enabled).toBe(false);
  // The page's view that points at this layout is paused with it.
  expect(store[key + ":view"]).toEqual({ choice: "custom", paused: true, layout: id });
  await settings({ action: "enabled", id, expected: renamed, enabled: true });
  expect(entries()[0].enabled).toBe(true);
  expect(store[key + ":view"]).toEqual({ choice: "custom", paused: false, layout: id });
});

it("pausing a layout for the whole site leaves page views alone", async () => {
  const other = await pageLayoutKey("https://example.com/other");
  await record({ appliesTo: "site", pageKey: other });
  store[other + ":view"] = { choice: "custom", paused: false };
  await settings({ action: "enabled", id, expected: layout, enabled: false });
  expect(entries()[0].enabled).toBe(false);
  expect(store[other + ":view"]).toEqual({ choice: "custom", paused: false });
});

it("changes where a layout applies", async () => {
  await record();
  expect(await settings({ action: "applies", id, expected: layout, appliesTo: "site" })).toEqual({ ok: true });
  expect(entries()[0].appliesTo).toBe("site");
  expect(readSiteIndex(store[siteIndexKey("example.com")])[0].appliesTo).toBe("site");
  expect(await settings({ action: "applies", id, expected: layout, appliesTo: "galaxy" })).toEqual({ ok: false });
  // A layout without a saved page, such as an older Reddit feed layout, cannot become page only.
  await record({ appliesTo: "similar", pageKey: undefined }, "altview_layout:m-r-webdev");
  const reply = await settings({ action: "applies", id: "altview_layout:m-r-webdev", expected: layout, appliesTo: "page" });
  expect(reply).toMatchObject({ ok: false });
});

it("only changes the page view for the tab's current URL and an existing layout", async () => {
  const key = await pageLayoutKey(url);
  const view = { choice: "custom", paused: false };
  const message = { action: "view", url, tabId: 5, view };
  expect(await settings(message)).toEqual({ ok: false });
  await record();
  tabUrl = "https://example.com/other";
  expect(await settings(message)).toEqual({ ok: false });
  tabUrl = url;
  expect(await settings(message)).toEqual({ ok: true });
  expect(store[key + ":view"]).toEqual(view);
  expect(await settings({ ...message, view: { choice: "nope", paused: false } })).toEqual({ ok: false });
  expect(await settings({ ...message, view: { ...view, layout: "altview_layout:missing" } })).toEqual({ ok: false });
});

it("choosing a paused layout on a page turns it back on", async () => {
  const key = await pageLayoutKey(url);
  await record({ enabled: false });
  const view = { choice: "custom", paused: false, layout: id };
  expect(await settings({ action: "view", url, tabId: 5, view })).toEqual({ ok: true });
  expect(store[key + ":view"]).toEqual(view);
  expect(entries()[0].enabled).toBe(true);
  expect(readSiteIndex(store[siteIndexKey("example.com")])[0].enabled).toBe(true);
});

const saver = { id: "altview", url, frameId: 0, tab: { id: 5, windowId: 1 } };
const save = (patch: object = {}) => send({ type: "ALTVIEW_AUTHORING_SAVE", url, layout, expected: null, ...patch }, saver);

it("saves from the top frame of the active tab and rejects a moved page", async () => {
  const key = await pageLayoutKey(url);
  expect(await send({ type: "ALTVIEW_AUTHORING_SAVE", url, layout, expected: null }, { ...saver, frameId: 3 })).toBeUndefined();
  tabUrl = "https://example.com/moved";
  expect(await save()).toMatchObject({ ok: false });
  tabUrl = url;
  store = { [MIGRATION_KEY]: { version: 2, skipped: [] } };
  const reply = await save({ appliesTo: "site" }) as { ok: boolean; id: string };
  expect(reply.ok).toBe(true);
  expect(entries()).toHaveLength(1);
  expect(entries()[0]).toMatchObject({ appliesTo: "site", enabled: true, domain: "example.com", url, pageKey: key });
  expect(store[key + ":view"]).toEqual({ choice: "custom", paused: false, layout: reply.id });
  expect(readSiteIndex(store[siteIndexKey("example.com")])).toEqual([{ id: reply.id, appliesTo: "site", enabled: true, pageKey: key }]);
  expect(await save({ appliesTo: "everywhere" })).toMatchObject({ ok: false });
  expect(await save({ layout: { version: 1, name: "x", edits: [{ kind: "script" }] } })).toMatchObject({ ok: false });
});

it("keeps several layouts per site, and a new one never replaces an existing one", async () => {
  const first = await save() as { id: string };
  const second = await save({ layout: { ...layout, name: "Second" }, appliesTo: "site" }) as { id: string };
  expect(first.id).not.toBe(second.id);
  expect(entries().map((item) => item.layout.name).sort()).toEqual(["Docs", "Second"]);
  expect(readSiteIndex(store[siteIndexKey("example.com")])).toHaveLength(2);
  // Without an id the default is this page only.
  expect(entries().find((item) => item.id === first.id)?.appliesTo).toBe("page");
});

it("edits a saved layout in place and protects it against stale edits", async () => {
  const key = await pageLayoutKey(url);
  await record();
  const edited = { ...layout, name: "Edited" };
  expect(await save({ id, layout: edited, expected: { ...layout, name: "Stale" }, appliesTo: "similar" }))
    .toMatchObject({ ok: false, reason: expect.stringContaining("changed") });
  expect(await save({ id, layout: edited, expected: layout, appliesTo: "similar" })).toEqual({ ok: true, id });
  expect(entries()).toHaveLength(1);
  expect(entries()[0]).toMatchObject({ id, appliesTo: "similar", layout: { name: "Edited" } });
  expect(store[key + ":view"]).toEqual({ choice: "custom", paused: false, layout: id });
  expect(await save({ id: "altview_layout:gone", layout: edited, expected: layout })).toMatchObject({ ok: false });
  expect(await save({ id: "x", layout: edited, expected: layout })).toMatchObject({ ok: false });
});

it("limits how many layouts one website can hold", async () => {
  for (let number = 0; number < 50; number++) await record({}, "altview_layout:n" + number);
  expect(await save()).toMatchObject({ ok: false, reason: expect.stringContaining("too many") });
});

it("deleting an active custom layout falls back to the built-in view instead of pausing it", async () => {
  const key = await pageLayoutKey(url);
  await record();
  store[key + ":view"] = { choice: "custom", paused: false, layout: id };
  expect(await settings({ action: "delete", id, expected: layout })).toEqual({ ok: true });
  expect(store[key + ":view"]).toEqual({ choice: "built-in", paused: false });
});

it("deleting a layout keeps the original website when the user had chosen it", async () => {
  const key = await pageLayoutKey(url);
  await record();
  store[key + ":view"] = { choice: "custom", paused: true };
  expect(await settings({ action: "delete", id, expected: layout })).toEqual({ ok: true });
  expect(store[key + ":view"]).toEqual({ choice: "built-in", paused: true });
});

it("deleting one layout keeps the page's other layouts available", async () => {
  const key = await pageLayoutKey(url);
  await record();
  await record({ appliesTo: "site" }, "altview_layout:site-1");
  store[key + ":view"] = { choice: "custom", paused: false, layout: id };
  expect(await settings({ action: "delete", id, expected: layout })).toEqual({ ok: true });
  expect(store[key + ":view"]).toEqual({ choice: "custom", paused: false });
  expect(readSiteIndex(store[siteIndexKey("example.com")]).map((entry) => entry.id)).toEqual(["altview_layout:site-1"]);
});

it("injects the editor with one storage read per navigation (two when a layout may apply), on any website", async () => {
  const navigate = async (to: string) => {
    tabUrl = to;
    executeScript.mockClear();
    get.mockClear();
    updated(5, { status: "complete" }, { url: to });
    await vi.waitFor(() => expect(get).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 10));
    return get.mock.calls.length;
  };
  expect(await navigate(url)).toBe(1);
  expect(executeScript).not.toHaveBeenCalled();

  await record();
  // One more read, only when a layout may apply, confirms its record still exists.
  expect(await navigate(url)).toBe(2);
  expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 5 }, files: ["authoring.js"] });
  // A page-only layout does not wake the editor on other pages...
  expect(await navigate("https://example.com/other")).toBe(1);
  expect(executeScript).not.toHaveBeenCalled();
  // ...but a whole-site or look-alike layout does.
  await record({ appliesTo: "site" }, "altview_layout:site-1");
  expect(await navigate("https://example.com/other")).toBe(2);
  expect(executeScript).toHaveBeenCalledTimes(1);
  expect(await navigate("https://elsewhere.org/")).toBe(1);
  expect(executeScript).not.toHaveBeenCalled();
  await record({ appliesTo: "similar", enabled: false }, "altview_layout:site-1");
  expect(await navigate("https://example.com/other")).toBe(1);
  expect(executeScript).not.toHaveBeenCalled();
});

it("migrates older layouts when first needed and wakes the editor for one without a recorded address", async () => {
  const key = await pageLayoutKey(url);
  const old = await pageLayoutKey("https://example.com/old");
  const feed = "altview_reddit_layout:webdev";
  store = {
    [key]: layout, [key + ":site"]: url, [key + ":view"]: { choice: "custom", paused: false },
    [old]: { ...layout, name: "Old" }, [feed]: { ...layout, name: "Feed" }, [feed + ":original"]: true, [key + "x"]: null,
  };
  updated(5, { status: "complete" }, { url });
  await vi.waitFor(() => expect(executeScript).toHaveBeenCalledTimes(1));
  expect(store[MIGRATION_KEY]).toEqual({ version: 2, skipped: [old] });
  expect(entries().map((item) => [item.layout.name, item.appliesTo, item.enabled])).toEqual([
    ["Docs", "page", true], ["Feed", "similar", false],
  ]);
  expect(store[key]).toEqual(layout);

  tabUrl = "https://example.com/old";
  executeScript.mockClear();
  updated(5, { status: "complete" }, { url: tabUrl });
  await vi.waitFor(() => expect(executeScript).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(entries().map((item) => item.layout.name)).toContain("Old"));
  expect(store[MIGRATION_KEY]).toEqual({ version: 2, skipped: [] });
});

it("answers the editor's scope request after migrating, and only for its own tab", async () => {
  const old = await pageLayoutKey(url);
  store = { [old]: layout };
  const sender = { id: "altview", url, frameId: 0, tab: { id: 5, windowId: 1 } };
  expect(await send({ type: "ALTVIEW_AUTHORING_SCOPE", url }, sender)).toEqual({ key: old, legacyKey: null });
  // The page's own older layout moves over as soon as the page asks.
  expect(store[MIGRATION_KEY]).toEqual({ version: 2, skipped: [] });
  expect(entries().map((item) => item.layout.name)).toEqual(["Docs"]);
  expect(await send({ type: "ALTVIEW_AUTHORING_SCOPE", url: "https://example.com/else" }, sender)).toBeNull();
  expect(await send({ type: "ALTVIEW_AUTHORING_SCOPE", url }, { ...sender, frameId: 2 })).toBeUndefined();
});

it("deleting writes the index before removing the record, and ghost index ids do not count or inject", async () => {
  await record();
  const order: string[] = [];
  const local = chrome.storage.local as unknown as { set: (v: object) => Promise<void>; remove: (k: string) => Promise<void> };
  const set = local.set, remove = local.remove;
  local.set = async (values) => { order.push("set:" + Object.keys(values).join(",")); await set(values); };
  local.remove = async (key) => { order.push("remove:" + key); await remove(key); };
  await settings({ action: "delete", id, expected: layout });
  expect(order.findIndex((entry) => entry.startsWith("remove:" + siteIndexKey("example.com")))).toBeLessThan(order.indexOf("remove:" + id));

  // 50 ghost ids with no records: the website is not "full", and no editor is injected.
  store[siteIndexKey("example.com")] = Array.from({ length: 50 }, (_, n) => ({ id: "altview_layout:ghost" + n, appliesTo: "site", enabled: true }));
  executeScript.mockClear();
  updated(5, { status: "complete" }, { url });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(executeScript).not.toHaveBeenCalled();
  expect(await save()).toMatchObject({ ok: true });
  expect(readSiteIndex(store[siteIndexKey("example.com")])).toHaveLength(1);
});

it("pausing a layout leaves a built-in or other-layout page view alone", async () => {
  const key = await pageLayoutKey(url);
  await record();
  await record({ appliesTo: "site" }, "altview_layout:site-1");
  store[key + ":view"] = { choice: "built-in", paused: false };
  await settings({ action: "enabled", id, expected: layout, enabled: false });
  expect(store[key + ":view"]).toEqual({ choice: "built-in", paused: false });
  store[key + ":view"] = { choice: "custom", paused: false, layout: "altview_layout:site-1" };
  await settings({ action: "enabled", id, expected: layout, enabled: true });
  expect(store[key + ":view"]).toEqual({ choice: "custom", paused: false, layout: "altview_layout:site-1" });
});

it("stores a description, keeps a written one over a generated one, and keeps it when the layout is saved again", async () => {
  await record();
  expect(await settings({ action: "describe", id, expected: layout, description: "AI text", auto: true })).toEqual({ ok: true });
  expect(entries()[0]).toMatchObject({ description: "AI text", descriptionAuto: true });
  expect(await settings({ action: "describe", id, expected: layout, description: "  My\nreading   view " })).toEqual({ ok: true });
  expect(entries()[0].description).toBe("My reading view");
  expect(entries()[0].descriptionAuto).toBeUndefined();
  // A generated description never replaces one the user wrote.
  await settings({ action: "describe", id, expected: layout, description: "Other AI text", auto: true });
  expect(entries()[0].description).toBe("My reading view");
  // Saving from the page editor without a description field keeps it; an empty field clears it.
  expect(await save({ id, layout, expected: layout })).toEqual({ ok: true, id });
  expect(entries()[0].description).toBe("My reading view");
  expect(await save({ id, layout, expected: layout, description: "" })).toEqual({ ok: true, id });
  expect(entries()[0].description).toBeUndefined();
});

it("records the kind of page a layout was saved on and keeps it when the editor sends none", async () => {
  await record();
  const match = { kind: "post", template: "/r/*/comments/*/*" };
  expect(await save({ id, layout, expected: layout, appliesTo: "similar", match })).toEqual({ ok: true, id });
  expect(entries()[0].match).toEqual(match);
  expect(await save({ id, layout, expected: layout, appliesTo: "similar", match: { kind: "bogus" } })).toEqual({ ok: true, id });
  expect(entries()[0].match).toEqual(match);
});

it("deleting a layout also deletes its repair state and leaves other layouts' alone", async () => {
  const { emptyShape, healKey, shapeKey } = await import("../../src/shared/heal-store");
  await record();
  const mine = shapeKey("example.com", "other", "/docs", id);
  const theirs = shapeKey("example.com", "other", "/docs", "altview_layout:docs-2");
  store[healKey("example.com")] = { version: 1, shapes: { [mine]: emptyShape(), [theirs]: emptyShape() } };
  expect(await settings({ action: "delete", id, expected: layout })).toEqual({ ok: true });
  expect(Object.keys((store[healKey("example.com")] as { shapes: object }).shapes)).toEqual([theirs]);
});

describe("backfilling fingerprints", () => {
  const target = { tag: "section", signature: "0123abcd.4567ef01" };
  const edits = [{ kind: "hide", target }];
  const fingerprint = {
    tag: "section", role: "region", landmark: null, label: "Feed", stableId: null, classes: [],
    parent: { tag: "main", id: null }, siblings: { count: 1, index: 0 },
  };
  const baseline = { kind: "other", viewportWidth: 1000, outline: [] };
  const backfill = (patch: object = {}) => send({
    type: "ALTVIEW_AUTHORING_BACKFILL", url, id, edits, fingerprints: { [target.signature]: fingerprint }, baseline, ...patch,
  }, saver);

  async function oldView(layoutPatch: object = {}) {
    await record({ layout: { version: 1, name: "Old", edits, ...layoutPatch } as SavedLayout });
    (store[id] as Record<string, unknown>).keep = "me";
  }

  it("adds only the fingerprints and baseline to a view that still has none and the same edits", async () => {
    await oldView();
    const before = structuredClone(store[id]) as { layout: object };
    expect(await backfill()).toEqual({ ok: true });
    const after = store[id] as { layout: SavedLayout; keep: string };
    expect(after.keep).toBe("me");
    expect(after.layout).toEqual({ ...before.layout, fingerprints: { [target.signature]: fingerprint }, baseline });
  });

  it("writes nothing when the view's edits changed since the page was read", async () => {
    await oldView({ edits: [{ kind: "hide", target: { ...target, signature: "99999999.88888888" } }] });
    const before = structuredClone(store[id]);
    expect(await backfill()).toMatchObject({ ok: false });
    expect(store[id]).toEqual(before);
  });

  it("writes nothing when the view already has fingerprints", async () => {
    await oldView({ fingerprints: { [target.signature]: { ...fingerprint, label: "Saved" } }, baseline });
    const before = structuredClone(store[id]);
    expect(await backfill()).toMatchObject({ ok: false });
    expect(store[id]).toEqual(before);
  });

  it("writes nothing for malformed fingerprints, another website's sender, or a sub-frame", async () => {
    await oldView();
    const before = structuredClone(store[id]);
    expect(await backfill({ fingerprints: { [target.signature]: { tag: 5 } } })).toMatchObject({ ok: false });
    expect(await send({ type: "ALTVIEW_AUTHORING_BACKFILL", url, id, edits, fingerprints: { [target.signature]: fingerprint }, baseline },
      { ...saver, url: "https://other.example/x" })).toMatchObject({ ok: false });
    expect(await send({ type: "ALTVIEW_AUTHORING_BACKFILL", url, id, edits, fingerprints: {}, baseline }, { ...saver, frameId: 2 })).toBeUndefined();
    expect(store[id]).toEqual(before);
  });

  it("allows saving and managing a layout after automatic metadata backfill ran", async () => {
    await oldView();
    const beforeBackfill = structuredClone((store[id] as LayoutRecord).layout);
    expect(await backfill({ earlySelectors: { [target.signature]: "section" } })).toEqual({ ok: true });
    // Editing and saving with the pre-backfill expected layout must not fail as a stale edit.
    const edited = { ...beforeBackfill, name: "Updated after backfill" };
    expect(await save({ id, layout: edited, expected: beforeBackfill, appliesTo: "page" })).toEqual({ ok: true, id });
    expect(entries()[0].layout.name).toBe("Updated after backfill");
    // Settings actions with a pre-backfill expected layout also succeed.
    await record({
      layout: {
        ...edited,
        fingerprints: { [target.signature]: fingerprint },
        baseline: { kind: "other", viewportWidth: 1000, outline: [] },
        earlySelectors: { [target.signature]: "section" },
      },
    });
    expect(await settings({ action: "rename", id, expected: edited, name: "Renamed after backfill" })).toEqual({ ok: true });
    expect(entries()[0].layout.name).toBe("Renamed after backfill");
  });

  it("reports site access removed when permissions.contains throws", async () => {
    (chrome.permissions.contains as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("Invalid match pattern"));
    expect(await save()).toEqual({ ok: false, reason: "AltView’s access to this site was removed." });
  });
});
