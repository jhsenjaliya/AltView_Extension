import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureLayoutFingerprints } from "../../src/content/fingerprint-capture";
import { captureFingerprint } from "../../src/content/fingerprint-capture";
import { HealRuntime, type BrokenElement } from "../../src/content/heal-runtime";
import { anchorFor } from "../../src/content/layout-dom";
import { candidatesFor, ruleChoice, runRepairAttempt, type Chooser } from "../../src/content/repair";
import { REPAIR_CLEAR, REPAIR_CLEAR_CLASSES, similarity, type ElementFingerprint } from "../../src/shared/fingerprint";
import {
  emptyShape, HEAL_DAILY_KEY, healKey, readHealState, shapeKey, type ShapeState,
} from "../../src/shared/heal-store";
import type { LayoutAnchor, SavedLayout } from "../../src/shared/layout-authoring";
import { mockLayoutRects } from "./helpers/layout-rects";

const DOMAIN = "example.com";
const VERSION = "1.2.3";
const KEY = shapeKey(DOMAIN, "other", "/", "altview_layout:view-1");
const RESULTS = '<h2>Results</h2><a href="/1">One</a><a href="/2">Two</a><a href="/3">Three</a><img src="a.png">';

const SAVED_PAGE = `<main><div id="rso" role="feed" class="g-res">${RESULTS}</div><aside id="side"><h2>Related</h2><a href="/r">Related</a></aside></main>`;
// #rso lost its id and gained a wrapper that also holds a toolbar.
const DRIFTED_PAGE = `<main><div class="shell"><header><h2>Tools</h2></header><div role="feed" class="g-res">${RESULTS}</div></div>` +
  '<aside id="side"><h2>Related</h2><a href="/r">Related</a></aside></main>';

let store: Record<string, unknown>;
let clock: number;
let storage: chrome.storage.LocalStorageArea;
let runtime: HealRuntime;

function fakeStorage() {
  return {
    get: vi.fn(async (keys: string | string[]) =>
      Object.fromEntries([keys].flat().filter((key) => key in store).map((key) => [key, structuredClone(store[key])]))),
    set: vi.fn(async (values: Record<string, unknown>) => { Object.assign(store, structuredClone(values)); }),
  } as unknown as chrome.storage.LocalStorageArea;
}

function savedFingerprint(html = SAVED_PAGE, id = "rso"): ElementFingerprint {
  document.body.innerHTML = html;
  return captureFingerprint(document.getElementById(id)!, true);
}

const unavailable: Chooser = async () => "unavailable";
const locate = (element: HTMLElement): LayoutAnchor | null => anchorFor(element);
const signal = () => new AbortController().signal;

function healed(): ShapeState {
  return readHealState(store[healKey(DOMAIN)]).shapes[KEY] ?? emptyShape();
}

function seed(shape: ShapeState): void {
  store[healKey(DOMAIN)] = { version: 1, shapes: { [KEY]: shape } };
}

