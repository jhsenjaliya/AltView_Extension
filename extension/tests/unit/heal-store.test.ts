import { describe, expect, it } from "vitest";
import type { ElementFingerprint } from "../../src/shared/fingerprint";
import {
  addModelCalls, ATTEMPT_GAP_MS, ATTEMPT_TIMEOUT_MS, confirmRebinds, DAILY_MODEL_CALLS, emptyShape, failAttempt, giveUp,
  HEAL_DAILY_KEY, healKey, HIT_WINDOW, isExpected, MAX_CALLS_PER_ATTEMPT, MAX_CALLS_PER_EPISODE, mayAttempt, readDailyCalls,
  readHealState, readRoleLocator, recordHit, remainingModelCalls, resetBudget, settle, shapeKey, startAttempt, undoRepair,
  type DailyCalls, type ShapeState,
} from "../../src/shared/heal-store";

const fp: ElementFingerprint = {
  tag: "div", role: null, landmark: null, label: "Results", stableId: "rso", classes: [],
  parent: { tag: "div", id: null }, siblings: { count: 1, index: 0 },
};
const anchor = { tag: "div", signature: "0123abcd.89ef4567" };
const today = "2026-12-15";
const noCalls: DailyCalls = { day: today, modelCalls: 0 };
const NOW = 1_000_000;

describe("keys", () => {
  it("builds the storage keys", () => {
    expect(healKey("example.com")).toBe("altview_heal:example.com");
    expect(HEAL_DAILY_KEY).toBe("altview_heal_daily");
  });

  it("makes a stable shape key with a lowercased domain and no JSON-hostile characters", () => {
    const key = shapeKey("Example.COM", "feed", "/r/*", "google");
    expect(key).toBe(shapeKey("example.com", "feed", "/r/*", "google"));
    expect(key).not.toBe(shapeKey("example.com", "post", "/r/*", "google"));
    const odd = shapeKey("a.com", "feed", '/x"\\\n', 'v"1');
    expect(odd).toMatch(/^[\w.~*\-/:|]+$/);
    expect(JSON.parse(JSON.stringify({ [odd]: 1 }))[odd]).toBe(1);
  });
});

describe("hits and expectation", () => {
  it("keeps the last HIT_WINDOW loads", () => {
    let shape = emptyShape();
    for (let i = 0; i < 8; i++) shape = recordHit(shape, "a", i % 2 === 0);
    expect(shape.hits.a).toHaveLength(HIT_WINDOW);
    expect(shape.hits.a).toEqual([0, 1, 0, 1, 0]);
  });

  it("does not mutate its input", () => {
    const shape = emptyShape();
    recordHit(shape, "a", true);
    expect(shape.hits).toEqual({});
  });

  it("expects an element resolved on at least 3 of the last 5 loads", () => {
    const withHits = (hits: number[]): ShapeState => ({ ...emptyShape(), hits: { a: hits } });
    expect(isExpected(withHits([1, 1, 0, 1, 0]), "a", "similar")).toBe(true);
    expect(isExpected(withHits([1, 0, 0, 1, 0]), "a", "similar")).toBe(false);
    expect(isExpected(withHits([1, 1, 1]), "a", "site")).toBe(true);
    expect(isExpected(emptyShape(), "a", "similar")).toBe(false);
  });

  it("always expects page views and the Google layout", () => {
    expect(isExpected(emptyShape(), "a", "page")).toBe(true);
    expect(isExpected(emptyShape(), "a", "google")).toBe(true);
  });
});

