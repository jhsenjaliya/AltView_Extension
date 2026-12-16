import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Listener = (message: unknown, sender: unknown, reply: (value: unknown) => void) => boolean;

function installChrome(sendMessage: () => Promise<unknown>) {
  const listeners: Listener[] = [];
  vi.stubGlobal("chrome", {
    runtime: {
      id: "altview",
      getURL: (path: string) => "chrome-extension://altview/" + path,
      sendMessage: vi.fn(sendMessage),
      onMessage: { addListener: (listener: Listener) => listeners.push(listener) },
    },
    storage: {
      onChanged: { addListener: vi.fn() },
      sync: { get: (_key: string, done: (value: object) => void) => done({}) },
      local: { get: vi.fn(async () => ({})) },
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

async function saveView(breakCapture: boolean) {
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
      ["altview_site_layouts:" + location.hostname]: [{ id, appliesTo: "page", enabled: true }], [id]: record,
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
