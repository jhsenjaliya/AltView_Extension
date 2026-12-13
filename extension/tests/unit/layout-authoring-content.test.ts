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
