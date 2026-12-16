import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { captureLayoutFingerprints } from "../../src/content/fingerprint-capture";
import {
  appliedAnchorIds, HealRuntime, IDLE_MIN_DELAY_MS, IDLE_TIMEOUT_MS, substituteAnchors,
} from "../../src/content/heal-runtime";
import { mockLayoutRects } from "./helpers/layout-rects";
import { anchorFor } from "../../src/content/layout-dom";
import { emptyShape, healKey, readHealState, shapeKey, type HealState, type ShapeState } from "../../src/shared/heal-store";
import type { LayoutAnchor, LayoutEdit, SavedLayout } from "../../src/shared/layout-authoring";
import { readLayoutRecord, type LayoutEntry } from "../../src/shared/layout-store";

const DOMAIN = "example.com";
const VERSION = "1.2.3";
const KEY = shapeKey(DOMAIN, "other", "/", "altview_layout:view-1");
const OTHER_KEY = shapeKey(DOMAIN, "other", "/other", "altview_layout:view-1");

let store: Record<string, unknown>;
let clock: number;
let runtime: HealRuntime;
let send: Mock<(message: unknown) => Promise<unknown>>;

function fakeStorage() {
  return {
    get: vi.fn(async (keys: string | string[]) =>
      Object.fromEntries([keys].flat().filter((key) => key in store).map((key) => [key, structuredClone(store[key])]))),
    set: vi.fn(async (values: Record<string, unknown>) => { Object.assign(store, structuredClone(values)); }),
  } as unknown as chrome.storage.LocalStorageArea;
}

function makeRuntime(): HealRuntime {
  send = vi.fn(async (_message: unknown): Promise<unknown> => undefined);
  return new HealRuntime(fakeStorage(), () => clock, VERSION, send);
}

/** What the editor does at the idle check: judge on the clean page (beforeApply), then record. */
function idle(key: string, layout: SavedLayout, appliesTo: "page" | "similar" | "site") {
  runtime.beforeApply(key, layout, appliesTo, true);
  return runtime.idleCheck(key, layout, appliesTo);
}

const byId = (id: string) => document.getElementById(id) as HTMLElement;

function anchor(id: string): LayoutAnchor {
  return anchorFor(byId(id))!;
}

function viewOf(...ids: string[]): SavedLayout {
  const edits: LayoutEdit[] = ids.map((id) => ({ kind: "hide", target: anchor(id) }));
  const captured = captureLayoutFingerprints(edits)!;
  return { version: 1, name: "View", edits, fingerprints: captured.fingerprints, baseline: captured.baseline };
}

function healed(): HealState {
  return readHealState(store[healKey(DOMAIN)]);
}

function seed(shapes: Record<string, ShapeState>): void {
  store[healKey(DOMAIN)] = { version: 1, shapes };
}

