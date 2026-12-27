import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockLayoutRects } from "./helpers/layout-rects";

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
  const healKey = () => "altview_heal:" + location.hostname;
  const HTML = '<main><section id="feed"><h2>Feed</h2></section><aside id="side"><h2>Side</h2></aside>' +
    '<div id="mover"><h2>Mover</h2></div><div id="dest"><div id="kid"><h2>Kid</h2></div></div></main>';
  let values: Record<string, unknown>;
  let listeners: Listener[];

  interface View {
    id: string;
    appliesTo: "page" | "site";
    /** Elements the view hides, and whether it also moves `mover` into `dest`. */
    hides: string[];
    relocate?: boolean;
    fingerprinted: boolean;
    savedAt?: number;
  }

  const viewId = (name: string) => "altview_layout:" + name.padEnd(8, "0") + "-0000-4000-8000-000000000000";

  async function mount(views: View[], options: { remove?: string[]; mutate?: () => void; heal?: (shapeKeyFor: (id: string) => string) => unknown } = {}) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    mockLayoutRects();
    document.body.innerHTML = HTML;
    const { anchorFor } = await import("../../src/content/layout-dom");
    const { captureLayoutFingerprints } = await import("../../src/content/fingerprint-capture");
    const { pageMatch } = await import("../../src/shared/page-kind");
    const { shapeKey } = await import("../../src/shared/heal-store");
    const anchor = (name: string) => anchorFor(document.getElementById(name)!)!;
    const here = pageMatch(location.href, document)!;
    values = {};
    const index: unknown[] = [];
    for (const view of views) {
      const edits = [
        ...view.hides.map((name) => ({ kind: "hide", target: anchor(name) })),
        ...(view.relocate ? [{ kind: "relocate", source: anchor("mover"), container: anchor("dest"), index: 0 }] : []),
      ];
      const captured = captureLayoutFingerprints(edits as never)!;
      values[view.id] = {
        layout: { version: 1, name: "Mine " + view.id.slice(15, 19), edits, ...(view.fingerprinted ? captured : {}) },
        url: location.href, domain: location.hostname, appliesTo: view.appliesTo, enabled: true, savedAt: view.savedAt ?? 1,
        ...(view.appliesTo === "page" ? { pageKey: key } : {}),
      };
      index.push({ id: view.id, appliesTo: view.appliesTo, enabled: true, ...(view.appliesTo === "page" ? { pageKey: key } : {}) });
    }
    values["altview_site_layouts:" + location.hostname] = index;
    if (options.heal) values[healKey()] = options.heal((id) => shapeKey(location.hostname, here.kind, here.template, id));
    listeners = installChrome(async (message?: unknown) =>
      (message as { type?: string } | undefined)?.type === "ALTVIEW_AUTHORING_SCOPE" ? { key, legacyKey: null } : undefined);
    (chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (keys: unknown) =>
      Object.fromEntries([keys].flat().filter((name) => (name as string) in values).map((name) => [name, structuredClone(values[name as string])])));
    (chrome.storage.local.set as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (next: Record<string, unknown>) => {
      Object.assign(values, structuredClone(next));
    });
    for (const name of options.remove ?? []) document.getElementById(name)!.remove();
    options.mutate?.();
    await import("../../src/content/layout-authoring");
    await vi.advanceTimersByTimeAsync(0);
    return { anchor };
  }

  const hidden = (name: string) => document.getElementById(name)?.style.display === "none";
  const healed = () => values[healKey()] as { shapes: Record<string, Record<string, any>> } | undefined;
  const messages = (type: string) =>
    (chrome.runtime.sendMessage as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(([message]) => message?.type === type);

  afterEach(() => vi.useRealTimers());

  const A = viewId("aaaa");
  const B = viewId("bbbb");

  it("applies a view whose element arrives after the early attempts, without recording a failure", async () => {
    await mount([{ id: A, appliesTo: "page", hides: ["feed", "side"], fingerprinted: true }], { remove: ["side"] });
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
    await mount([{ id: A, appliesTo: "page", hides: ["feed", "side"], fingerprinted: true }], { remove: ["side"] });
    await vi.advanceTimersByTimeAsync(2100);
    expect(hidden("feed")).toBe(false);
    expect(Object.values(healed()!.shapes)[0].lastFailure?.kind).toBe("missing");
  });

  it("judges a healthy view on the clean page, not on the page its own edits changed", async () => {
    await mount([{ id: A, appliesTo: "page", hides: ["feed", "side"], relocate: true, fingerprinted: true }]);
    expect(hidden("feed")).toBe(true);
    expect(document.getElementById("dest")!.contains(document.getElementById("mover"))).toBe(true);
    await vi.advanceTimersByTimeAsync(2100);
    // The edits are still on, and the idle check found nothing wrong with the page.
    expect(hidden("feed")).toBe(true);
    expect(hidden("side")).toBe(true);
    expect(document.getElementById("dest")!.contains(document.getElementById("mover"))).toBe(true);
    const state = healed();
    expect(state === undefined || Object.values(state.shapes).every((shape) =>
      shape.lastFailure === undefined && Object.keys(shape.overrides).length === 0)).toBe(true);
  });

  it("counts a healthy site-wide view's anchors as resolved, not missing, at the idle check", async () => {
    await mount([{ id: A, appliesTo: "site", hides: ["feed"], fingerprinted: true }]);
    await vi.advanceTimersByTimeAsync(2100);
    expect(hidden("feed")).toBe(true);
    expect(Object.values(healed()!.shapes)[0].hits).toEqual({ [Object.keys(Object.values(healed()!.shapes)[0].hits)[0]]: [1] });
  });

  it("leaves a lower view's pending repair alone when a higher view only appears at idle", async () => {
    let pending: unknown;
    await mount([
      { id: A, appliesTo: "page", hides: ["side"], fingerprinted: true },
      { id: B, appliesTo: "site", hides: ["feed"], fingerprinted: true },
    ], { remove: ["side"], heal: (shapeKeyFor) => {
      const layout = (values[B] as { layout: { edits: { target: { signature: string } }[]; fingerprints: Record<string, unknown> } }).layout;
      const signature = layout.edits[0].target.signature;
      pending = { shapeKeyFor, signature };
      return { version: 1, shapes: { [shapeKeyFor(B)]: {
        rebinds: { [signature]: { target: layout.edits[0].target, fingerprint: layout.fingerprints[signature], state: "pending" } },
        attempts: 1, failedAttempts: 0, modelCalls: 0, lastAttempt: Date.now() - 1000, open: true, overrides: {}, hits: {},
      } } };
    } });
    // Early: A is off (its element is missing), so B is the view on the page.
    expect(hidden("feed")).toBe(true);
    const side = document.createElement("aside");
    side.id = "side";
    side.innerHTML = "<h2>Side</h2>";
    await vi.advanceTimersByTimeAsync(1500);
    document.querySelector("main")!.append(side);
    await vi.advanceTimersByTimeAsync(700);
    // At idle A appears and takes over; B was not shown, so its repair is neither confirmed nor failed.
    expect(hidden("side")).toBe(true);
    const { shapeKeyFor, signature } = pending as { shapeKeyFor: (id: string) => string; signature: string };
    const shape = healed()!.shapes[shapeKeyFor(B)];
    expect(shape.rebinds[signature].state).toBe("pending");
    expect(shape).toMatchObject({ attempts: 1, failedAttempts: 0, open: true });
  });

  it("fails a pending repair when the view it belongs to is judged hard-blocked at idle", async () => {
    let signature = "";
    let shapeId = "";
    await mount([{ id: A, appliesTo: "page", hides: ["feed", "side"], fingerprinted: true }], { remove: ["side"], heal: (shapeKeyFor) => {
      const layout = (values[A] as { layout: { edits: { target: { signature: string } }[]; fingerprints: Record<string, unknown> } }).layout;
      signature = layout.edits[0].target.signature;
      shapeId = shapeKeyFor(A);
      return { version: 1, shapes: { [shapeId]: {
        rebinds: { [signature]: { target: layout.edits[0].target, fingerprint: layout.fingerprints[signature], state: "pending" } },
        attempts: 1, failedAttempts: 0, modelCalls: 0, lastAttempt: Date.now() - 1000, open: true, overrides: {}, hits: {},
      } } };
    } });
    await vi.advanceTimersByTimeAsync(2100);
    const shape = healed()!.shapes[shapeId];
    expect(shape.rebinds).toEqual({});
    expect(shape).toMatchObject({ failedAttempts: 1, open: false });
  });

  // `side` lost its id, so the view's anchor for it no longer resolves, but the element is still plainly there.
  const renameSide = () => { document.getElementById("side")!.id = "side-2"; };

  it("repairs a hard-drifted view in the background: a pending rebind, and the page itself untouched", async () => {
    await mount([{ id: A, appliesTo: "page", hides: ["feed", "side"], fingerprinted: true }], { mutate: renameSide });
    const before = document.body.innerHTML;
    await vi.advanceTimersByTimeAsync(2100);
    await vi.advanceTimersByTimeAsync(50);
    expect(hidden("feed")).toBe(false);
    expect(document.body.innerHTML).toBe(before);
    const shape = Object.values(healed()!.shapes)[0];
    expect(shape).toMatchObject({ attempts: 1, failedAttempts: 0, open: true });
    const [rebind] = Object.values(shape.rebinds);
    expect(rebind).toMatchObject({ state: "pending", fingerprint: { tag: "aside", stableId: "side-2" } });
  });

  it("stops a repair in flight when a view gets applied to the page after all", async () => {
    let resume!: () => void;
    vi.stubGlobal("scheduler", { yield: () => new Promise<void>((resolve) => { resume = resolve; }) });
    try {
      await mount([{ id: A, appliesTo: "page", hides: ["feed", "side"], fingerprinted: true }], {
        mutate: () => { document.getElementById("feed")!.id = "feed-2"; renameSide(); },
      });
      await vi.advanceTimersByTimeAsync(1990);
      await vi.advanceTimersByTimeAsync(20);
      // The first of two broken elements is repaired; the attempt waits before the second.
      expect(resume).toBeDefined();
      expect(hidden("feed-2")).toBe(false);
      // The site puts its markup back, and the next replay applies the view.
      document.getElementById("feed-2")!.id = "feed";
      document.getElementById("side-2")!.id = "side";
      await vi.advanceTimersByTimeAsync(200);
      expect(hidden("feed")).toBe(true);
      resume();
      await vi.advanceTimersByTimeAsync(50);
      const shape = Object.values(healed()!.shapes)[0];
      expect(shape).toMatchObject({ attempts: 1, failedAttempts: 0, open: true, rebinds: {} });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not repair while another view is on the page", async () => {
    await mount([
      { id: A, appliesTo: "page", hides: ["side"], fingerprinted: true },
      { id: B, appliesTo: "site", hides: ["feed"], fingerprinted: true },
    ], { mutate: renameSide });
    await vi.advanceTimersByTimeAsync(2100);
    await vi.advanceTimersByTimeAsync(50);
    expect(hidden("feed")).toBe(true);
    const shape = Object.entries(healed()!.shapes).find(([name]) => name.endsWith(A))![1];
    expect(shape).toMatchObject({ attempts: 0, open: false, rebinds: {} });
    expect(shape.lastFailure?.kind).toBe("missing");
  });

  it("applies an older view without fingerprints as before and asks the background to describe it", async () => {
    await mount([{ id: A, appliesTo: "page", hides: ["feed", "side"], fingerprinted: false }]);
    expect(hidden("feed")).toBe(true);
    await vi.advanceTimersByTimeAsync(2100);
    const [[message]] = messages("ALTVIEW_AUTHORING_BACKFILL");
    expect(message).toMatchObject({ id: A, edits: (values[A] as { layout: { edits: unknown } }).layout.edits });
    expect(Object.keys(message.fingerprints)).toHaveLength(2);
    expect(messages("ALTVIEW_AUTHORING_BACKFILL")).toHaveLength(1);
    // The page never writes layout records and never touches heal state for views without fingerprints.
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    const reads = (chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>).mock.calls.flat(2);
    expect(reads).not.toContain(healKey());
  });

  it("tries an older view once per page load even when its element is missing", async () => {
    await mount([{ id: A, appliesTo: "page", hides: ["feed", "side"], fingerprinted: false }], { remove: ["side"] });
    await vi.advanceTimersByTimeAsync(2100);
    expect(messages("ALTVIEW_AUTHORING_BACKFILL")).toHaveLength(0);
    expect(healed()).toBeUndefined();
  });

  it("stops the idle check when the editor opens", async () => {
    await mount([{ id: A, appliesTo: "page", hides: ["feed", "side"], fingerprinted: true }], { remove: ["side"] });
    const reply = vi.fn();
    listeners[0]({ channel: "altview-authoring", command: "start", url: location.href },
      { id: "altview", url: "chrome-extension://altview/config.html" }, reply);
    await vi.advanceTimersByTimeAsync(10);
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(values[healKey()]).toBeUndefined();
  });

  it("skips ALTVIEW_AUTHORING_SCOPE when migration is complete and applies incrementally on retry", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    mockLayoutRects();
    document.body.innerHTML = HTML;
    const { anchorFor } = await import("../../src/content/layout-dom");
    const { pageLayoutKey } = await import("../../src/shared/layout-authoring");
    const { MIGRATION_KEY, MIGRATION_VERSION } = await import("../../src/shared/layout-store");
    const pageKey = await pageLayoutKey(location.href);
    const edits = [
      { kind: "hide", target: anchorFor(document.getElementById("feed")!)! },
      { kind: "hide", target: anchorFor(document.getElementById("side")!)! },
    ];
    values = {
      [MIGRATION_KEY]: { version: MIGRATION_VERSION, skipped: [] },
      ["altview_site_layouts:" + location.hostname]: [{ id: A, appliesTo: "page", enabled: true, pageKey }],
      [A]: {
        layout: { version: 1, name: "Fast", edits },
        url: location.href, domain: location.hostname, appliesTo: "page", enabled: true, savedAt: 1, pageKey,
      },
    };
    document.getElementById("side")!.remove();
    installChrome(async () => undefined);
    (chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (keys: unknown) =>
      Object.fromEntries([keys].flat().filter((name) => (name as string) in values).map((name) => [name, structuredClone(values[name as string])])));
    const measureSpy = vi.spyOn(performance, "measure");

    await import("../../src/content/layout-authoring");
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(hidden("feed")).toBe(true));
    expect(messages("ALTVIEW_AUTHORING_SCOPE")).toHaveLength(0);

    // Watch `feed.style.display`: incremental retry must NOT clear and re-apply `feed`.
    const feed = document.getElementById("feed")!;
    const setPropertySpy = vi.spyOn(feed.style, "setProperty");
    const side = document.createElement("aside");
    side.id = "side";
    side.innerHTML = "<h2>Side</h2>";
    document.querySelector("main")!.append(side);
    await vi.advanceTimersByTimeAsync(400);
    expect(hidden("feed")).toBe(true);
    expect(hidden("side")).toBe(true);
    expect(setPropertySpy).not.toHaveBeenCalled();
    expect(measureSpy.mock.calls.some(([name]) => name === "altview:scope")).toBe(true);
    expect(measureSpy.mock.calls.some(([name]) => name === "altview:apply")).toBe(true);
  });

  it("keeps a non-id shell div view applied after a Reddit-like feed hydrates past 1200 divs", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    mockLayoutRects();
    document.body.innerHTML = '<main id="main-content"><shreddit-feed></shreddit-feed></main>' +
      '<div id="right-sidebar-container"><div class="promo-shell"><h2>Popular Communities</h2></div></div>';
    const promo = document.querySelector<HTMLElement>(".promo-shell")!;
    const feed = document.querySelector("shreddit-feed")!;
    const { anchorFor } = await import("../../src/content/layout-dom");
    const { captureLayoutFingerprints } = await import("../../src/content/fingerprint-capture");
    const { pageLayoutKey } = await import("../../src/shared/layout-authoring");
    const { MIGRATION_KEY, MIGRATION_VERSION } = await import("../../src/shared/layout-store");
    const pageKey = await pageLayoutKey(location.href);
    const edits = [{ kind: "hide", target: anchorFor(promo)! }];
    const captured = captureLayoutFingerprints(edits as never)!;
    values = {
      [MIGRATION_KEY]: { version: MIGRATION_VERSION, skipped: [] },
      ["altview_site_layouts:" + location.hostname]: [{ id: A, appliesTo: "page", enabled: true, pageKey }],
      [A]: {
        layout: { version: 1, name: "Hide promo", edits, ...captured },
        url: location.href, domain: location.hostname, appliesTo: "page", enabled: true, savedAt: 1, pageKey,
      },
    };
    installChrome(async () => undefined);
    (chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (keys: unknown) =>
      Object.fromEntries([keys].flat().filter((name) => (name as string) in values).map((name) => [name, structuredClone(values[name as string])])));
    (chrome.storage.local.set as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (next: Record<string, unknown>) => {
      Object.assign(values, structuredClone(next));
    });

    await import("../../src/content/layout-authoring");
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(promo.style.display).toBe("none"));

    // Simulate Reddit hydrating 28 posts (~1,260 divs) before the 2s idle check runs.
    const postMarkup = "<div><span>x</span></div>".repeat(45);
    for (let i = 0; i < 28; i++) {
      const post = document.createElement("shreddit-post");
      post.innerHTML = postMarkup;
      feed.append(post);
    }
    expect(document.getElementsByTagName("div").length).toBeGreaterThan(1200);

    await vi.advanceTimersByTimeAsync(2100);
    expect(promo.style.display).toBe("none");
    expect(JSON.stringify(values[healKey()] ?? null)).not.toContain("lastFailure");
  });

  it("waits for shreddit-app to swap on Reddit SPA navigation before applying the destination layout", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    mockLayoutRects();
    document.body.innerHTML = '<shreddit-app pagetype="popular" routename="frontpage" correlation-id="c1">' +
      '<main id="main-content"><div id="target"><h2>Content</h2></div></main></shreddit-app>';
    const target = document.getElementById("target")!;
    const app = document.querySelector("shreddit-app")!;
    const { anchorFor } = await import("../../src/content/layout-dom");
    const { pageLayoutKey } = await import("../../src/shared/layout-authoring");
    const { MIGRATION_KEY, MIGRATION_VERSION } = await import("../../src/shared/layout-store");
    const postUrl = new URL("/r/BMAD_Method/comments/1qepz7w/so_many_methodologies/", location.origin).href;
    const postKey = await pageLayoutKey(postUrl);
    const edits = [{ kind: "style", target: anchorFor(target)!, preset: { width: "wide" } }];
    values = {
      [MIGRATION_KEY]: { version: MIGRATION_VERSION, skipped: [] },
      ["altview_site_layouts:" + location.hostname]: [{ id: A, appliesTo: "page", enabled: true, pageKey: postKey }],
      [A]: {
        layout: { version: 1, name: "Wide post", edits },
        url: postUrl, domain: location.hostname, appliesTo: "page", enabled: true, savedAt: 1, pageKey: postKey,
      },
    };
    installChrome(async () => undefined);
    const getSpy = chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>;
    getSpy.mockImplementation(async (keys: unknown) =>
      Object.fromEntries([keys].flat().filter((name) => (name as string) in values).map((name) => [name, structuredClone(values[name as string])])));

    await import("../../src/content/layout-authoring");
    await vi.waitFor(() => expect(getSpy.mock.calls.length).toBe(2));
    const callsAfterStart = getSpy.mock.calls.length;

    // A normal non-persisted pageshow must not trigger a redundant scope reload.
    window.dispatchEvent(new Event("pageshow"));
    await vi.advanceTimersByTimeAsync(10);
    expect(getSpy.mock.calls.length).toBe(callsAfterStart);

    // Navigate to the post URL while <shreddit-app> still renders the old page.
    const originalUrl = location.href;
    history.pushState({}, "", postUrl);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await vi.advanceTimersByTimeAsync(200);
    expect(target.style.width).toBe("");

    // Once Reddit swaps <shreddit-app>'s attributes, the post layout applies immediately.
    app.setAttribute("pagetype", "post_detail");
    app.setAttribute("routename", "post_page");
    app.setAttribute("correlation-id", "c2");
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(target.style.width).toBe("100%"));

    // Restore URL for following tests.
    history.replaceState({}, "", originalUrl);
  });

  it("does not reload and re-apply when storage only receives backfilled fingerprints", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    mockLayoutRects();
    document.body.innerHTML = HTML;
    const { anchorFor } = await import("../../src/content/layout-dom");
    const { captureLayoutFingerprints } = await import("../../src/content/fingerprint-capture");
    const { pageLayoutKey } = await import("../../src/shared/layout-authoring");
    const { MIGRATION_KEY, MIGRATION_VERSION } = await import("../../src/shared/layout-store");
    const pageKey = await pageLayoutKey(location.href);
    const edits = [{ kind: "hide", target: anchorFor(document.getElementById("feed")!)! }];
    const baseRecord = {
      layout: { version: 1, name: "Hide feed", edits },
      url: location.href, domain: location.hostname, appliesTo: "page", enabled: true, savedAt: 1, pageKey,
    };
    const captured = captureLayoutFingerprints(edits as never)!;
    values = {
      [MIGRATION_KEY]: { version: MIGRATION_VERSION, skipped: [] },
      ["altview_site_layouts:" + location.hostname]: [{ id: A, appliesTo: "page", enabled: true, pageKey }],
      [A]: baseRecord,
    };
    let onStorage: ((changes: Record<string, chrome.storage.StorageChange>, area: string) => void) | null = null;
    installChrome(async () => undefined);
    (chrome.storage.onChanged.addListener as unknown as ReturnType<typeof vi.fn>).mockImplementation((fn) => {
      onStorage = fn;
    });
    const getSpy = chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>;
    getSpy.mockImplementation(async (keys: unknown) =>
      Object.fromEntries([keys].flat().filter((name) => (name as string) in values).map((name) => [name, structuredClone(values[name as string])])));

    await import("../../src/content/layout-authoring");
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(hidden("feed")).toBe(true));
    const readsBefore = getSpy.mock.calls.length;

    onStorage!({
      [A]: { oldValue: baseRecord, newValue: { ...baseRecord, layout: { ...baseRecord.layout, ...captured } } },
    }, "local");
    await vi.advanceTimersByTimeAsync(20);
    expect(getSpy.mock.calls.length).toBe(readsBefore);
    expect(hidden("feed")).toBe(true);
  });

  it("enables early CSS before running subsequent non-early edits in the same apply pass", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    mockLayoutRects();
    document.body.innerHTML = '<main id="main-content"><section id="feed"><h2>Feed</h2></section></main>' +
      '<div id="right-sidebar-container"><h2>Sidebar</h2></div>';
    const feed = document.getElementById("feed")!;
    const sidebar = document.getElementById("right-sidebar-container")!;
    const { anchorFor } = await import("../../src/content/layout-dom");
    const { pageLayoutKey } = await import("../../src/shared/layout-authoring");
    const { MIGRATION_KEY, MIGRATION_VERSION } = await import("../../src/shared/layout-store");
    const pageKey = await pageLayoutKey(location.href);
    const sideAnchor = anchorFor(sidebar)!;
    const feedAnchor = anchorFor(feed)!;
    // Spy on early style state when feed's non-early edit (`collapse`) inserts its toggle.
    let earlySheetDisabledDuringNonEarlyEdit: boolean | null = null;
    const origBefore = feed.before.bind(feed);
    vi.spyOn(feed, "before").mockImplementation((...nodes) => {
      const early = document.getElementById("altview-early") as HTMLStyleElement | null;
      if (early) earlySheetDisabledDuringNonEarlyEdit = early.sheet?.disabled ?? false;
      return origBefore(...nodes);
    });
    values = {
      [MIGRATION_KEY]: { version: MIGRATION_VERSION, skipped: [] },
      ["altview_site_layouts:" + location.hostname]: [{ id: A, appliesTo: "page", enabled: true, pageKey }],
      [A]: {
        layout: {
          version: 1,
          name: "Mixed",
          edits: [
            { kind: "hide", target: sideAnchor },
            { kind: "collapse", target: feedAnchor },
          ],
          earlySelectors: { [sideAnchor.signature]: "div#right-sidebar-container" },
        },
        url: location.href, domain: location.hostname, appliesTo: "page", enabled: true, savedAt: 1, pageKey,
      },
    };
    installChrome(async () => undefined);
    (chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (keys: unknown) =>
      Object.fromEntries([keys].flat().filter((name) => (name as string) in values).map((name) => [name, structuredClone(values[name as string])])));

    await import("../../src/content/layout-authoring");
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(document.getElementById("altview-early")).not.toBeNull());
    expect(earlySheetDisabledDuringNonEarlyEdit).toBe(false);
    expect(feed.style.display).toBe("none");
  });

  it("preserves the relocate empty-targets message on click when Move to finds no destination column", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    mockLayoutRects();
    document.body.innerHTML = '<main id="main-content"><section id="card"><h2>Solo card</h2></section></main>';
    const card = document.getElementById("card")!;
    card.getBoundingClientRect = () => ({ left: 100, top: 80, right: 400, bottom: 200, width: 300, height: 120, x: 100, y: 80, toJSON: () => ({}) }) as DOMRect;
    const listeners = installChrome(async () => undefined);
    const registered: { target: EventTarget; type: string; listener: (event: unknown) => void }[] = [];
    const addEventListener = EventTarget.prototype.addEventListener;
    vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation(function (this: EventTarget, type, listener, options) {
      registered.push({ target: this, type, listener: listener as (event: unknown) => void });
      return addEventListener.call(this, type, listener, options);
    });
    const { MIGRATION_KEY, MIGRATION_VERSION } = await import("../../src/shared/layout-store");
    const { pageLayoutKey } = await import("../../src/shared/layout-authoring");
    const pageKey = await pageLayoutKey(location.href);
    values = { [MIGRATION_KEY]: { version: MIGRATION_VERSION, skipped: [] }, ["altview_site_layouts:" + location.hostname]: [] };
    (chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (keys: unknown) =>
      Object.fromEntries([keys].flat().filter((name) => (name as string) in values).map((name) => [name, structuredClone(values[name as string])])));

    await import("../../src/content/layout-authoring");
    await vi.advanceTimersByTimeAsync(0);
    const reply = vi.fn();
    listeners[0]({ channel: "altview-authoring", command: "start", url: location.href },
      { id: "altview", url: "chrome-extension://altview/config.html" }, reply);
    await vi.waitFor(() => expect(reply).toHaveBeenCalledWith(expect.objectContaining({ ok: true })));
    expect(pageKey).toBeTruthy();

    const editorHost = document.getElementById("altview-layout-editor")!;
    const root = editorHost.shadowRoot!;
    card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const relocateBtn = root.querySelector<HTMLButtonElement>('[data-action="relocate"]')!;
    for (const entry of registered.filter((item) => item.target === relocateBtn && item.type === "pointerdown")) {
      entry.listener({ type: "pointerdown", button: 0, pointerId: 1, clientX: 10, clientY: 10, currentTarget: relocateBtn });
    }
    for (const entry of registered.filter((item) => item.target === root && item.type === "click")) {
      entry.listener({ type: "click", isTrusted: true, detail: 1, target: relocateBtn, composedPath: () => [relocateBtn, root, editorHost] });
    }
    expect(root.querySelector(".meta")!.textContent).toBe("There is no other column on this page to move this into.");
  });

  it("shows an error instead of failing silently when saving with a whitespace-only name", async () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    document.body.innerHTML = '<main><section id="feed"><h2>Feed</h2></section></main>';
    const { anchorFor } = await import("../../src/content/layout-dom");
    const target = anchorFor(document.getElementById("feed")!)!;
    const id = "altview_layout:11111111-1111-4111-8111-111111111111";
    const record = {
      layout: { version: 1, name: "Mine", edits: [{ kind: "enhance", target, enhancement: { kind: "emphasis" } }] },
      url: location.href, domain: location.hostname, appliesTo: "page", enabled: true, savedAt: 1,
    };
    const saves: unknown[] = [];
    const listeners = installChrome(async () => undefined);
    (chrome.runtime.sendMessage as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (message: { type: string }) => {
      if (message.type === "ALTVIEW_AUTHORING_SCOPE") return { key: "altview_url_layout:" + "a".repeat(64), legacyKey: null };
      if (message.type === "ALTVIEW_AUTHORING_SAVE") { saves.push(message); return { ok: true, id }; }
      return undefined;
    });
    (chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (keys: unknown) => {
      const names = Array.isArray(keys) ? keys : [keys];
      const map: Record<string, unknown> = {
        ["altview_site_layouts:" + location.hostname]: [{ id, appliesTo: "page", enabled: true }], [id]: record,
      };
      return Object.fromEntries(names.filter((name) => name in map).map((name) => [name, map[name]]));
    });
    const registered: { target: EventTarget; type: string; listener: (event: unknown) => void }[] = [];
    const addEventListener = EventTarget.prototype.addEventListener;
    vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation(function (this: EventTarget, type, listener, options) {
      registered.push({ target: this, type, listener: listener as (event: unknown) => void });
      return addEventListener.call(this, type, listener, options);
    });
    await import("../../src/content/layout-authoring");
    const reply = vi.fn();
    listeners[0]({ channel: "altview-authoring", command: "start", url: location.href, layout: id },
      { id: "altview", url: "chrome-extension://altview/config.html" }, reply);
    await vi.waitFor(() => expect(reply).toHaveBeenCalledWith(expect.objectContaining({ ok: true })));

    const root = document.getElementById("altview-layout-editor")!.shadowRoot!;
    const form = root.querySelector(".save")!;
    const nameInput = root.querySelector<HTMLInputElement>(".save .name")!;
    nameInput.value = "   ";
    const fire = (el: EventTarget, type: string) => {
      for (const entry of registered.filter((item) => item.target === el && item.type === type)) {
        entry.listener({ type, isTrusted: true, target: form, preventDefault: () => undefined });
      }
    };
    fire(root, "click");
    fire(form, "submit");
    expect(saves).toHaveLength(0);
    expect(root.querySelector(".meta")!.textContent).toBe("Enter a layout name.");
  });

  it("saves an edited site-wide layout even when a pre-existing edit targets an element absent on this page", async () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    document.body.innerHTML = '<main><section id="feed"><h2>Feed</h2></section></main>';
    const { anchorFor } = await import("../../src/content/layout-dom");
    const feedTarget = anchorFor(document.getElementById("feed")!)!;
    const absentTarget = { tag: "aside", signature: "deadbeef.cafebabe" };
    const id = "altview_layout:11111111-1111-4111-8111-111111111111";
    const record = {
      layout: {
        version: 1,
        name: "Site view",
        edits: [
          { kind: "enhance", target: feedTarget, enhancement: { kind: "emphasis" } },
          { kind: "hide", target: absentTarget },
        ],
      },
      url: location.href, domain: location.hostname, appliesTo: "site", enabled: true, savedAt: 1,
    };
    const saves: { url: string; layout: { name: string } }[] = [];
    const listeners = installChrome(async () => undefined);
    (chrome.runtime.sendMessage as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (message: { type: string }) => {
      if (message.type === "ALTVIEW_AUTHORING_SCOPE") return { key: "altview_url_layout:" + "a".repeat(64), legacyKey: null };
      if (message.type === "ALTVIEW_AUTHORING_SAVE") { saves.push(message as never); return { ok: true, id }; }
      return undefined;
    });
    (chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (keys: unknown) => {
      const names = Array.isArray(keys) ? keys : [keys];
      const map: Record<string, unknown> = {
        ["altview_site_layouts:" + location.hostname]: [{ id, appliesTo: "site", enabled: true }], [id]: record,
      };
      return Object.fromEntries(names.filter((name) => name in map).map((name) => [name, map[name]]));
    });
    const registered: { target: EventTarget; type: string; listener: (event: unknown) => void }[] = [];
    const addEventListener = EventTarget.prototype.addEventListener;
    vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation(function (this: EventTarget, type, listener, options) {
      registered.push({ target: this, type, listener: listener as (event: unknown) => void });
      return addEventListener.call(this, type, listener, options);
    });
    await import("../../src/content/layout-authoring");
    const reply = vi.fn();
    listeners[0]({ channel: "altview-authoring", command: "start", url: location.href, layout: id },
      { id: "altview", url: "chrome-extension://altview/config.html" }, reply);
    await vi.waitFor(() => expect(reply).toHaveBeenCalledWith(expect.objectContaining({ ok: true })));

    // Hash-only URL change while editing must keep the editor open and send the current URL on save.
    const originalUrl = location.href;
    history.replaceState({}, "", originalUrl + "#section-2");
    window.dispatchEvent(new PopStateEvent("popstate"));

    const root = document.getElementById("altview-layout-editor")!.shadowRoot!;
    const form = root.querySelector(".save")!;
    root.querySelector<HTMLInputElement>(".save .name")!.value = "Site view v2";
    const fire = (el: EventTarget, type: string) => {
      for (const entry of registered.filter((item) => item.target === el && item.type === type)) {
        entry.listener({ type, isTrusted: true, target: form, preventDefault: () => undefined });
      }
    };
    fire(root, "click");
    fire(form, "submit");
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].layout.name).toBe("Site view v2");
    expect(saves[0].url).toBe(originalUrl + "#section-2");
    history.replaceState({}, "", originalUrl);
  });

  it("dims the control pane, shows a spinner next to Saving…, and disables all inputs while saving", async () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    document.body.innerHTML = '<main><section id="feed"><h2>Feed</h2></section></main>';
    const { anchorFor } = await import("../../src/content/layout-dom");
    const target = anchorFor(document.getElementById("feed")!)!;
    const id = "altview_layout:11111111-1111-4111-8111-111111111111";
    const record = {
      layout: { version: 1, name: "Mine", edits: [{ kind: "enhance", target, enhancement: { kind: "emphasis" } }] },
      url: location.href, domain: location.hostname, appliesTo: "page", enabled: true, savedAt: 1,
    };
    let finishSave!: (value: { ok: boolean; reason?: string; id?: string }) => void;
    const listeners = installChrome(async () => undefined);
    (chrome.runtime.sendMessage as unknown as ReturnType<typeof vi.fn>).mockImplementation((message: { type: string }) => {
      if (message.type === "ALTVIEW_AUTHORING_SCOPE") return Promise.resolve({ key: "altview_url_layout:" + "a".repeat(64), legacyKey: null });
      if (message.type === "ALTVIEW_AUTHORING_SAVE") {
        return new Promise((resolve) => { finishSave = resolve; });
      }
      return Promise.resolve(undefined);
    });
    (chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (keys: unknown) => {
      const names = Array.isArray(keys) ? keys : [keys];
      const map: Record<string, unknown> = {
        ["altview_site_layouts:" + location.hostname]: [{ id, appliesTo: "page", enabled: true }], [id]: record,
      };
      return Object.fromEntries(names.filter((name) => name in map).map((name) => [name, map[name]]));
    });
    const registered: { target: EventTarget; type: string; listener: (event: unknown) => void }[] = [];
    const addEventListener = EventTarget.prototype.addEventListener;
    vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation(function (this: EventTarget, type, listener, options) {
      registered.push({ target: this, type, listener: listener as (event: unknown) => void });
      return addEventListener.call(this, type, listener, options);
    });
    await import("../../src/content/layout-authoring");
    const reply = vi.fn();
    listeners[0]({ channel: "altview-authoring", command: "start", url: location.href, layout: id },
      { id: "altview", url: "chrome-extension://altview/config.html" }, reply);
    await vi.waitFor(() => expect(reply).toHaveBeenCalledWith(expect.objectContaining({ ok: true })));

    const root = document.getElementById("altview-layout-editor")!.shadowRoot!;
    const bar = root.querySelector<HTMLElement>(".bar")!;
    const form = root.querySelector<HTMLFormElement>(".save")!;
    const spinner = root.querySelector<HTMLElement>(".spinner")!;
    const fire = (el: EventTarget, type: string) => {
      for (const entry of registered.filter((item) => item.target === el && item.type === type)) {
        entry.listener({ type, isTrusted: true, target: form, preventDefault: () => undefined });
      }
    };
    fire(root, "click");
    fire(form, "submit");
    await vi.waitFor(() => expect(finishSave).toBeDefined());

    expect(bar.dataset.saving).toBe("true");
    expect(bar.getAttribute("aria-busy")).toBe("true");
    expect(spinner.hidden).toBe(false);
    expect(root.querySelector(".meta")!.textContent).toBe("Saving…");
    expect(root.querySelector<HTMLButtonElement>('[data-action="original"]')!.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-action="cancel-save"]')!.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-action="edit-list"]')!.disabled).toBe(true);
    expect(root.querySelector<HTMLInputElement>(".save .name")!.disabled).toBe(true);
    expect(root.querySelector<HTMLInputElement>(".save .description")!.disabled).toBe(true);
    expect(Array.from(root.querySelectorAll<HTMLInputElement>(".applies input")).every((input) => input.disabled)).toBe(true);

    finishSave({ ok: false, reason: "Temporary error" });
    await vi.waitFor(() => expect(bar.dataset.saving).toBe("false"));
    expect(bar.getAttribute("aria-busy")).toBe("false");
    expect(spinner.hidden).toBe(true);
    expect(root.querySelector(".meta")!.textContent).toBe("Temporary error");
    expect(root.querySelector<HTMLInputElement>(".save .name")!.disabled).toBe(false);
    expect(root.querySelector<HTMLButtonElement>('[data-action="cancel-save"]')!.disabled).toBe(false);
  });
});
