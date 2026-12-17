import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { updateHealShapes } from "../../src/settings/heal-status";
import { emptyShape, healKey, readHealState, resetBudget, shapeKey, type ShapeState } from "../../src/shared/heal-store";

const DOMAIN = "google.com";
const KEY = shapeKey(DOMAIN, "search", "/search", "google");

describe("settings heal writes", () => {
  let store: Record<string, unknown>;
  let sets = 0;
  /** A content script that writes back the copy it read earlier, right after the settings page's first write. */
  let racer: (() => void) | null;

  beforeEach(() => {
    sets = 0;
    const givenUp: ShapeState = { ...emptyShape(), attempts: 3, failedAttempts: 3, givenUpAt: 5, givenUpVersion: "1.0.0" };
    store = { [healKey(DOMAIN)]: { version: 1, shapes: { [KEY]: givenUp } } };
    const stale = structuredClone(store[healKey(DOMAIN)]);
    racer = () => { store[healKey(DOMAIN)] = structuredClone(stale); };
    vi.stubGlobal("chrome", {
      runtime: { getManifest: () => ({ version: "1.0.0" }) },
      storage: { local: {
        get: vi.fn(async (key: string) => (key in store ? { [key]: structuredClone(store[key]) } : {})),
        set: vi.fn(async (values: Record<string, unknown>) => {
          Object.assign(store, structuredClone(values));
          sets++;
          if (sets === 1 && racer) { racer(); racer = null; }
        }),
      } },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("writes again when another writer overwrote the change (Try again sticks)", async () => {
    await updateHealShapes(DOMAIN, (key) => key === KEY, resetBudget);
    const shape = readHealState(store[healKey(DOMAIN)]).shapes[KEY]!;
    expect(shape.givenUpAt).toBeUndefined();
    expect(shape.attempts).toBe(0);
    expect(sets).toBe(2);
  });

  it("writes once when nothing races it", async () => {
    racer = null;
    await updateHealShapes(DOMAIN, (key) => key === KEY, resetBudget);
    expect(sets).toBe(1);
  });
});