beforeEach(async () => {
  mockLayoutRects();
  store = {};
  clock = 1_000_000;
  storage = fakeStorage();
  runtime = new HealRuntime(storage, () => clock, VERSION, vi.fn(async () => undefined));
  await runtime.load(DOMAIN);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("candidates and rule choice", () => {
  it("finds an element that lost its id and gained a wrapper, without the model", () => {
    const saved = savedFingerprint();
    document.body.innerHTML = DRIFTED_PAGE;
    const choice = ruleChoice(saved, candidatesFor(saved, document));
    expect(choice).toEqual({ element: document.querySelector("[role=feed]") });
  });

  it("stays inside the saved landmark and in the same tag family", () => {
    const saved = savedFingerprint('<main><section id="a"><h2>A</h2></section></main><footer><div id="x"><h2>A</h2></div></footer>', "a");
    document.body.innerHTML = '<main><section id="a2"><h2>A</h2></section><ul><li>x</li></ul><span>s</span></main>' +
      '<footer><div id="x"><h2>A</h2></div></footer>';
    expect(candidatesFor(saved, document).map((node) => node.id)).toEqual(["a2"]);
  });

  it("uses the whole document when the landmark is gone, and never returns hidden or owned elements", () => {
    const saved = savedFingerprint('<aside id="rail"><div id="w"><h2>W</h2></div></aside>', "w");
    document.body.innerHTML = '<div id="w2"><h2>W</h2></div><div id="gone" style="display:none"><h2>W</h2></div>' +
      '<div data-altview-created="1"><h2>W</h2></div><form><div id="inForm"></div></form>';
    expect(candidatesFor(saved, document).map((node) => node.id)).toEqual(["w2"]);
  });

  it("returns at most 50 candidates and keeps the closest one on a big page", () => {
    const saved = savedFingerprint('<main><div id="target"><h2>Results</h2></div></main>', "target");
    const filler = Array.from({ length: 120 }, (_, i) => `<div class="f${i}"><h2>Filler ${i}</h2></div>`).join("");
    document.body.innerHTML = `<main>${filler}<div class="found"><h2>Results</h2></div></main>`;
    const found = candidatesFor(saved, document);
    expect(found.length).toBe(50);
    expect(found).toContain(document.querySelector(".found"));
  });

  it("returns a tie of at most 5 when candidates are near-identical", () => {
    document.body.innerHTML = '<main><section><h2>Results</h2><a href="/1">x</a></section></main>';
    const fingerprint = captureFingerprint(document.querySelector("section")!, true);
    document.body.innerHTML = "<main>" + '<section><h2>Results</h2><a href="/1">x</a></section>'.repeat(7) + "</main>";
    const choice = ruleChoice(fingerprint, candidatesFor(fingerprint, document));
    expect(choice && "tie" in choice ? choice.tie.length : -1).toBe(5);
  });

  it("returns null with nothing to choose from", () => {
    const saved = savedFingerprint();
    document.body.innerHTML = "<main><p>nothing</p></main>";
    expect(ruleChoice(saved, candidatesFor(saved, document))).toBeNull();
  });
});

describe("runRepairAttempt", () => {
  function twinPage(): ElementFingerprint {
    const saved = savedFingerprint('<main><section id="s"><h2>Results</h2><a href="/1">x</a></section></main>', "s");
    document.body.innerHTML = "<main>" + '<section><h2>Results</h2><a href="/1">x</a></section>'.repeat(3) + "</main>";
    return saved;
  }

  it("rebinds a clear winner with zero model calls", async () => {
    const saved = savedFingerprint();
    document.body.innerHTML = DRIFTED_PAGE;
    const choose = vi.fn(unavailable);
    const result = await runRepairAttempt([{ id: "a.b", saved }], choose, locate, signal());
    expect(choose).not.toHaveBeenCalled();
    expect(result?.modelCalls).toBe(0);
    expect(result?.rebinds["a.b"].target).toEqual(anchorFor(document.querySelector("[role=feed]") as HTMLElement));
    expect(result?.rebinds["a.b"].fingerprint.label).toBe("Results");
  });

  it("asks the chooser once for a tie and follows its 1-based answer", async () => {
    const saved = twinPage();
    const sections = Array.from(document.querySelectorAll("section"));
    const choose = vi.fn<Chooser>(async () => 2);
    // Locators are only unique when the element differs; give them distinct ids after the tie is formed.
    const result = await runRepairAttempt([{ id: "a", saved }], choose, (el) => el as HTMLElement, signal());
    expect(choose).toHaveBeenCalledTimes(1);
    expect(choose.mock.calls[0][1].length).toBe(3);
    expect(result?.modelCalls).toBe(1);
    expect(sections).toContain(result!.rebinds.a.target);
  });

  it.each([
    ["none", async () => "none" as const],
    ["unavailable", unavailable],
    ["out of range high", async () => 4],
    ["out of range low", async () => 0],
    ["not an integer", async () => 1.5],
    ["a throw", async (): Promise<number> => { throw new Error("model gone"); }],
  ])("fails the element when the chooser answers %s", async (_name, answer) => {
    const saved = twinPage();
    expect(await runRepairAttempt([{ id: "a", saved }], answer as Chooser, (el) => el, signal())).toBeNull();
  });

  it("fails the whole attempt when any element fails, and does not ask for later ones", async () => {
    const good = savedFingerprint(SAVED_PAGE);
    const lost = captureFingerprint(document.getElementById("side")!, true);
    document.body.innerHTML = '<main><div role="feed" class="g-res">' + RESULTS + "</div></main>";
    const result = await runRepairAttempt([{ id: "x", saved: lost }, { id: "y", saved: good }], unavailable, locate, signal());
    expect(result).toBeNull();
  });

  it("fails when locate cannot point at the element uniquely", async () => {
    const saved = savedFingerprint();
    document.body.innerHTML = DRIFTED_PAGE;
    expect(await runRepairAttempt([{ id: "a", saved }], unavailable, () => null, signal())).toBeNull();
  });

  it("fails when two broken elements would take the same element", async () => {
    const saved = savedFingerprint();
    document.body.innerHTML = DRIFTED_PAGE;
    const result = await runRepairAttempt([{ id: "a", saved }, { id: "b", saved }], unavailable, locate, signal());
    expect(result).toBeNull();
  });

  it("makes no model call once the budget for the attempt is spent", async () => {
    const saved = twinPage();
    const choose = vi.fn<Chooser>(async () => 1);
    const result = await runRepairAttempt([{ id: "a", saved }], choose, (el) => el, signal(), { remaining: () => 0 });
    expect(result).toBeNull();
    expect(choose).not.toHaveBeenCalled();
  });

  it("resolves to null when aborted while the chooser is still thinking", async () => {
    const saved = twinPage();
    const controller = new AbortController();
    const calls: string[] = [];
    const choose: Chooser = () => new Promise(() => calls.push("hang"));
    const pending = runRepairAttempt([{ id: "a", saved }], choose, (el) => el, controller.signal, { onModelCall: () => calls.push("spent") });
    await Promise.resolve();
    controller.abort();
    expect(await pending).toBeNull();
    expect(calls).toEqual(["hang", "spent"]);
  });

  it("is aborted by a time limit", async () => {
    const saved = twinPage();
    const choose: Chooser = () => new Promise(() => undefined);
    expect(await runRepairAttempt([{ id: "a", saved }], choose, (el) => el, AbortSignal.timeout(20))).toBeNull();
  });

  it("does not change the page", async () => {
    const saved = savedFingerprint();
    document.body.innerHTML = DRIFTED_PAGE;
    const before = document.body.innerHTML;
    await runRepairAttempt([{ id: "a", saved }], unavailable, locate, signal());
    expect(document.body.innerHTML).toBe(before);
  });
});

describe("HealRuntime.repair", () => {
  const clean = () => true;
  let saved: ElementFingerprint;
  let broken: BrokenElement[];

  beforeEach(() => {
    saved = savedFingerprint();
    document.body.innerHTML = DRIFTED_PAGE;
    broken = [{ id: "old.sig", saved }];
  });

  it("stores a successful rebind as pending and leaves the attempt open for next-load verification", async () => {
    const before = document.body.innerHTML;
    const outcome = await runtime.repair(KEY, broken, { choose: unavailable, locate, isClean: clean });
    expect(outcome).toBe("repaired");
    const shape = healed();
    expect(shape.attempts).toBe(1);
    expect(shape.open).toBe(true);
    expect(shape.lastAttempt).toBe(clock);
    expect(shape.rebinds["old.sig"].state).toBe("pending");
    expect(shape.rebinds["old.sig"].target).toEqual(anchorFor(document.querySelector("[role=feed]") as HTMLElement));
    expect(document.body.innerHTML).toBe(before);
  });

  it("leaves this page load unchanged, and applies the pending rebind on the next load", async () => {
    document.body.innerHTML = SAVED_PAGE;
    const edits = [{ kind: "hide" as const, target: anchorFor(document.getElementById("rso")!)! }];
    const captured = captureLayoutFingerprints(edits)!;
    const layout: SavedLayout = { version: 1, name: "View", edits, fingerprints: captured.fingerprints, baseline: captured.baseline };
    document.body.innerHTML = DRIFTED_PAGE;
    const id = edits[0].target.signature;
    expect(runtime.beforeApply(KEY, layout, "page", true).apply).toBe(false);
    expect(await runtime.repair(KEY, [{ id, saved: captured.fingerprints[id] }], { choose: unavailable, locate, isClean: clean })).toBe("repaired");
    // A later replay on this same load still sees the drift.
    const here = runtime.beforeApply(KEY, layout, "page");
    expect(here.apply).toBe(false);
    expect(here.anchors.size).toBe(0);
    // The next load reads the pending rebind from storage and applies it.
    const next = new HealRuntime(fakeStorage(), () => clock, VERSION, vi.fn(async () => undefined));
    await next.load(DOMAIN);
    const there = next.beforeApply(KEY, layout, "page");
    expect(there.apply).toBe(true);
    expect(there.anchors.get(id)).toEqual(anchorFor(document.querySelector("[role=feed]") as HTMLElement));
  });

  it("records the attempt before doing any work", async () => {
    const seen: ShapeState[] = [];
    const choose: Chooser = async () => { seen.push(healed()); return "unavailable"; };
    const twin = savedFingerprint('<main><section id="s"><h2>Results</h2></section></main>', "s");
    document.body.innerHTML = "<main>" + '<section><h2>Results</h2></section>'.repeat(2) + "</main>";
    await runtime.repair(KEY, [{ id: "s", saved: twin }], { choose, locate, isClean: clean });
    expect(seen[0].open).toBe(true);
    expect(seen[0].attempts).toBe(1);
  });

  it("fails the attempt and counts the model calls it made", async () => {
    const twin = savedFingerprint('<main><section id="s"><h2>Results</h2></section></main>', "s");
    document.body.innerHTML = "<main>" + '<section><h2>Results</h2></section>'.repeat(2) + "</main>";
    const outcome = await runtime.repair(KEY, [{ id: "s", saved: twin }], { choose: async () => "none", locate, isClean: clean });
    expect(outcome).toBe("failed");
    const shape = healed();
    expect(shape.failedAttempts).toBe(1);
    expect(shape.open).toBe(false);
    expect(shape.modelCalls).toBe(1);
    expect(store[HEAL_DAILY_KEY]).toEqual({ day: "1970-01-01", modelCalls: 1 });
  });

  it("a tie with no model available fails the element and spends nothing", async () => {
    const twin = savedFingerprint('<main><section id="s"><h2>Results</h2></section></main>', "s");
    document.body.innerHTML = "<main>" + '<section><h2>Results</h2></section>'.repeat(2) + "</main>";
    expect(await runtime.repair(KEY, [{ id: "s", saved: twin }], { choose: unavailable, locate, isClean: clean })).toBe("failed");
    expect(healed().modelCalls).toBe(0);
    expect(HEAL_DAILY_KEY in store).toBe(false);
  });

  it("gives up without an attempt when more than 5 elements are broken", async () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ id: `e${i}`, saved }));
    const outcome = await runtime.repair(KEY, many, { choose: unavailable, locate, isClean: clean });
    expect(outcome).toBe("too-many");
    const shape = healed();
    expect(shape.givenUpAt).toBeDefined();
    expect(shape.givenUpVersion).toBe(VERSION);
    expect(shape.attempts).toBe(0);
  });

  it("does nothing while the page is not showing the site's own layout", async () => {
    expect(await runtime.repair(KEY, broken, { choose: unavailable, locate, isClean: () => false })).toBe("not-clean");
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("does nothing when there is nothing to repair", async () => {
    expect(await runtime.repair(KEY, [], { choose: unavailable, locate, isClean: clean })).toBe("nothing");
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("holds off a second tab: an attempt less than a minute old, or still open, blocks a new one", async () => {
    seed({ ...emptyShape(), attempts: 1, lastAttempt: clock - 5_000 });
    expect(await runtime.repair(KEY, broken, { choose: unavailable, locate, isClean: clean })).toBe("blocked");
    expect(healed().attempts).toBe(1);
    // Stale in-memory state does not matter: the shape is read again from storage.
    await runtime.load(DOMAIN);
    clock += 10_000;
    seed({ ...emptyShape(), attempts: 1, lastAttempt: clock - 1, open: true });
    expect(await runtime.repair(KEY, broken, { choose: unavailable, locate, isClean: clean })).toBe("blocked");
  });

  it("a second tab that read the shape before the first started is held off by the freshly read attempt", async () => {
    const other = new HealRuntime(fakeStorage(), () => clock, VERSION, vi.fn(async () => undefined));
    await other.load(DOMAIN);
    expect(await runtime.repair(KEY, broken, { choose: unavailable, locate, isClean: clean })).toBe("repaired");
    expect(await other.repair(KEY, broken, { choose: unavailable, locate, isClean: clean })).toBe("blocked");
    expect(healed().attempts).toBe(1);
  });

  it("does not start when the daily model budget is spent", async () => {
    store[HEAL_DAILY_KEY] = { day: "1970-01-01", modelCalls: 30 };
    expect(await runtime.repair(KEY, broken, { choose: unavailable, locate, isClean: clean })).toBe("blocked");
  });

  it("cannot call the model once the day's budget is used up mid-episode", async () => {
    const twin = savedFingerprint('<main><section id="s"><h2>Results</h2></section></main>', "s");
    document.body.innerHTML = "<main>" + '<section><h2>Results</h2></section>'.repeat(3) + "</main>";
    store[HEAL_DAILY_KEY] = { day: "1970-01-01", modelCalls: 29 };
    const choose = vi.fn<Chooser>(async () => 1);
    // One call is left today; the first element uses it, the second element must fail without calling.
    const outcome = await runtime.repair(KEY, [{ id: "s", saved: twin }, { id: "t", saved: twin }],
      { choose, locate: (el) => ({ tag: "section", signature: String(Array.from(document.querySelectorAll("section")).indexOf(el as HTMLElement)) + ".x" }), isClean: clean });
    expect(choose).toHaveBeenCalledTimes(1);
    expect(outcome).toBe("failed");
    expect(store[HEAL_DAILY_KEY]).toEqual({ day: "1970-01-01", modelCalls: 30 });
  });

  it("aborted mid-attempt, it charges only the day's model calls and leaves the shape alone", async () => {
    const twin = savedFingerprint('<main><section id="s"><h2>Results</h2></section></main>', "s");
    document.body.innerHTML = "<main>" + '<section><h2>Results</h2></section>'.repeat(2) + "</main>";
    const choose: Chooser = () => new Promise(() => undefined);
    const pending = runtime.repair(KEY, [{ id: "s", saved: twin }], { choose, locate, isClean: clean });
    await vi.waitFor(() => expect(healed().open).toBe(true));
    const shapeBefore = JSON.stringify(store[healKey(DOMAIN)]);
    runtime.abort();
    expect(await pending).toBe("aborted");
    expect(JSON.stringify(store[healKey(DOMAIN)])).toBe(shapeBefore);
    expect(store[HEAL_DAILY_KEY]).toEqual({ day: "1970-01-01", modelCalls: 1 });
    expect(healed().modelCalls).toBe(0);
    expect(healed().rebinds).toEqual({});
    clock += 11_000;
    expect(runtime.shape(KEY).failedAttempts).toBe(1);
  });

  it("aborted before any model call, it writes nothing at all", async () => {
    const first = savedFingerprint();
    const second = captureFingerprint(document.getElementById("side")!, true);
    document.body.innerHTML = DRIFTED_PAGE;
    let resume!: () => void;
    // The attempt waits between its two elements; no model has been called yet.
    vi.stubGlobal("scheduler", { yield: () => new Promise<void>((resolve) => { resume = resolve; }) });
    try {
      const pending = runtime.repair(KEY, [{ id: "s", saved: first }, { id: "t", saved: second }], { choose: unavailable, locate, isClean: clean });
      await vi.waitFor(() => expect(resume).toBeDefined());
      const writes = vi.mocked(storage.set).mock.calls.length;
      runtime.abortRepair();
      resume();
      expect(await pending).toBe("aborted");
      expect(vi.mocked(storage.set).mock.calls.length).toBe(writes);
      expect(HEAL_DAILY_KEY in store).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("an attempt that runs past its time limit fails, once", async () => {
    const twin = savedFingerprint('<main><section id="s"><h2>Results</h2></section></main>', "s");
    document.body.innerHTML = "<main>" + '<section><h2>Results</h2></section>'.repeat(2) + "</main>";
    const choose: Chooser = () => new Promise(() => undefined);
    const outcome = await runtime.repair(KEY, [{ id: "s", saved: twin }], { choose, locate, isClean: clean, timeoutMs: 30 });
    expect(outcome).toBe("failed");
    const shape = healed();
    expect(shape.failedAttempts).toBe(1);
    expect(shape.open).toBe(false);
    expect(shape.modelCalls).toBe(1);
  });

  it("does not count an attempt twice when settle already ended it as timed out", async () => {
    const twin = savedFingerprint('<main><section id="s"><h2>Results</h2></section></main>', "s");
    document.body.innerHTML = "<main>" + '<section><h2>Results</h2></section>'.repeat(2) + "</main>";
    const choose: Chooser = async () => { clock += 11_000; return "none"; };
    expect(await runtime.repair(KEY, [{ id: "s", saved: twin }], { choose, locate, isClean: clean })).toBe("failed");
    expect(healed().failedAttempts).toBe(1);
  });

  it("is not clean after the attempt is recorded: nothing more happens, and the attempt is closed without a failure", async () => {
    const twin = savedFingerprint('<main><section id="s"><h2>Results</h2></section></main>', "s");
    document.body.innerHTML = "<main>" + '<section><h2>Results</h2></section>'.repeat(3) + "</main>";
    let calls = 0;
    const choose = vi.fn<Chooser>(async () => 1);
    const outcome = await runtime.repair(KEY, [{ id: "s", saved: twin }], { choose, locate, isClean: () => ++calls === 1 });
    expect(outcome).toBe("not-clean");
    // No work was done: the chooser was never asked.
    expect(choose).not.toHaveBeenCalled();
    const shape = healed();
    expect(shape).toMatchObject({ attempts: 1, failedAttempts: 0, open: false, rebinds: {}, modelCalls: 0 });
    expect(shape.lastAttempt).toBe(clock);
  });

  it("an abort that lands while the attempt is being recorded starts nothing", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reads = 0;
    const original = vi.mocked(storage.get).getMockImplementation()!;
    vi.mocked(storage.get).mockImplementation(async (keys) => {
      if (++reads === 1) await gate;
      return (original as (keys: unknown) => Promise<Record<string, unknown>>)(keys);
    });
    const pending = runtime.repair(KEY, broken, { choose: unavailable, locate, isClean: clean });
    await vi.waitFor(() => expect(reads).toBe(1));
    runtime.abortRepair();
    release();
    expect(await pending).toBe("aborted");
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("is not clean when the attempt ends: no rebind is stored, the attempt closes, and the calls made are charged", async () => {
    const twin = savedFingerprint('<main><section id="s"><h2>Results</h2></section></main>', "s");
    document.body.innerHTML = "<main>" + '<section><h2>Results</h2></section>'.repeat(2) + "</main>";
    let page = true;
    const choose: Chooser = async () => { page = false; return 1; };
    const outcome = await runtime.repair(KEY, [{ id: "s", saved: twin }],
      { choose, locate: (el) => el as unknown as LayoutAnchor, isClean: () => page });
    expect(outcome).toBe("not-clean");
    expect(healed()).toMatchObject({ attempts: 1, failedAttempts: 0, open: false, rebinds: {}, modelCalls: 1 });
    expect(store[HEAL_DAILY_KEY]).toEqual({ day: "1970-01-01", modelCalls: 1 });
  });

  it("an abort that lands while the final write is being prepared stops it (the commit guard)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reads = 0;
    const original = vi.mocked(storage.get).getMockImplementation()!;
    vi.mocked(storage.get).mockImplementation(async (keys) => {
      // Reads 1-2 belong to the start commit; read 3 is the final commit's shape read.
      if (++reads === 3) await gate;
      return (original as (keys: unknown) => Promise<Record<string, unknown>>)(keys);
    });
    const pending = runtime.repair(KEY, broken, { choose: unavailable, locate, isClean: clean });
    await vi.waitFor(() => expect(reads).toBe(3));
    runtime.abortRepair();
    release();
    expect(await pending).toBe("aborted");
    expect(healed().rebinds).toEqual({});
  });

  it("a fresh repair never reaches the page on this load, even while its final write is still in flight", async () => {
    document.body.innerHTML = SAVED_PAGE;
    const edits = [{ kind: "hide" as const, target: anchorFor(document.getElementById("rso")!)! }];
    const captured = captureLayoutFingerprints(edits)!;
    const layout: SavedLayout = { version: 1, name: "View", edits, fingerprints: captured.fingerprints, baseline: captured.baseline };
    document.body.innerHTML = DRIFTED_PAGE;
    const id = edits[0].target.signature;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let writes = 0;
    let finalWrite = false;
    vi.mocked(storage.set).mockImplementation(async (values) => {
      if (++writes === 2) { finalWrite = true; await gate; }
      Object.assign(store, structuredClone(values));
    });
    const pending = runtime.repair(KEY, [{ id, saved: captured.fingerprints[id] }], { choose: unavailable, locate, isClean: clean });
    await vi.waitFor(() => expect(finalWrite).toBe(true));
    const midWrite = runtime.beforeApply(KEY, layout, "page");
    expect(midWrite.apply).toBe(false);
    expect(midWrite.anchors.size).toBe(0);
    release();
    expect(await pending).toBe("repaired");
  });
});

describe("rule decision", () => {
  const FEED = '<h2>Results</h2><a href="/1">One</a><a href="/2">Two</a><a href="/3">Three</a><img src="a.png">';
  const HITS = FEED.replace("Results", "Hits");
  let saved: ElementFingerprint;

  beforeEach(() => {
    saved = savedFingerprint(`<main><div id="rso" role="feed" class="g-res">${FEED}</div></main>`, "rso");
  });

  /** Scores of the page's candidates (best first), and what ruleChoice makes of them. */
  function judge(html: string) {
    document.body.innerHTML = html;
    const candidates = candidatesFor(saved, document);
    const scores = candidates.map((element) => similarity(saved, captureFingerprint(element, true), "repair")).sort((a, b) => b - a);
    return { scores, choice: ruleChoice(saved, candidates) };
  }

  it("accepts a best of 0.75 that leads by 0.15", () => {
    const { scores, choice } = judge(`<main><div role="feed" class="g-res">${FEED}</div><div role="feed">${HITS}</div></main>`);
    expect(scores[0]).toBeGreaterThanOrEqual(0.75);
    expect(scores[0] - scores[1]).toBeGreaterThanOrEqual(0.15);
    expect(choice).toHaveProperty("element");
  });

  it("does not accept a best of 0.75 that leads by less than 0.15", () => {
    const { scores, choice } = judge(`<main>${`<div role="feed" class="g-res">${FEED}</div>`.repeat(2)}</main>`);
    expect(scores[0]).toBeGreaterThanOrEqual(0.75);
    expect(scores[0] - scores[1]).toBeLessThan(0.15);
    expect(choice).toHaveProperty("tie");
  });

  it("exports the class bar for the clear path", () => expect(REPAIR_CLEAR_CLASSES).toBe(0.5));

  it("without a saved label, accepts a clear candidate whose classes match (Google's roles carry no label)", () => {
    saved = { ...saved, label: "" };
    const { scores, choice } = judge(`<main><div role="feed" class="g-res">${FEED}</div></main>`);
    expect(scores[0]).toBeGreaterThanOrEqual(REPAIR_CLEAR);
    expect(scores[0]).toBeLessThan(0.75);
    expect(choice).toHaveProperty("element");
  });

  it("without a saved label, leaves a clear candidate of other classes to the model", () => {
    saved = { ...saved, label: "" };
    const { scores, choice } = judge(`<main><div role="feed" class="other-list">${FEED}</div></main>`);
    expect(scores[0]).toBeGreaterThanOrEqual(REPAIR_CLEAR);
    expect(scores[0]).toBeLessThan(0.75);
    expect(choice).toHaveProperty("tie");
  });

  it("without a saved label or classes, never takes the clear path", () => {
    saved = { ...saved, label: "", classes: [] };
    const { scores, choice } = judge(`<main><div role="feed">${FEED}</div></main>`);
    expect(scores[0]).toBeGreaterThanOrEqual(REPAIR_CLEAR);
    expect(scores[0]).toBeLessThan(0.75);
    expect(choice).toHaveProperty("tie");
  });

  it("accepts a lone candidate at about 0.65 with no competitor", () => {
    const { scores, choice } = judge(`<main><div>${FEED}</div></main>`);
    expect(scores).toHaveLength(1);
    expect(scores[0]).toBeGreaterThanOrEqual(0.6);
    expect(scores[0]).toBeLessThan(0.75);
    expect(choice).toHaveProperty("element");
  });

  it("does not accept a lone look-alike at about 0.65 whose label differs: the model judges it alone", () => {
    const { scores, choice } = judge(`<main><div role="feed" class="g-res">${HITS}</div></main>`);
    expect(scores).toHaveLength(1);
    expect(scores[0]).toBeGreaterThanOrEqual(0.6);
    expect(scores[0]).toBeLessThan(0.75);
    expect(choice && "tie" in choice ? choice.tie : []).toHaveLength(1);
  });

  it("takes the clear path for an element without a label only when its classes match", () => {
    const BARE = '<a href="/1"><img src="1.png"></a><a href="/2"><img src="2.png"></a><a href="/3"><img src="3.png"></a>';
    saved = savedFingerprint(`<main><div id="rso" role="feed" class="g-res">${BARE}</div></main>`, "rso");
    expect(saved.label).toBe("");
    expect(judge(`<main><div class="g-res">${BARE}</div></main>`).choice).toHaveProperty("element");
    const { scores, choice } = judge(`<main><div class="x-res">${BARE}</div></main>`);
    expect(scores).toHaveLength(1);
    expect(scores[0]).toBeGreaterThanOrEqual(0.6);
    expect(scores[0]).toBeLessThan(0.75);
    expect(choice && "tie" in choice ? choice.tie : []).toHaveLength(1);
  });

  it("accepts a candidate between 0.6 and 0.75 that leads by 0.3", () => {
    const { scores, choice } = judge(`<main><div class="g-res">${FEED}</div><section class="a b"><h2>Zzz</h2></section></main>`);
    expect(scores[0]).toBeGreaterThanOrEqual(0.6);
    expect(scores[0]).toBeLessThan(0.75);
    expect(scores[0] - scores[1]).toBeGreaterThanOrEqual(0.3);
    expect(choice).toHaveProperty("element");
  });

  it("does not auto-accept a candidate between 0.6 and 0.75 without a 0.3 lead: the model judges", () => {
    const { scores, choice } = judge(`<main><div class="g-res">${FEED}</div><div class="g-res">${HITS}</div></main>`);
    expect(scores[0]).toBeGreaterThanOrEqual(0.6);
    expect(scores[0]).toBeLessThan(0.75);
    expect(scores[0] - scores[1]).toBeLessThan(0.3);
    expect(choice).toHaveProperty("tie");
  });

  it("hands two close candidates (about 0.7 and 0.7) to the model", () => {
    const { scores, choice } = judge(`<main>${`<div class="g-res">${FEED}</div>`.repeat(2)}</main>`);
    expect(scores[0]).toBeGreaterThan(0.65);
    expect(scores[0] - scores[1]).toBeLessThan(0.15);
    expect(choice && "tie" in choice ? choice.tie : []).toHaveLength(2);
  });

  it("hands a lone candidate at about 0.52 to the model as a tie of one", () => {
    const { scores, choice } = judge(`<main><div>${HITS}</div></main>`);
    expect(scores).toHaveLength(1);
    expect(scores[0]).toBeGreaterThanOrEqual(0.5);
    expect(scores[0]).toBeLessThan(0.6);
    expect(choice && "tie" in choice ? choice.tie : []).toHaveLength(1);
  });

  it("leaves a candidate below 0.5 out of the tie, and rejects it when it is alone", () => {
    const lone = judge('<main><div class="x"><h2>Hits</h2><a href="/1">One</a></div></main>');
    expect(lone.scores[0]).toBeLessThan(0.5);
    expect(lone.choice).toBeNull();
    // 0.655 and 0.488: only the first reaches the model.
    const pair = judge(`<main><div>${FEED}</div><div>${HITS}</div></main>`);
    expect(pair.scores[1]).toBeLessThan(0.5);
    expect(pair.scores[0]).toBeGreaterThanOrEqual(0.5);
    expect(pair.choice && "tie" in pair.choice ? pair.choice.tie : []).toHaveLength(1);
  });

  it("runRepairAttempt: a lone clear candidate needs no model, a lone doubtful one asks it, a hopeless one fails", async () => {
    const choose = vi.fn<Chooser>(async () => 1);
    document.body.innerHTML = `<main><div>${FEED}</div></main>`;
    expect((await runRepairAttempt([{ id: "a", saved }], choose, (el) => el, signal()))?.modelCalls).toBe(0);
    expect(choose).not.toHaveBeenCalled();
    document.body.innerHTML = `<main><div>${HITS}</div></main>`;
    expect((await runRepairAttempt([{ id: "a", saved }], choose, (el) => el, signal()))?.modelCalls).toBe(1);
    expect(choose).toHaveBeenCalledTimes(1);
    choose.mockClear();
    document.body.innerHTML = '<main><div class="x"><h2>Hits</h2><a href="/1">One</a></div></main>';
    expect(await runRepairAttempt([{ id: "a", saved }], choose, (el) => el, signal())).toBeNull();
    expect(choose).not.toHaveBeenCalled();
  });
});

describe("candidate scan cost", () => {
  it("scores only the 10 closest candidates with geometry, and a tie is still at most 5", () => {
    const saved = savedFingerprint('<main><section id="s"><h2>Results</h2><a href="/1">x</a></section></main>', "s");
    document.body.innerHTML = "<main>" + '<section><h2>Results</h2><a href="/1">x</a></section>'.repeat(40) + "</main>";
    const rect = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    rect.mockClear();
    const choice = ruleChoice(saved, candidatesFor(saved, document));
    expect(rect.mock.calls.length).toBeLessThanOrEqual(10);
    expect(choice && "tie" in choice ? choice.tie.length : -1).toBe(5);
  });

  it("counts shape without materialising every match", () => {
    document.body.innerHTML = "<main><div>" + '<a href="/x">l</a>'.repeat(200) + "</div></main>";
    const all = vi.spyOn(Element.prototype, "querySelectorAll");
    const fingerprint = captureFingerprint(document.querySelector("div")!, true);
    expect(fingerprint.shape?.links).toBe(50);
    expect(all.mock.calls.filter(([selector]) => selector === "a[href]")).toEqual([]);
  });

  it("walks at most 2000 elements and stays fast on a page of 3000 siblings, with few geometry reads", async () => {
    const rows = (id: string) => Array.from({ length: 3000 }, (_, i) => i === 10 ?
      `<div${id}><h2>Target</h2><a href="/t">t</a></div>` : `<div><h2>Item ${i}</h2><a href="/${i}">i</a></div>`);
    const saved = savedFingerprint("<main>" + rows(' id="t"').join("") + "</main>", "t");
    document.body.innerHTML = "<main>" + rows("").join("") + "</main>";
    const rect = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    rect.mockClear();
    const started = performance.now();
    const result = await runRepairAttempt([{ id: "a", saved }], unavailable, (el) => el, signal());
    expect(performance.now() - started).toBeLessThan(5000);
    expect(rect.mock.calls.length).toBeLessThanOrEqual(10);
    expect(result?.rebinds.a.target).toBe(document.querySelectorAll("main > div")[10]);
  });

  it("yields between broken elements and stops when the attempt is aborted while yielding", async () => {
    const saved = savedFingerprint(SAVED_PAGE);
    const other = captureFingerprint(document.getElementById("side")!, true);
    document.body.innerHTML = DRIFTED_PAGE;
    const controller = new AbortController();
    const yielded = vi.fn(async () => { controller.abort(); });
    vi.stubGlobal("scheduler", { yield: yielded });
    try {
      const result = await runRepairAttempt([{ id: "a", saved }, { id: "b", saved: other }], unavailable, locate, controller.signal);
      expect(yielded).toHaveBeenCalledTimes(1);
      expect(result).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("candidates already taken by the view", () => {
  function cards(): { saved: ElementFingerprint; nodes: HTMLElement[] } {
    const html = '<main>' + '<section class="card"><h2>Card</h2><a href="/c">c</a></section>'.repeat(3) + "</main>";
    document.body.innerHTML = html;
    const nodes = Array.from(document.querySelectorAll<HTMLElement>("section"));
    return { saved: captureFingerprint(nodes[0], true), nodes };
  }

  it("leaves elements the view's other anchors still resolve to out of the candidates", () => {
    const { saved, nodes } = cards();
    expect(candidatesFor(saved, document)).toHaveLength(3);
    expect(candidatesFor(saved, document, new Set([nodes[0], nodes[1]]))).toEqual([nodes[2]]);
  });

  it("turns a tie among repeated cards into a clear choice once the taken ones are excluded", async () => {
    const { saved, nodes } = cards();
    const choose = vi.fn(unavailable);
    expect(await runRepairAttempt([{ id: "a", saved }], choose, (el) => el, signal())).toBeNull();
    choose.mockClear();
    const result = await runRepairAttempt([{ id: "a", saved }], choose, (el) => el, signal(), { taken: new Set([nodes[0], nodes[1]]) });
    expect(result?.rebinds.a.target).toBe(nodes[2]);
    expect(choose).not.toHaveBeenCalled();
  });

  it("HealRuntime.repair passes them through", async () => {
    const { saved, nodes } = cards();
    const outcome = await runtime.repair(KEY, [{ id: "a", saved }], {
      choose: unavailable, locate: (el) => ({ tag: "section", signature: "aaaa0000." + nodes.indexOf(el) + "0000000" }), isClean: () => true,
      taken: new Set([nodes[0], nodes[1]]),
    });
    expect(outcome).toBe("repaired");
  });
});