describe("mayAttempt", () => {
  it("is ok for a fresh shape", () => {
    expect(mayAttempt(emptyShape(), NOW, "1.0.0", noCalls, today)).toBe("ok");
  });

  it("waits until the gap has passed", () => {
    const shape = failAttempt(startAttempt(emptyShape(), NOW), NOW, "1.0.0");
    expect(mayAttempt(shape, NOW + ATTEMPT_GAP_MS - 1, "1.0.0", noCalls, today)).toBe("wait");
    expect(mayAttempt(shape, NOW + ATTEMPT_GAP_MS, "1.0.0", noCalls, today)).toBe("ok");
  });

  it("gives up after three failed attempts, until the version changes", () => {
    let shape = emptyShape();
    for (let i = 0; i < 3; i++) shape = failAttempt(startAttempt(shape, NOW + i * 100_000), NOW + i * 100_000, "1.0.0");
    expect(shape.givenUpAt).toBeDefined();
    expect(mayAttempt(shape, NOW + 10_000_000, "1.0.0", noCalls, today)).toBe("given-up");
    expect(mayAttempt(shape, NOW + 10_000_000, "1.1.0", noCalls, today)).toBe("ok");
  });

  it("treats a stale given-up shape's counters as fresh", () => {
    let shape = emptyShape();
    for (let i = 0; i < 3; i++) shape = failAttempt(startAttempt(shape, NOW + i * 100_000), NOW + i * 100_000, "1.0.0");
    shape = addModelCalls(shape, noCalls, today, 15).shape;
    expect(mayAttempt(shape, NOW + 10_000_000, "1.1.0", noCalls, today)).toBe("ok");
    const fresh = startAttempt(shape, NOW + 10_000_000);
    expect(fresh).toMatchObject({ attempts: 1, failedAttempts: 0, modelCalls: 0, lastAttempt: NOW + 10_000_000 });
    expect(fresh.givenUpAt).toBeUndefined();
    expect(fresh.givenUpVersion).toBeUndefined();
  });

  it("stops an episode at 3 attempts or 15 model calls", () => {
    expect(mayAttempt({ ...emptyShape(), attempts: 3 }, NOW, "1", noCalls, today)).toBe("episode-limit");
    expect(mayAttempt({ ...emptyShape(), modelCalls: 15 }, NOW, "1", noCalls, today)).toBe("episode-limit");
    expect(mayAttempt({ ...emptyShape(), attempts: 2, modelCalls: 14 }, NOW, "1", noCalls, today)).toBe("ok");
  });

  it("stops at the daily limit on the same day only", () => {
    const full = { day: today, modelCalls: DAILY_MODEL_CALLS };
    expect(mayAttempt(emptyShape(), NOW, "1", full, today)).toBe("daily-limit");
    expect(mayAttempt(emptyShape(), NOW, "1", full, "2026-12-16")).toBe("ok");
  });

  it("checks given-up before the limits, limits before the daily cap, and the daily cap before the gap", () => {
    const full = { day: today, modelCalls: DAILY_MODEL_CALLS };
    const recent = { ...emptyShape(), lastAttempt: NOW };
    expect(mayAttempt(recent, NOW, "1", full, today)).toBe("daily-limit");
    expect(mayAttempt({ ...recent, attempts: 3 }, NOW, "1", full, today)).toBe("episode-limit");
    expect(mayAttempt(giveUp({ ...recent, attempts: 3 }, NOW, "1"), NOW, "1", full, today)).toBe("given-up");
  });

  it("sees an attempt another tab just wrote when the state is read fresh (two tabs)", () => {
    const stored = JSON.parse(JSON.stringify({
      version: 1, shapes: { k: { ...startAttempt(emptyShape(), NOW - 1000) } },
    }));
    const fresh = readHealState(stored).shapes.k;
    expect(mayAttempt(fresh, NOW, "1", noCalls, today)).toBe("wait");
  });
});

