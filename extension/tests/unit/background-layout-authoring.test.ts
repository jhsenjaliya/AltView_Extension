import { beforeEach, expect, it, vi } from "vitest";
import { pageLayoutKey, type SavedLayout } from "../../src/shared/layout-authoring";

type Handler = (message: unknown, sender: unknown, reply: (value: unknown) => void) => boolean;

const url = "https://example.com/docs";
const layout: SavedLayout = { version: 1, name: "Docs", edits: [{ kind: "enhance", target: null, enhancement: { kind: "headings" } }] };
const panel = { id: "altview", url: "chrome-extension://altview/config.html?x=1" };
let store: Record<string, unknown>;
let handler: Handler;
let tabUrl: string;

beforeEach(async () => {
  vi.resetModules();
  store = {};
  tabUrl = url;
  vi.stubGlobal("chrome", {
    runtime: {
      getURL: (path: string) => "chrome-extension://altview/" + path,
      onInstalled: { addListener: vi.fn() },
      onMessage: { addListener: (listener: Handler) => { handler = listener; } },
    },
    tabs: { onUpdated: { addListener: vi.fn() }, get: vi.fn(async () => ({ id: 5, url: tabUrl, windowId: 1 })) },
    permissions: { contains: vi.fn(async () => true) },
    sidePanel: { open: vi.fn(async () => undefined) },
    storage: {
      sync: { get: (_key: string, done: (value: object) => void) => done({}) },
      local: {
        get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.filter((key) => key in store).map((key) => [key, store[key]]))),
        set: vi.fn(async (values: Record<string, unknown>) => { Object.assign(store, values); }),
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

it("only accepts layout management from the Configuration Center", async () => {
  const key = await pageLayoutKey(url);
  store[key] = layout;
  const message = { type: "ALTVIEW_LAYOUT_SETTINGS", action: "delete", key, expected: layout };
  expect(await send(message, { id: "altview", url, tab: { id: 5 }, frameId: 0 })).toBeUndefined();
  expect(store[key]).toEqual(layout);
  expect(await send(message, panel)).toEqual({ ok: true });
  expect(store[key]).toBeNull();
});

it("refuses to rename or delete a layout that changed since the panel read it", async () => {
  const key = await pageLayoutKey(url);
  store[key] = { ...layout, name: "Newer" };
  const reply = await send({ type: "ALTVIEW_LAYOUT_SETTINGS", action: "rename", key, expected: layout, name: "X" }, panel);
  expect(reply).toMatchObject({ ok: false });
  expect(store[key]).toEqual({ ...layout, name: "Newer" });
});

it("renames, pauses and resumes a stored layout", async () => {
  const key = await pageLayoutKey(url);
  store[key] = layout;
  expect(await send({ type: "ALTVIEW_LAYOUT_SETTINGS", action: "rename", key, expected: layout, name: " Renamed " }, panel)).toEqual({ ok: true });
  expect(store[key]).toMatchObject({ name: "Renamed" });
  const renamed = store[key];
  await send({ type: "ALTVIEW_LAYOUT_SETTINGS", action: "enabled", key, expected: renamed, enabled: false }, panel);
  expect(store[key + ":view"]).toEqual({ choice: "custom", paused: true });
  await send({ type: "ALTVIEW_LAYOUT_SETTINGS", action: "enabled", key, expected: renamed, enabled: true }, panel);
  expect(store[key + ":view"]).toEqual({ choice: "custom", paused: false });
});

it("only changes the page view for the tab's current URL and an existing layout", async () => {
  const key = await pageLayoutKey(url);
  const view = { choice: "custom", paused: false };
  const message = { type: "ALTVIEW_LAYOUT_SETTINGS", action: "view", url, tabId: 5, view };
  expect(await send(message, panel)).toEqual({ ok: false });
  store[key] = layout;
  tabUrl = "https://example.com/other";
  expect(await send(message, panel)).toEqual({ ok: false });
  tabUrl = url;
  expect(await send(message, panel)).toEqual({ ok: true });
  expect(store[key + ":view"]).toEqual(view);
  expect(await send({ ...message, view: { choice: "nope", paused: false } }, panel)).toEqual({ ok: false });
});

it("saves from the top frame of the active tab and rejects a stale or moved page", async () => {
  const key = await pageLayoutKey(url);
  const sender = { id: "altview", url, frameId: 0, tab: { id: 5, windowId: 1 } };
  const save = { type: "ALTVIEW_AUTHORING_SAVE", url, layout, expected: null };
  expect(await send({ ...save }, { ...sender, frameId: 3 })).toBeUndefined();
  tabUrl = "https://example.com/moved";
  expect(await send(save, sender)).toMatchObject({ ok: false });
  tabUrl = url;
  expect(await send(save, sender)).toEqual({ ok: true });
  expect(store[key + ":site"]).toBe(url);
  expect(store[key + ":view"]).toEqual({ choice: "custom", paused: false });
  expect(await send(save, sender)).toMatchObject({ ok: false, reason: expect.stringContaining("changed") });
});

it("deleting an active custom layout falls back to the built-in view instead of pausing it", async () => {
  const key = await pageLayoutKey(url);
  store[key] = layout;
  store[key + ":view"] = { choice: "custom", paused: false };
  expect(await send({ type: "ALTVIEW_LAYOUT_SETTINGS", action: "delete", key, expected: layout }, panel)).toEqual({ ok: true });
  expect(store[key]).toBeNull();
  expect(store[key + ":view"]).toEqual({ choice: "built-in", paused: false });
});

it("deleting a layout keeps the original website when the user had chosen it", async () => {
  const key = await pageLayoutKey(url);
  store[key] = layout;
  store[key + ":view"] = { choice: "custom", paused: true };
  expect(await send({ type: "ALTVIEW_LAYOUT_SETTINGS", action: "delete", key, expected: layout }, panel)).toEqual({ ok: true });
  expect(store[key + ":view"]).toEqual({ choice: "built-in", paused: true });
});
