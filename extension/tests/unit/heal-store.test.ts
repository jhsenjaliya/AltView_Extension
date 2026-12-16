import { describe, expect, it } from "vitest";
import type { ElementFingerprint } from "../../src/shared/fingerprint";
import {
  addModelCalls, ATTEMPT_GAP_MS, confirmRebinds, DAILY_MODEL_CALLS, emptyShape, failAttempt, giveUp, HEAL_DAILY_KEY, healKey,
  HIT_WINDOW, isExpected, mayAttempt, readDailyCalls, readHealState, readRoleLocator, recordHit, resetBudget, shapeKey,
  startAttempt, undoRepair, type DailyCalls, type ShapeState,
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
    const shape = startAttempt(emptyShape(), NOW);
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
    expect(startAttempt(emptyShape(), NOW)).toMatchObject({ attempts: 1, lastAttempt: NOW });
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
    expect(done).toMatchObject({ attempts: 0, failedAttempts: 0, modelCalls: 0 });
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
    expect(reset).toMatchObject({ attempts: 0, failedAttempts: 0, modelCalls: 0 });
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
      attempts: 1, failedAttempts: 1, modelCalls: 2, lastAttempt: 5,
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
    expect(shape).toMatchObject({ attempts: 0, failedAttempts: 2, modelCalls: 0, lastAttempt: 0 });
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
