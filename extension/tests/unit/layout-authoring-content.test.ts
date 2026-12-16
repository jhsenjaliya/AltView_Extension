import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (message: unknown, sender: unknown, reply: (value: unknown) => void) => boolean;

function installChrome(sendMessage: () => Promise<unknown>) {
  const listeners: Listener[] = [];
  vi.stubGlobal("chrome", {
    runtime: {
      id: "altview",
      getURL: (path: string) => "chrome-extension://altview/" + path,
      getManifest: () => ({ version: "1.0.0" }),
      sendMessage: vi.fn(sendMessage),
      onMessage: { addListener: (listener: Listener) => listeners.push(listener) },
    },
    storage: {
      onChanged: { addListener: vi.fn() },
      sync: { get: (_key: string, done: (value: object) => void) => done({}) },
      local: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) },
    },
  });
  return listeners;
}

beforeEach(() => {
  vi.resetModules();
  document.documentElement.innerHTML = "<body><main><p>Hello</p></main></body>";
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("survives an unreachable background worker and tells the panel to reload", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  const listeners = installChrome(() => Promise.reject(new Error("Extension context invalidated.")));
  await import("../../src/content/layout-authoring");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(unhandled).not.toHaveBeenCalled();

  const reply = vi.fn();
  const panel = { id: "altview", url: "chrome-extension://altview/config.html" };
  listeners[0]({ channel: "altview-authoring", command: "start", url: location.href }, panel, reply);
  await vi.waitFor(() => expect(reply).toHaveBeenCalled());
  expect(reply.mock.calls[0][0]).toMatchObject({ ok: false, reason: expect.stringContaining("Reload the page") });
  process.off("unhandledRejection", unhandled);
});

async function saveView(breakCapture: boolean, healed: Record<string, unknown> = {}) {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  document.body.innerHTML = '<main><section id="feed"><h2>Feed</h2></section><aside id="side"><h2>Side</h2></aside></main>';
  const { anchorFor } = await import("../../src/content/layout-dom");
  const targets = ["feed", "side"].map((id) => anchorFor(document.getElementById(id)!)!);
  const id = "altview_layout:11111111-1111-4111-8111-111111111111";
  const edits = targets.map((target) => ({ kind: "enhance", target, enhancement: { kind: "emphasis" } }));
  const record = {
    layout: { version: 1, name: "Mine", edits }, url: location.href, domain: location.hostname, appliesTo: "page",
    enabled: true, savedAt: 1,
  };
  const saves: { layout: { fingerprints?: Record<string, unknown>; baseline?: unknown } }[] = [];
  const listeners = installChrome(async () => undefined);
  const send = chrome.runtime.sendMessage as unknown as ReturnType<typeof vi.fn>;
  send.mockImplementation(async (message: { type: string; layout?: never }) => {
    if (message.type === "ALTVIEW_AUTHORING_SCOPE") return { key: "altview_url_layout:" + "a".repeat(64), legacyKey: null };
    if (message.type === "ALTVIEW_AUTHORING_SAVE") {
      saves.push(message as never);
      return { ok: true, id };
    }
    return undefined;
  });
  (chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (keys: unknown) => {
    const names = Array.isArray(keys) ? keys : [keys];
    const values: Record<string, unknown> = {
      ["altview_site_layouts:" + location.hostname]: [{ id, appliesTo: "page", enabled: true }], [id]: record, ...healed,
    };
    return Object.fromEntries(names.filter((name) => name in values).map((name) => [name, values[name]]));
  });
  // jsdom marks every script-made event untrusted, so the editor's own listeners are called directly.
  const registered: { target: EventTarget; type: string; listener: (event: unknown) => void }[] = [];
  const addEventListener = EventTarget.prototype.addEventListener;
  vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation(function (this: EventTarget, type, listener, options) {
    registered.push({ target: this, type, listener: listener as (event: unknown) => void });
    return addEventListener.call(this, type, listener, options);
  });
  await import("../../src/content/layout-authoring");

  const reply = vi.fn();
  const panel = { id: "altview", url: "chrome-extension://altview/config.html" };
  listeners[0]({ channel: "altview-authoring", command: "start", url: location.href, layout: id }, panel, reply);
  await vi.waitFor(() => expect(reply).toHaveBeenCalled());
  expect(reply.mock.calls[0][0]).toMatchObject({ ok: true });

  const root = document.getElementById("altview-layout-editor")!.shadowRoot!;
  const form = root.querySelector(".save")!;
  const fire = (target: EventTarget, type: string) => {
    for (const entry of registered.filter((item) => item.target === target && item.type === type)) {
      entry.listener({ type, isTrusted: true, target: form, preventDefault: () => undefined });
    }
  };
  if (breakCapture) {
    document.getElementById("side")!.getBoundingClientRect = () => { throw new Error("detached"); };
  }
  fire(root, "click");
  fire(form, "submit");
  await vi.waitFor(() => expect(saves).toHaveLength(1));
  return { layout: saves[0].layout, targets };
}

it("stores fingerprints for every anchor and a baseline when a view is saved", async () => {
  const { layout, targets } = await saveView(false);
  expect(Object.keys(layout.fingerprints ?? {}).sort()).toEqual(targets.map((target) => target.signature).sort());
  expect(layout.baseline).toMatchObject({ kind: expect.any(String), outline: expect.any(Array) });
});

it("still saves the view when capturing a fingerprint throws", async () => {
  const { layout } = await saveView(true);
  expect(layout).toMatchObject({ name: "Mine" });
  expect(layout.fingerprints).toBeUndefined();
  expect(layout.baseline).toBeUndefined();
});

it("clears a view's repair state when it is saved again", async () => {
  const { shapeKey, emptyShape } = await import("../../src/shared/heal-store");
  const id = "altview_layout:11111111-1111-4111-8111-111111111111";
  const mine = shapeKey(location.hostname, "other", "/", id);
  const theirs = shapeKey(location.hostname, "other", "/", "altview_layout:22222222-2222-4222-8222-222222222222");
  await saveView(false, {
    ["altview_heal:" + location.hostname]: { version: 1, shapes: { [mine]: { ...emptyShape(), attempts: 2 }, [theirs]: { ...emptyShape(), attempts: 1 } } },
  });
  const set = chrome.storage.local.set as unknown as ReturnType<typeof vi.fn>;
  const healWrite = () => set.mock.calls.map(([values]) => values["altview_heal:" + location.hostname]).find(Boolean);
  await vi.waitFor(() => expect(healWrite()).toBeDefined());
  expect(Object.keys((healWrite() as { shapes: Record<string, unknown> }).shapes)).toEqual([theirs]);
});

describe("saved views that know what they expect of the page", () => {
  const key = "altview_url_layout:" + "a".repeat(64);
  const id = "altview_layout:33333333-3333-4333-8333-333333333333";
  const healKey = () => "altview_heal:" + location.hostname;
  let values: Record<string, unknown>;
  let listeners: Listener[];

  async function mount(options: { fingerprinted: boolean; remove?: string[]; appliesTo?: "page" | "similar" }) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    document.body.innerHTML = '<main><section id="feed"><h2>Feed</h2></section><aside id="side"><h2>Side</h2></aside></main>';
    const { anchorFor } = await import("../../src/content/layout-dom");
    const { captureLayoutFingerprints } = await import("../../src/content/fingerprint-capture");
    const edits = ["feed", "side"].map((name) => ({ kind: "hide", target: anchorFor(document.getElementById(name)!)! }));
    const captured = captureLayoutFingerprints(edits as never)!;
    const record = {
      layout: { version: 1, name: "Mine", edits, ...(options.fingerprinted ? captured : {}) }, url: location.href,
      domain: location.hostname, appliesTo: options.appliesTo ?? "page", enabled: true, savedAt: 1, pageKey: key,
    };
    values = { ["altview_site_layouts:" + location.hostname]: [{ id, appliesTo: record.appliesTo, enabled: true, pageKey: key }], [id]: record };
    listeners = installChrome(async (message?: unknown) =>
      (message as { type?: string } | undefined)?.type === "ALTVIEW_AUTHORING_SCOPE" ? { key, legacyKey: null } : undefined);
    (chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (keys: unknown) =>
      Object.fromEntries([keys].flat().filter((name) => (name as string) in values).map((name) => [name, structuredClone(values[name as string])])));
    (chrome.storage.local.set as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (next: Record<string, unknown>) => {
      Object.assign(values, structuredClone(next));
    });
    for (const name of options.remove ?? []) document.getElementById(name)!.remove();
    await import("../../src/content/layout-authoring");
    await vi.advanceTimersByTimeAsync(0);
  }

  const hidden = (name: string) => document.getElementById(name)?.style.display === "none";

  afterEach(() => vi.useRealTimers());

  it("applies a view whose element arrives after the early attempts, without recording a failure", async () => {
    await mount({ fingerprinted: true, remove: ["side"] });
    const side = document.createElement("aside");
    side.id = "side";
    side.innerHTML = "<h2>Side</h2>";
    await vi.advanceTimersByTimeAsync(1500);
    // Missing early on: the whole view stays off, as the site's own layout is intact.
    expect(hidden("feed")).toBe(false);
    document.querySelector("main")!.append(side);
    await vi.advanceTimersByTimeAsync(540);
    expect(hidden("feed")).toBe(true);
    expect(hidden("side")).toBe(true);
    expect(JSON.stringify(values[healKey()] ?? null)).not.toContain("lastFailure");
  });

  it("leaves the page alone and records the failure when the element is still missing at the idle check", async () => {
    await mount({ fingerprinted: true, remove: ["side"] });
    await vi.advanceTimersByTimeAsync(2100);
    expect(hidden("feed")).toBe(false);
    const state = values[healKey()] as { shapes: Record<string, { lastFailure?: { kind: string } }> };
    expect(Object.values(state.shapes)[0].lastFailure?.kind).toBe("missing");
  });

  it("applies an older view without fingerprints as before, then gives it fingerprints without touching its edits", async () => {
    await mount({ fingerprinted: false });
    const before = structuredClone((values[id] as { layout: { edits: unknown } }).layout.edits);
    expect(hidden("feed")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    const stored = (values[id] as { layout: { edits: unknown; fingerprints?: object; baseline?: object } }).layout;
    expect(Object.keys(stored.fingerprints ?? {})).toHaveLength(2);
    expect(stored.baseline).toBeDefined();
    expect(stored.edits).toEqual(before);
  });

  it("does not describe an older view whose element is missing", async () => {
    await mount({ fingerprinted: false, remove: ["side"] });
    await vi.advanceTimersByTimeAsync(2100);
    expect(JSON.stringify(values[id])).not.toContain("fingerprints");
    expect(values[healKey()]).toBeUndefined();
  });

  it("stops the idle check when the editor opens", async () => {
    await mount({ fingerprinted: true, remove: ["side"] });
    const reply = vi.fn();
    listeners[0]({ channel: "altview-authoring", command: "start", url: location.href },
      { id: "altview", url: "chrome-extension://altview/config.html" }, reply);
    await vi.advanceTimersByTimeAsync(10);
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(values[healKey()]).toBeUndefined();
  });
});