describe("attempt bookkeeping", () => {
  it("startAttempt counts the attempt and stamps the time", () => {
    expect(startAttempt(emptyShape(), NOW)).toMatchObject({ attempts: 1, lastAttempt: NOW, open: true });
  });

  it("addModelCalls adds to the episode and the day, resetting a stale day first", () => {
    const first = addModelCalls(emptyShape(), { day: "2026-12-14", modelCalls: 29 }, today, 3);
    expect(first.shape.modelCalls).toBe(3);
    expect(first.daily).toEqual({ day: today, modelCalls: 3 });
    const second = addModelCalls(first.shape, first.daily, today, 2);
    expect(second.shape.modelCalls).toBe(5);
    expect(second.daily).toEqual({ day: today, modelCalls: 5 });
  });

  it("failAttempt gives up at the third failure and keeps the version", () => {
    let shape = failAttempt(emptyShape(), NOW, "1.0.0");
    shape = failAttempt(shape, NOW, "1.0.0");
    expect(shape.failedAttempts).toBe(2);
    expect(shape.givenUpAt).toBeUndefined();
    shape = failAttempt(shape, NOW, "1.0.0");
    expect(shape).toMatchObject({ failedAttempts: 3, givenUpAt: NOW, givenUpVersion: "1.0.0" });
  });

  it("confirmRebinds promotes pending rebinds and ends the episode", () => {
    const shape: ShapeState = {
      ...emptyShape(), attempts: 2, failedAttempts: 1, modelCalls: 7, lastAttempt: NOW,
      lastFailure: { kind: "missing", at: NOW },
      rebinds: { a: { target: anchor, fingerprint: fp, state: "pending" } },
    };
    const done = confirmRebinds(shape);
    expect(done.rebinds.a.state).toBe("confirmed");
    expect(done).toMatchObject({ attempts: 0, failedAttempts: 0, modelCalls: 0, open: false });
    expect(done.lastFailure).toBeUndefined();
    expect(shape.rebinds.a.state).toBe("pending");
  });

  it("undoRepair drops rebinds and overrides only", () => {
    const shape: ShapeState = {
      ...emptyShape(), hits: { a: [1] }, overrides: { a: fp },
      rebinds: { a: { target: anchor, fingerprint: fp, state: "confirmed" } },
    };
    expect(undoRepair(shape)).toMatchObject({ rebinds: {}, overrides: {}, hits: { a: [1] } });
  });

  it("resetBudget clears counters and the give-up, keeping rebinds", () => {
    let shape: ShapeState = { ...emptyShape(), rebinds: { a: { target: anchor, fingerprint: fp, state: "confirmed" } } };
    for (let i = 0; i < 3; i++) shape = failAttempt(startAttempt(shape, NOW), NOW, "1.0.0");
    shape = { ...shape, lastFailure: { kind: "changed", at: NOW } };
    const reset = resetBudget(shape);
    expect(reset).toMatchObject({ attempts: 0, failedAttempts: 0, modelCalls: 0, open: false });
    expect(reset.givenUpAt).toBeUndefined();
    expect(reset.givenUpVersion).toBeUndefined();
    expect(reset.lastFailure).toBeUndefined();
    expect(Object.keys(reset.rebinds)).toEqual(["a"]);
    expect(mayAttempt(reset, NOW + ATTEMPT_GAP_MS, "1.0.0", noCalls, today)).toBe("ok");
  });
});