beforeEach(async () => {
  mockLayoutRects();
  document.body.innerHTML = '<main><section id="feed"><h2>Feed</h2></section><aside id="side"><h2>Side</h2></aside>' +
    '<section id="extra"><h2>Extra</h2></section></main>';
  store = {};
  clock = 1_000_000;
  runtime = makeRuntime();
  await runtime.load(DOMAIN);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("idle check", () => {
  it("never judges the page the view has edited", async () => {
    const layout = viewOf("feed", "side");
    const onHardDrift = vi.fn();
    runtime.onHardDrift = onHardDrift;
    // The judgement is made on the clean page, as applyView does right after it restores it...
    expect(runtime.beforeApply(KEY, layout, "similar", true).apply).toBe(true);
    // ...and the view's own edits then hide the anchored elements, which stop resolving.
    byId("feed").style.display = "none";
    byId("side").style.display = "none";
    expect(await runtime.idleCheck(KEY, layout, "similar")).toBe("apply");
    await runtime.afterApply(KEY, new Set(Object.keys(layout.fingerprints!)));
    const shape = healed().shapes[KEY];
    expect(shape.lastFailure).toBeUndefined();
    expect(Object.values(shape.hits)).toEqual([[1], [1]]);
    expect(shape.overrides).toEqual({});
    expect(onHardDrift).not.toHaveBeenCalled();
  });

  it("judges nothing unless the clean-page judgement was made for that view", async () => {
    const layout = viewOf("feed");
    runtime.beforeApply(KEY, layout, "page");
    expect(await runtime.idleCheck(KEY, layout, "page")).toBe("aborted");
    expect(store[healKey(DOMAIN)]).toBeUndefined();
  });

  it("skips a view whose expected element is missing and records the failure", async () => {
    const layout = viewOf("feed", "side");
    const sideId = anchor("side").signature;
    byId("side").remove();
    expect(runtime.beforeApply(KEY, layout, "page").apply).toBe(false);
    const onHardDrift = vi.fn();
    runtime.onHardDrift = onHardDrift;
    expect(await idle(KEY, layout, "page")).toBe("skip");
    expect(healed().shapes[KEY].lastFailure).toEqual({ kind: "missing", at: clock });
    expect(onHardDrift).toHaveBeenCalledWith(KEY, [{ id: sideId, saved: expect.objectContaining({ tag: "aside" }) }],
      new Set([byId("feed")]));
  });

  it("does not count an element that arrives late as missing", async () => {
    const layout = viewOf("feed", "side");
    const late = byId("side");
    late.remove();
    expect(runtime.beforeApply(KEY, layout, "page").apply).toBe(false);
    document.querySelector("main")!.append(late);
    expect(await idle(KEY, layout, "page")).toBe("apply");
    expect(healed().shapes[KEY]?.lastFailure).toBeUndefined();
    expect(runtime.beforeApply(KEY, layout, "page").apply).toBe(true);
  });

  it("records nothing when an early look sees a missing element", async () => {
    const layout = viewOf("feed");
    byId("feed").remove();
    runtime.beforeApply(KEY, layout, "page");
    expect(store[healKey(DOMAIN)]).toBeUndefined();
  });

  it("records a hit for each anchor of a non-page view and expects an anchor only after three of five", async () => {
    const layout = viewOf("feed");
    for (let load = 0; load < 3; load++) expect(await idle(KEY, layout, "similar")).toBe("apply");
    expect(Object.values(healed().shapes[KEY].hits)).toEqual([[1, 1, 1]]);
    byId("feed").remove();
    expect(runtime.beforeApply(KEY, layout, "similar").apply).toBe(false);
    // A shape that never saw the element does not expect it.
    expect(runtime.beforeApply(OTHER_KEY, layout, "similar").apply).toBe(true);
    expect(await idle(OTHER_KEY, layout, "similar")).toBe("apply");
    expect(healed().shapes[OTHER_KEY].lastFailure).toBeUndefined();
  });

  it("takes the view down when an element changed after the early look applied it", async () => {
    const layout = viewOf("feed");
    expect(runtime.beforeApply(KEY, layout, "page").apply).toBe(true);
    byId("feed").remove();
    expect(await idle(KEY, layout, "page")).toBe("skip");
  });

  it("re-reads stored state before writing, so two tabs keep each other's shapes", async () => {
    const layout = viewOf("feed");
    // Another tab wrote a different shape after this tab loaded.
    seed({ [OTHER_KEY]: { ...emptyShape(), attempts: 2, lastAttempt: clock - 5 } });
    byId("feed").remove();
    await idle(KEY, layout, "page");
    const state = healed();
    expect(state.shapes[OTHER_KEY].attempts).toBe(2);
    expect(state.shapes[KEY].lastFailure?.kind).toBe("missing");
  });

  it("writes nothing and reports aborted after abort", async () => {
    const layout = viewOf("feed");
    byId("feed").remove();
    const pending = idle(KEY, layout, "page");
    runtime.abort();
    expect(await pending).toBe("aborted");
    expect(store[healKey(DOMAIN)]).toBeUndefined();
  });
});

describe("afterApply", () => {
  function softLayout(): SavedLayout {
    const layout = viewOf("feed");
    const id = layout.edits[0].kind === "hide" ? layout.edits[0].target.signature : "";
    layout.fingerprints![id] = { ...layout.fingerprints![id], stableId: "other", label: "Something else" };
    return layout;
  }

  it("stores a soft-drift fingerprint as an override for that shape only", async () => {
    const layout = softLayout();
    const id = Object.keys(layout.fingerprints!)[0];
    expect(await idle(KEY, layout, "page")).toBe("apply");
    await runtime.afterApply(KEY, new Set([id]));
    expect(healed().shapes[KEY].overrides[id]).toMatchObject({ tag: "section", stableId: "feed" });
    // Another shape of the same view still compares against the as-saved fingerprint.
    expect(runtime.shape(OTHER_KEY).overrides).toEqual({});
    expect(runtime.beforeApply(OTHER_KEY, layout, "page").apply).toBe(true);
    await idle(OTHER_KEY, layout, "page");
    expect(healed().shapes[OTHER_KEY]?.overrides ?? {}).toEqual({});
  });

  it("stores no override when the soft-drifted element's edit did not apply", async () => {
    const layout = softLayout();
    await idle(KEY, layout, "page");
    await runtime.afterApply(KEY, new Set());
    expect(healed().shapes[KEY]?.overrides ?? {}).toEqual({});
  });

  function pendingShape(): { layout: SavedLayout; id: string } {
    const layout = viewOf("feed");
    const id = Object.keys(layout.fingerprints!)[0];
    byId("feed").id = "gone";
    document.querySelector("main")!.insertAdjacentHTML("beforeend", '<section id="moved"><h2>Feed</h2></section>');
    seed({
      [KEY]: {
        ...emptyShape(), attempts: 1, open: true, lastAttempt: clock - 1000,
        rebinds: { [id]: { target: anchor("moved"), fingerprint: layout.fingerprints![id], state: "pending" } },
      },
    });
    return { layout, id };
  }

  it("passes a pending rebind's anchor to the edits and confirms it when its edits applied", async () => {
    const { layout, id } = pendingShape();
    await runtime.load(DOMAIN);
    const { apply, anchors } = runtime.beforeApply(KEY, layout, "page");
    expect(apply).toBe(true);
    expect(anchors.get(id)).toEqual(anchor("moved"));
    expect(await idle(KEY, layout, "page")).toBe("apply");
    await runtime.afterApply(KEY, new Set([id]));
    const shape = healed().shapes[KEY];
    expect(shape.rebinds[id].state).toBe("confirmed");
    expect(shape).toMatchObject({ attempts: 0, failedAttempts: 0, open: false });
  });

  it("drops a pending rebind whose edit failed and counts one failed attempt", async () => {
    const { layout, id } = pendingShape();
    await runtime.load(DOMAIN);
    runtime.beforeApply(KEY, layout, "page");
    await idle(KEY, layout, "page");
    await runtime.afterApply(KEY, new Set());
    const shape = healed().shapes[KEY];
    expect(shape.rebinds).toEqual({});
    expect(shape).toMatchObject({ failedAttempts: 1, open: false });
    expect(id).toBeTruthy();
  });
});

describe("backfill", () => {
  const ID = "altview_layout:11111111-1111-4111-8111-111111111111";

  function oldEntry(): LayoutEntry {
    const edits: LayoutEdit[] = [{ kind: "hide", target: anchor("feed") }];
    const record = {
      layout: { version: 1, name: "Old", edits }, url: "https://example.com/", domain: DOMAIN, appliesTo: "page",
      enabled: true, savedAt: 1,
    };
    return { id: ID, ...readLayoutRecord(record)! };
  }

  it("asks the background to add fingerprints and a baseline, and writes nothing itself", async () => {
    const entry = oldEntry();
    await runtime.backfill(entry);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      type: "ALTVIEW_AUTHORING_BACKFILL", id: ID, edits: entry.layout.edits,
      fingerprints: { [anchor("feed").signature]: expect.objectContaining({ tag: "section" }) },
      baseline: expect.objectContaining({ kind: expect.any(String) }),
    });
    expect(store[ID]).toBeUndefined();
  });

  it("captures before the caller's edits are applied, even though the send is asynchronous", async () => {
    const entry = oldEntry();
    const pending = runtime.backfill(entry);
    byId("feed").remove();
    await pending;
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("tries each view once per page load, whatever the outcome", async () => {
    const entry = oldEntry();
    const feed = byId("feed");
    feed.remove();
    await runtime.backfill(entry);
    document.querySelector("main")!.append(feed);
    await runtime.backfill(entry);
    expect(send).not.toHaveBeenCalled();
    runtime.newPage();
    await runtime.backfill(entry);
    expect(send).toHaveBeenCalledTimes(1);
    await runtime.backfill(entry);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not retry after a failed send until the next page", async () => {
    send.mockRejectedValueOnce(new Error("worker gone"));
    const entry = oldEntry();
    await runtime.backfill(entry);
    await runtime.backfill(entry);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("leaves a view without anchors alone, and one that already has fingerprints", async () => {
    const entry = oldEntry();
    await runtime.backfill({ ...entry, layout: { ...entry.layout, edits: [{ kind: "page", theme: "dark" } as LayoutEdit] } });
    const layout = viewOf("feed");
    await runtime.backfill({ ...entry, id: "altview_layout:other", layout });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("clearView", () => {
  it("drops every shape of the view and keeps the others", async () => {
    const other = shapeKey(DOMAIN, "other", "/", "altview_layout:view-2");
    seed({ [KEY]: { ...emptyShape(), attempts: 1 }, [OTHER_KEY]: { ...emptyShape(), attempts: 1 }, [other]: { ...emptyShape(), attempts: 1 } });
    await runtime.load(DOMAIN);
    await runtime.clearView("altview_layout:view-1");
    expect(Object.keys(healed().shapes)).toEqual([other]);
    expect(Object.keys(runtime.shape(KEY).rebinds)).toEqual([]);
    expect(runtime.shape(KEY).attempts).toBe(0);
  });
});

describe("scheduleIdle", () => {
  it("runs no sooner than two seconds after load, through requestIdleCallback with a 5 s timeout", async () => {
    vi.useFakeTimers();
    const idle = vi.fn((callback: () => void) => { callback(); return 1; });
    vi.stubGlobal("requestIdleCallback", idle);
    vi.stubGlobal("cancelIdleCallback", vi.fn());
    clock = Date.now();
    runtime = new HealRuntime(fakeStorage(), () => Date.now(), VERSION, send);
    const task = vi.fn();
    runtime.scheduleIdle(task);
    runtime.scheduleIdle(task);
    await vi.advanceTimersByTimeAsync(IDLE_MIN_DELAY_MS - 1);
    expect(task).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledTimes(1);
    expect(idle).toHaveBeenCalledWith(expect.any(Function), { timeout: IDLE_TIMEOUT_MS });
    vi.unstubAllGlobals();
  });

  it("falls back to a timer where requestIdleCallback is missing", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
    runtime = new HealRuntime(fakeStorage(), () => Date.now(), VERSION, send);
    const task = vi.fn();
    runtime.scheduleIdle(task);
    await vi.advanceTimersByTimeAsync(IDLE_MIN_DELAY_MS);
    expect(task).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("is cancelled by abort and can be scheduled again afterwards", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
    runtime = new HealRuntime(fakeStorage(), () => Date.now(), VERSION, send);
    const task = vi.fn();
    runtime.scheduleIdle(task);
    runtime.abort();
    await vi.advanceTimersByTimeAsync(IDLE_MIN_DELAY_MS * 2);
    expect(task).not.toHaveBeenCalled();
    runtime.scheduleIdle(task);
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe("once per page load", () => {
  it("is not reset by abort, only by a new page", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
    runtime = new HealRuntime(fakeStorage(), () => Date.now(), VERSION, send);
    const task = vi.fn();
    runtime.scheduleIdle(task);
    await vi.advanceTimersByTimeAsync(IDLE_MIN_DELAY_MS);
    expect(task).toHaveBeenCalledTimes(1);
    runtime.abort();
    runtime.scheduleIdle(task);
    await vi.advanceTimersByTimeAsync(IDLE_MIN_DELAY_MS);
    expect(task).toHaveBeenCalledTimes(1);
    runtime.newPage();
    runtime.scheduleIdle(task);
    await vi.advanceTimersByTimeAsync(IDLE_MIN_DELAY_MS);
    expect(task).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});

describe("helpers", () => {
  const a: LayoutAnchor = { tag: "div", signature: "aaaaaaaa.bbbbbbbb" };
  const b: LayoutAnchor = { tag: "div", signature: "cccccccc.dddddddd" };
  const replacement: LayoutAnchor = { tag: "section", signature: "eeeeeeee.ffffffff" };

  it("swaps rebound anchors into a copy of the edit", () => {
    const edit: LayoutEdit = { kind: "move", source: a, peer: b, side: "before" };
    const swapped = substituteAnchors(edit, new Map([[a.signature, replacement]]));
    expect(swapped).toEqual({ kind: "move", source: replacement, peer: b, side: "before" });
    expect(edit).toEqual({ kind: "move", source: a, peer: b, side: "before" });
    expect(substituteAnchors(edit, new Map())).toBe(edit);
  });

  it("counts an anchor as applied only when every edit using it applied", () => {
    const edits: LayoutEdit[] = [{ kind: "hide", target: a }, { kind: "collapse", target: a }, { kind: "hide", target: b }];
    const layout: SavedLayout = { version: 1, name: "x", edits };
    expect([...appliedAnchorIds(layout, new Set([edits[0], edits[2]]))]).toEqual([b.signature]);
    expect([...appliedAnchorIds(layout, new Set(edits))].sort()).toEqual([a.signature, b.signature]);
  });
});
