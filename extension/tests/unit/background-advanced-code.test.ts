import { beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import { siteCssKey, siteScriptKey } from "../../src/shared/advanced-code";

type Updated = (tabId: number, change: object, tab: { url?: string }) => void;
type Changed = (changes: Record<string, unknown>, area: string) => void;

let prefs: typeof DEFAULT_PREFERENCES;
let store: Record<string, unknown>;
let session: Record<string, unknown>;
let updated: Updated;
let changed: Changed;
let permissionAdded: () => void;
let insertCSS: ReturnType<typeof vi.fn>;
let removeCSS: ReturnType<typeof vi.fn>;
let tabUrl: () => string;
let onMessage: (message: unknown, sender: { url?: string }, reply: (value: unknown) => void) => unknown;
const registered: { id: string }[] = [];
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const css = { code: "body{background:red}", enabled: true };

function userScripts() {
  return {
    getScripts: vi.fn(async () => registered.map((s) => ({ ...s }))),
    register: vi.fn(async (items: { id: string }[]) => { registered.push(...items); }),
    unregister: vi.fn(async ({ ids }: { ids: string[] }) => { for (const id of ids) registered.splice(registered.findIndex((s) => s.id === id), 1); }),
  };
}

beforeEach(async () => {
  vi.resetModules();
  prefs = { ...DEFAULT_PREFERENCES, advancedEditing: true };
  store = { [siteCssKey("example.com")]: css };
  session = {};
  registered.length = 0;
  tabUrl = () => "https://example.com/a";
  insertCSS = vi.fn(async () => undefined);
  removeCSS = vi.fn(async () => undefined);
  vi.doMock("../../src/shared/storage", () => ({
    STORAGE_KEYS: { USER_PREFERENCES: "prefs" },
    getUserPreferences: async () => prefs,
  }));
  vi.stubGlobal("chrome", {
    runtime: {
      onInstalled: { addListener: vi.fn() }, onStartup: { addListener: vi.fn() },
      onMessage: { addListener: (l: typeof onMessage) => { onMessage = l; } }, getURL: (path: string) => "chrome-extension://id/" + path,
    },
    tabs: {
      onUpdated: { addListener: (l: Updated) => { updated = l; } }, onRemoved: { addListener: vi.fn() },
      get: vi.fn(async () => ({ url: tabUrl() })),
      query: vi.fn(async () => [{ id: 7, url: "https://example.com/a" }]),
    },
    scripting: { insertCSS, removeCSS },
    permissions: { onAdded: { addListener: (l: () => void) => { permissionAdded = l; } } },
    userScripts: userScripts(),
    storage: {
      onChanged: { addListener: (l: Changed) => { changed = l; } },
      local: { get: async (keys: string[] | null) => keys === null ? { ...store } : Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]])) },
      session: {
        get: async (key: string) => ({ [key]: session[key] }),
        set: async (values: Record<string, unknown>) => { Object.assign(session, values); },
        remove: async (key: string) => { delete session[key]; },
      },
    },
  });
  (await import("../../src/background/advanced-code")).installAdvancedCode();
});

const load = async (url = "https://example.com/a") => { updated(7, { status: "loading", url }, { url }); await settle(); };
const edit = async (key: string, value: unknown, area = "local") => {
  if (area === "local") store[key] = value;
  changed({ [key]: {} }, area);
  await settle();
};

it("inserts the site's CSS when a page starts loading, and nothing on other sites", async () => {
  await load();
  expect(insertCSS).toHaveBeenCalledWith({ target: { tabId: 7 }, css: css.code });
  insertCSS.mockClear();
  await load("https://other.com/");
  expect(insertCSS).not.toHaveBeenCalled();
});

it("removes exactly what it inserted when the CSS is edited, turned off, or Advanced editing is switched off", async () => {
  await load();
  await edit(siteCssKey("example.com"), { code: "p{}", enabled: true });
  expect(removeCSS).toHaveBeenLastCalledWith({ target: { tabId: 7 }, css: css.code });
  expect(insertCSS).toHaveBeenLastCalledWith({ target: { tabId: 7 }, css: "p{}" });

  await edit(siteCssKey("example.com"), { code: "p{}", enabled: false });
  expect(removeCSS).toHaveBeenLastCalledWith({ target: { tabId: 7 }, css: "p{}" });

  await edit(siteCssKey("example.com"), { code: "p{}", enabled: true });
  prefs = { ...prefs, advancedEditing: false };
  await edit("prefs", null, "sync");
  expect(removeCSS).toHaveBeenLastCalledWith({ target: { tabId: 7 }, css: "p{}" });
  // The data stays saved.
  expect(store[siteCssKey("example.com")]).toEqual({ code: "p{}", enabled: true });
});