describe("readHealState", () => {
  it("reads nothing as an empty state without throwing", () => {
    for (const value of [undefined, null, "x", 3, [], { version: 2 }, { version: 1 }, { version: 1, shapes: [] }]) {
      expect(readHealState(value)).toEqual({ version: 1, shapes: {} });
    }
  });

  it("round-trips a valid state", () => {
    const shape: ShapeState = {
      rebinds: {
        a: { target: anchor, fingerprint: fp, state: "pending" },
        b: { target: { kind: "id", id: "rso" }, fingerprint: fp, state: "confirmed" },
      },
      attempts: 1, failedAttempts: 1, modelCalls: 2, lastAttempt: 5, open: true,
      givenUpAt: 9, givenUpVersion: "1.0.0", lastFailure: { kind: "ambiguous", at: 4 },
      overrides: { a: fp }, hits: { a: [1, 0, 1] },
    };
    const state = { version: 1 as const, shapes: { [shapeKey("a.com", "feed", "/", "google")]: shape } };
    expect(readHealState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });

  it("drops bad fields and keeps good ones", () => {
    const key = shapeKey("a.com", "feed", "/", "google");
    const state = readHealState({
      version: 1,
      shapes: {
        [key]: {
          attempts: "many", failedAttempts: 2, modelCalls: -4, lastAttempt: NaN,
          hits: { a: "x", b: [1, 0, 2, "z", 1, 1, 0, 1], c: [1, 1, 1] },
          overrides: { a: { tag: 3 }, b: fp },
          rebinds: {
            a: { target: { tag: "div", signature: "nope" }, fingerprint: fp, state: "pending" },
            b: { target: anchor, fingerprint: { tag: 3 }, state: "pending" },
            c: { target: anchor, fingerprint: fp, state: "done" },
            d: { target: { kind: "id", id: "a b" }, fingerprint: fp, state: "pending" },
            e: { target: anchor, fingerprint: fp, state: "pending" },
          },
          lastFailure: { kind: "boom", at: 1 },
          givenUpAt: 5,
        },
        "bad key \"": { attempts: 1 },
        other: "x",
      },
    });
    expect(Object.keys(state.shapes)).toEqual([key]);
    const shape = state.shapes[key];
    expect(shape).toMatchObject({ attempts: 0, failedAttempts: 2, modelCalls: 0, lastAttempt: 0, open: false });
    expect(shape.hits.a).toBeUndefined();
    expect(shape.hits.b).toBeUndefined();
    expect(shape.hits.c).toEqual([1, 1, 1]);
    expect(Object.keys(shape.overrides)).toEqual(["b"]);
    expect(Object.keys(shape.rebinds)).toEqual(["e"]);
    expect(shape.lastFailure).toBeUndefined();
    // A give-up without a version cannot be matched to this build, so it is dropped rather than trusted.
    expect(shape.givenUpAt).toBeUndefined();
  });

  it("does not let prototype keys through", () => {
    const state = readHealState(JSON.parse('{"version":1,"shapes":{"__proto__":{"attempts":1}}}'));
    expect(Object.keys(state.shapes)).toEqual([]);
    expect(({} as Record<string, unknown>).attempts).toBeUndefined();
  });

  it("reads the daily counter defensively", () => {
    expect(readDailyCalls({ day: today, modelCalls: 4 })).toEqual({ day: today, modelCalls: 4 });
    expect(readDailyCalls({ day: "x", modelCalls: 4 })).toEqual({ day: "", modelCalls: 0 });
    expect(readDailyCalls(undefined)).toEqual({ day: "", modelCalls: 0 });
    expect(readDailyCalls({ day: today, modelCalls: -1 })).toEqual({ day: "", modelCalls: 0 });
    expect(readDailyCalls({ day: today, modelCalls: 5_000_000 })).toEqual({ day: today, modelCalls: 100_000 });
  });
});

describe("readRoleLocator", () => {
  it("reads an id and a path locator", () => {
    expect(readRoleLocator({ kind: "id", id: "rso" })).toEqual({ kind: "id", id: "rso" });
    expect(readRoleLocator({ kind: "path", tag: "div", landmarkId: "center_col", nth: 199 }))
      .toEqual({ kind: "path", tag: "div", landmarkId: "center_col", nth: 199 });
    expect(readRoleLocator({ kind: "path", tag: "ul", landmarkId: null, nth: 0 }))
      .toEqual({ kind: "path", tag: "ul", landmarkId: null, nth: 0 });
  });

  it("reads a child path's steps and rejects malformed or overlong ones", () => {
    const via = [{ tag: "div", nth: 0 }, { tag: "section", nth: 2 }];
    expect(readRoleLocator({ kind: "path", tag: "div", landmarkId: "search", nth: 0, via }))
      .toEqual({ kind: "path", tag: "div", landmarkId: "search", nth: 0, via });
    expect(readRoleLocator({ kind: "path", tag: "div", landmarkId: "search", nth: 0, via: [] }))
      .toEqual({ kind: "path", tag: "div", landmarkId: "search", nth: 0 });
    expect(readRoleLocator({ kind: "path", tag: "div", landmarkId: null, nth: 0, via: [{ tag: "DIV", nth: 0 }] })).toBeNull();
    expect(readRoleLocator({ kind: "path", tag: "div", landmarkId: null, nth: 0, via: [{ tag: "div", nth: 200 }] })).toBeNull();
    expect(readRoleLocator({ kind: "path", tag: "div", landmarkId: null, nth: 0, via: "div" })).toBeNull();
    expect(readRoleLocator({ kind: "path", tag: "div", landmarkId: null, nth: 0, via: Array(13).fill({ tag: "div", nth: 0 }) }))
      .toBeNull();
  });

  it("rejects anything that could reach a selector or is out of range", () => {
    expect(readRoleLocator({ kind: "id", id: "a b" })).toBeNull();
    expect(readRoleLocator({ kind: "id", id: "#rso" })).toBeNull();
    expect(readRoleLocator({ kind: "id", id: "1abc" })).toBeNull();
    expect(readRoleLocator({ kind: "path", tag: "DIV", landmarkId: null, nth: 0 })).toBeNull();
    expect(readRoleLocator({ kind: "path", tag: "div", landmarkId: null, nth: 200 })).toBeNull();
    expect(readRoleLocator({ kind: "path", tag: "div", landmarkId: null, nth: -1 })).toBeNull();
    expect(readRoleLocator({ kind: "path", tag: "div", landmarkId: null, nth: 1.5 })).toBeNull();
    expect(readRoleLocator({ kind: "path", tag: "div", landmarkId: "a b", nth: 0 })).toBeNull();
    expect(readRoleLocator({ kind: "path", tag: "div", landmarkId: undefined, nth: 0 })).toBeNull();
    expect(readRoleLocator({ kind: "other" })).toBeNull();
    expect(readRoleLocator(null)).toBeNull();
    expect(readRoleLocator("rso")).toBeNull();
  });
});

const pendingRebind = { target: anchor, fingerprint: fp, state: "pending" as const };
const confirmedRebind = { target: anchor, fingerprint: fp, state: "confirmed" as const };

describe("episodes always end", () => {
  it("reads open from storage and defaults it to false", () => {
    const key = shapeKey("a.com", "feed", "/", "google");
    expect(readHealState({ version: 1, shapes: { [key]: { open: true } } }).shapes[key].open).toBe(true);
    expect(readHealState({ version: 1, shapes: { [key]: { open: "yes" } } }).shapes[key].open).toBe(false);
    expect(emptyShape().open).toBe(false);
  });

  it("closes the attempt on fail, confirm and give-up", () => {
    const open = startAttempt(emptyShape(), NOW);
    expect(open.open).toBe(true);
    expect(failAttempt(open, NOW, "1").open).toBe(false);
    expect(confirmRebinds(open).open).toBe(false);
    expect(giveUp(open, NOW, "1").open).toBe(false);
  });

  it("waits while an attempt is open, even after the gap", () => {
    const open = startAttempt(emptyShape(), NOW);
    expect(mayAttempt(open, NOW + 10 * ATTEMPT_GAP_MS, "1", noCalls, today)).toBe("wait");
  });

  it("settle fails an abandoned attempt that produced no pending rebinds", () => {
    const open = startAttempt(emptyShape(), NOW);
    expect(settle(open, NOW + ATTEMPT_TIMEOUT_MS, "1")).toBe(open);
    const settled = settle(open, NOW + ATTEMPT_TIMEOUT_MS + 1, "1");
    expect(settled).toMatchObject({ open: false, failedAttempts: 1 });
    expect(mayAttempt(settled, NOW + ATTEMPT_GAP_MS, "1", noCalls, today)).toBe("ok");
  });

  it("settle leaves an attempt with pending rebinds open until a later load verifies it", () => {
    const open = { ...startAttempt(emptyShape(), NOW), rebinds: { a: pendingRebind } };
    expect(settle(open, NOW + 10_000_000, "1")).toBe(open);
  });

  it("settle gives up an episode that hit a limit, so it cannot stall at episode-limit", () => {
    let shape = emptyShape();
    for (let i = 0; i < 3; i++) shape = startAttempt(shape, NOW + i * 100_000);
    // Three abandoned attempts: two settles at a time fail them one by one.
    expect(shape.attempts).toBe(3);
    const settled = settle(shape, NOW + 10_000_000, "1.0.0");
    expect(settled).toMatchObject({ open: false, givenUpAt: NOW + 10_000_000, givenUpVersion: "1.0.0" });
    expect(mayAttempt(settled, NOW + 10_000_000, "1.0.0", noCalls, today)).toBe("given-up");
    const spent = settle({ ...emptyShape(), modelCalls: MAX_CALLS_PER_EPISODE, attempts: 1 }, NOW, "1.0.0");
    expect(spent.givenUpAt).toBe(NOW);
  });

  it("settle does nothing to a healthy shape and does not re-give-up a stale one", () => {
    const fresh = emptyShape();
    expect(settle(fresh, NOW, "1")).toBe(fresh);
    let old = emptyShape();
    for (let i = 0; i < 3; i++) old = failAttempt(startAttempt(old, NOW), NOW, "1.0.0");
    expect(settle(old, NOW + 1_000_000, "1.1.0")).toBe(old);
    expect(mayAttempt(old, NOW + 1_000_000, "1.1.0", noCalls, today)).toBe("ok");
  });

  it("treats a lastAttempt in the future as elapsed", () => {
    const future = { ...emptyShape(), lastAttempt: NOW + 5 * ATTEMPT_GAP_MS };
    expect(mayAttempt(future, NOW, "1", noCalls, today)).toBe("ok");
    const open = { ...startAttempt(emptyShape(), NOW + 5 * ATTEMPT_GAP_MS) };
    expect(settle(open, NOW, "1")).toMatchObject({ open: false, failedAttempts: 1 });
  });

  it("giveUp drops pending rebinds and keeps confirmed ones", () => {
    const shape = { ...emptyShape(), rebinds: { a: pendingRebind, b: confirmedRebind } };
    expect(Object.keys(giveUp(shape, NOW, "1").rebinds)).toEqual(["b"]);
    let failing: ShapeState = shape;
    for (let i = 0; i < 3; i++) failing = failAttempt(failing, NOW, "1");
    expect(Object.keys(failing.rebinds)).toEqual(["b"]);
  });

  it("confirmRebinds clears a give-up", () => {
    const shape = giveUp({ ...emptyShape(), rebinds: { a: pendingRebind } }, NOW, "1");
    const confirmed = confirmRebinds({ ...shape, rebinds: { a: pendingRebind } });
    expect(confirmed.givenUpAt).toBeUndefined();
    expect(confirmed.givenUpVersion).toBeUndefined();
  });
});

describe("model call caps", () => {
  it("allows only what the attempt, episode and day still permit", () => {
    expect(remainingModelCalls(emptyShape(), noCalls, today, 0)).toBe(MAX_CALLS_PER_ATTEMPT);
    expect(remainingModelCalls(emptyShape(), noCalls, today, 3)).toBe(2);
    expect(remainingModelCalls({ ...emptyShape(), modelCalls: 13 }, noCalls, today, 0)).toBe(2);
    expect(remainingModelCalls(emptyShape(), { day: today, modelCalls: 29 }, today, 0)).toBe(1);
    expect(remainingModelCalls(emptyShape(), { day: "2026-12-14", modelCalls: 30 }, today, 0)).toBe(MAX_CALLS_PER_ATTEMPT);
    expect(remainingModelCalls(emptyShape(), noCalls, today, 9)).toBe(0);
    expect(remainingModelCalls({ ...emptyShape(), modelCalls: 20 }, noCalls, today, 0)).toBe(0);
  });

  it("clamps stored counts to the caps", () => {
    const result = addModelCalls({ ...emptyShape(), modelCalls: 13 }, { day: today, modelCalls: 29 }, today, 5);
    expect(result.shape.modelCalls).toBe(MAX_CALLS_PER_EPISODE);
    expect(result.daily.modelCalls).toBe(DAILY_MODEL_CALLS);
    expect(addModelCalls(emptyShape(), noCalls, today, -3).shape.modelCalls).toBe(0);
  });
});

describe("corrupt and oversized values", () => {
  it("clamps counters above the cap instead of resetting them", () => {
    const key = shapeKey("a.com", "feed", "/", "google");
    const shape = readHealState({ version: 1, shapes: { [key]: { attempts: 5_000_000, modelCalls: 7, failedAttempts: -1 } } }).shapes[key];
    expect(shape).toMatchObject({ attempts: 100_000, modelCalls: 7, failedAttempts: 0 });
  });

  it("keeps shape keys within what readHealState accepts", () => {
    const domain = "a".repeat(63) + "." + "b".repeat(63) + "." + "c".repeat(63) + "." + "d".repeat(61);
    expect(domain).toHaveLength(253);
    const key = shapeKey(domain, "article", "/" + "x".repeat(400), "v".repeat(200));
    expect(key.length).toBeLessThanOrEqual(500);
    expect(Object.keys(readHealState({ version: 1, shapes: { [key]: {} } }).shapes)).toEqual([key]);
    expect(shapeKey(domain, "article", "/" + "x".repeat(400), "v".repeat(200))).toBe(key);
    expect(shapeKey("€".repeat(300), "profile", "/€".repeat(300), "€".repeat(100)).length).toBeLessThanOrEqual(500);
  });
});

describe("withoutView", () => {
  it("drops the shapes whose view id matches and keeps the rest", async () => {
    const { withoutView } = await import("../../src/shared/heal-store");
    const a = shapeKey("example.com", "post", "/p/*", "altview_layout:one");
    const b = shapeKey("example.com", "feed", "/", "altview_layout:one");
    const c = shapeKey("example.com", "post", "/p/*", "altview_layout:two");
    const state = { version: 1 as const, shapes: { [a]: emptyShape(), [b]: emptyShape(), [c]: emptyShape() } };
    expect(Object.keys(withoutView(state, "altview_layout:one").shapes)).toEqual([c]);
  });
});