it("respects the global and per-site AltView switches", async () => {
  prefs = { ...prefs, enabled: false };
  await load();
  expect(insertCSS).not.toHaveBeenCalled();
  prefs = { ...prefs, enabled: true, domainSettings: { "example.com": { alternateViewEnabled: false } } };
  await load();
  expect(insertCSS).not.toHaveBeenCalled();
});

it("registers user scripts for enabled sites and unregisters them when Advanced editing goes off", async () => {
  await edit(siteScriptKey("example.com"), { code: "console.log(1)", enabled: true });
  expect(registered.map((s) => s.id)).toEqual(["altview-user-script:example.com"]);
  prefs = { ...prefs, advancedEditing: false };
  await edit("prefs", null, "sync");
  expect(registered).toEqual([]);
  expect(store[siteScriptKey("example.com")]).toBeDefined();
});

it("copes with Chrome lacking the user scripts API", async () => {
  (chrome as unknown as { userScripts?: unknown }).userScripts = undefined;
  await edit(siteScriptKey("example.com"), { code: "1", enabled: true });
  expect(registered).toEqual([]);
});

it("takes CSS back out when the tab moved to another site while it was being inserted", async () => {
  insertCSS.mockImplementationOnce(async () => { tabUrl = () => "https://other.com/"; });
  await load();
  expect(removeCSS).toHaveBeenCalledWith({ target: { tabId: 7 }, css: css.code });
  expect(session["altview_css_applied:7"]).toBeUndefined();
});

it("re-applies the CSS to the committed document when loading completes", async () => {
  await load();
  insertCSS.mockClear();
  removeCSS.mockClear();
  updated(7, { status: "complete" }, { url: "https://example.com/a" });
  await settle();
  expect(removeCSS).toHaveBeenCalledWith({ target: { tabId: 7 }, css: css.code });
  expect(insertCSS).toHaveBeenCalledWith({ target: { tabId: 7 }, css: css.code });
});

it("retries pending user script registration on a page load once the API is available", async () => {
  (chrome as unknown as { userScripts?: unknown }).userScripts = undefined;
  await edit(siteScriptKey("example.com"), { code: "1", enabled: true });
  expect(registered).toEqual([]);
  // The user switches Chrome's toggle on: no event fires, the API just appears.
  (chrome as unknown as { userScripts: unknown }).userScripts = userScripts();
  await load();
  expect(registered.map((s) => s.id)).toEqual(["altview-user-script:example.com"]);
});

it("resyncs user scripts when the Configuration Center asks, and only for it", async () => {
  store[siteScriptKey("example.com")] = { code: "1", enabled: true };
  const reply = vi.fn();
  expect(onMessage({ type: "ALTVIEW_USER_SCRIPTS_RESYNC" }, { url: "https://evil.com/" }, reply)).toBe(false);
  expect(onMessage({ type: "ALTVIEW_USER_SCRIPTS_RESYNC" }, { url: "chrome-extension://id/config.html#x" }, reply)).toBe(true);
  await settle();
  expect(reply).toHaveBeenCalledWith({ ok: true });
  expect(registered.map((s) => s.id)).toEqual(["altview-user-script:example.com"]);
});

it("keeps good scripts and records the failing one when a registration is rejected", async () => {
  store[siteScriptKey("example.com")] = { code: "1", enabled: true };
  store[siteScriptKey("other.com")] = { code: "2", enabled: true };
  const api = userScripts();
  api.register.mockImplementationOnce(async () => { throw new Error("bad"); });
  (chrome as unknown as { userScripts: unknown }).userScripts = api;
  await edit(siteScriptKey("other.com"), { code: "2", enabled: true });
  expect(registered.map((s) => s.id)).toEqual(["altview-user-script:other.com"]);
  expect(session["altview_user_script_failures"]).toEqual(["altview-user-script:example.com"]);
});

it("syncs both CSS and user scripts when a new optional permission is granted", async () => {
  store[siteScriptKey("example.com")] = { code: "1", enabled: true };
  permissionAdded();
  await settle();
  expect(insertCSS).toHaveBeenCalledWith({ target: { tabId: 7 }, css: css.code });
  expect(registered.map((s) => s.id)).toEqual(["altview-user-script:example.com"]);
});
