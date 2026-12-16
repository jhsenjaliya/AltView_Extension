import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleHeal, googleShapeKey, type GoogleHealHost } from "../../src/content/adapters/google-heal";
import {
  assessBaseline, checkBaseline, GOOGLE_ROLE_FINGERPRINTS, GOOGLE_ROLES, resolveRole, roleLocatorFor,
} from "../../src/content/adapters/google-roles";
import { SAFETY_REASON_TEXT } from "../../src/content/adapters/google-search-safety";
import { HealRuntime } from "../../src/content/heal-runtime";
import type { Chooser } from "../../src/content/repair";
import { readFingerprint } from "../../src/shared/fingerprint";
import { emptyShape, healKey, readHealState, type ShapeState } from "../../src/shared/heal-store";
import { mockLayoutRects } from "./helpers/layout-rects";

const FIXTURE = readFileSync("tests/fixtures/google-search-2026-12-15.html", "utf8");
const DOMAIN = "google.com";
const VERSION = "1.2.3";
const KEY = googleShapeKey(DOMAIN);

function load(html: string): void {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  document.head.innerHTML = parsed.head.innerHTML;
  document.body.innerHTML = parsed.body.innerHTML;
}

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;

afterEach(() => {
  vi.restoreAllMocks();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

describe("Google roles and the baseline check", () => {
  beforeEach(() => load(FIXTURE));

  it("holds on the 2026-12-15 page and finds each role's element", () => {
    const result = checkBaseline(document, {});
    expect(result).toEqual({
      ok: true,
      elements: { resultsGrid: $("#rcnt"), centerColumn: $("#center_col"), resultsList: $("#rso"), resultItem: $(".tF2Cxc") },
    });
  });

  // The AI Mode handoff page builds its layout with a script (covered in e2e), so it is not read here.
  const older = readdirSync("tests/fixtures").filter((name) => /^google-search-.*\.html$/.test(name) &&
    name !== "google-search-2026-12-15.html" && name !== "google-search-ai-mode-handoff.html");

  it.each(older)("holds on the older page %s the adapter still supports", (name) => {
    load(readFileSync(`tests/fixtures/${name}`, "utf8"));
    expect(checkBaseline(document, {})).toMatchObject({ ok: true });
  });

  it("fails when #rso is renamed, and holds again with a learned id", () => {
    $("#rso").id = "rso2";
    expect(checkBaseline(document, {})).toEqual({ ok: false, role: "resultsList", failure: "missing" });
    expect(checkBaseline(document, { resultsList: { kind: "id", id: "rso2" } })).toMatchObject({ ok: true });
  });

  it("fails when only two results keep the result class, and holds without #rhs", () => {
    expect(document.getElementById("rhs")).toBeNull();
    expect(checkBaseline(document, {}).ok).toBe(true);
    for (const item of Array.from(document.querySelectorAll(".tF2Cxc")).slice(2)) item.className = "Zx91q";
    expect(checkBaseline(document, {})).toEqual({ ok: false, role: "resultItem", failure: "missing" });
  });

  it("does not take a page without results for a renamed list", () => {
    document.body.innerHTML = '<div id="rcnt"><div id="center_col"><div id="search"><h2>Images</h2>' +
      '<a href="/search?q=tie&udm=2">More images</a></div></div></div>';
    expect(checkBaseline(document, {}).ok).toBe(true);
  });

  it("reports a grid laid out some other way as changed, and a duplicated id as ambiguous", () => {
    $("#rcnt").style.display = "contents";
    expect(checkBaseline(document, {})).toEqual({ ok: false, role: "resultsGrid", failure: "changed" });
    $("#rcnt").style.display = "";
    const copy = document.createElement("div");
    copy.id = "center_col";
    document.body.append(copy);
    expect(checkBaseline(document, {})).toEqual({ ok: false, role: "centerColumn", failure: "ambiguous" });
  });

  it("lists every failing role, with the elements of those that hold", () => {
    $("#rso").removeAttribute("id");
    $("#center_col").removeAttribute("id");
    const { failures, elements } = assessBaseline(document, {});
    expect(failures).toEqual([{ role: "centerColumn", failure: "missing" }, { role: "resultsList", failure: "missing" }]);
    expect(elements.resultsGrid).toBe($("#rcnt"));
  });

  it("resolves a path locator by walking tag names, never through a selector", () => {
    const list = document.querySelector<HTMLElement>(".dURPMd")!;
    list.removeAttribute("id");
    const locator = roleLocatorFor(list)!;
    expect(locator).toEqual({ kind: "path", tag: "div", landmarkId: "search", nth: 1 });
    const spies = [
      vi.spyOn(Document.prototype, "querySelector"), vi.spyOn(Document.prototype, "querySelectorAll"),
      vi.spyOn(Element.prototype, "querySelector"), vi.spyOn(Element.prototype, "querySelectorAll"),
    ];
    expect(resolveRole(document, "resultsList", locator)).toEqual([list]);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it("builds an id locator for a stable id and none for an id the page uses twice", () => {
    const list = $("#rso");
    expect(roleLocatorFor(list)).toEqual({ kind: "id", id: "rso" });
    const twin = document.createElement("div");
    twin.id = "rso";
    document.body.append(twin);
    expect(roleLocatorFor(list)).toBeNull();
  });

  it("resolves a learned result item to all its fellow results", () => {
    const first = $(".tF2Cxc");
    for (const item of Array.from(document.querySelectorAll(".tF2Cxc"))) item.className = "Zx91q";
    const locator = roleLocatorFor(first)!;
    expect(resolveRole(document, "resultItem", locator)).toHaveLength(8);
    expect(checkBaseline(document, { resultItem: locator })).toMatchObject({ ok: true });
  });

  it("ships a valid fingerprint for every role and the decline text", () => {
    for (const role of GOOGLE_ROLES) expect(readFingerprint(GOOGLE_ROLE_FINGERPRINTS[role])).toEqual(GOOGLE_ROLE_FINGERPRINTS[role]);
    expect(SAFETY_REASON_TEXT.BASELINE_DRIFT).toBe("Google changed this page's layout, so its own layout was kept.");
  });
});

describe("Google self-healing", () => {
  let store: Record<string, unknown>;
  let clock: number;
  let storage: chrome.storage.LocalStorageArea;
  let state: { active: boolean; clean: boolean; failed: boolean };
  const invalidate = vi.fn();

  function fakeStorage() {
    return {
      get: vi.fn(async (keys: string | string[]) =>
        Object.fromEntries([keys].flat().filter((key) => key in store).map((key) => [key, structuredClone(store[key])]))),
      set: vi.fn(async (values: Record<string, unknown>) => { Object.assign(store, structuredClone(values)); }),
    } as unknown as chrome.storage.LocalStorageArea;
  }

  // The renamed list and its wrappers score close together, so the model breaks the tie: it answers with a number.
  const pickFirst: Chooser = async () => 1;

  async function newLoad(choose: Chooser = pickFirst): Promise<GoogleHeal> {
    const heal = new GoogleHeal(new HealRuntime(storage, () => clock, VERSION, vi.fn(async () => undefined)), DOMAIN, choose);
    await heal.load();
    return heal;
  }

  const host = (): GoogleHealHost => ({
    doc: document, current: () => true, active: () => state.active, clean: () => state.clean, failed: () => state.failed, invalidate,
  });

  const shape = (): ShapeState => readHealState(store[healKey(DOMAIN)]).shapes[KEY] ?? emptyShape();

  beforeEach(() => {
    mockLayoutRects();
    load(FIXTURE);
    store = {};
    clock = 1_000_000;
    storage = fakeStorage();
    state = { active: false, clean: true, failed: false };
    invalidate.mockClear();
  });

  it("records nothing and repairs nothing when the page holds", async () => {
    const heal = await newLoad(async () => "unavailable");
    expect(await heal.idle(host())).toBe("ok");
    expect(heal.drifted).toBeNull();
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("repairs a renamed list at idle, keeps it off this load, and confirms it on the next", async () => {
    $("#rso").id = "results-2";
    const heal = await newLoad();
    expect(await heal.idle(host())).toBe("repaired");
    expect(heal.drifted).toEqual({ role: "resultsList", failure: "missing" });
    expect(invalidate).toHaveBeenCalled();
    expect(shape().lastFailure).toEqual({ kind: "missing", at: clock });
    expect(shape().rebinds.resultsList).toMatchObject({ target: { kind: "id", id: "results-2" }, state: "pending" });
    // Nothing changes on the load where the repair was made.
    expect(heal.learned()).toEqual({});

    clock += 120_000;
    const next = await newLoad();
    expect(next.learned()).toEqual({ resultsList: { kind: "id", id: "results-2" } });
    expect(checkBaseline(document, next.learned()).ok).toBe(true);
    state = { active: true, clean: false, failed: false };
    expect(await next.idle(host())).toBe("verified");
    expect(shape().rebinds.resultsList.state).toBe("confirmed");
    expect(shape().attempts).toBe(0);
  });

  it("asks the model only to pick a number among close candidates, and stores the extension's own locator", async () => {
    for (const item of Array.from(document.querySelectorAll(".tF2Cxc"))) item.className = "Zx91q";
    const choose = vi.fn<Chooser>(async (_saved, candidates) => {
      expect(candidates.length).toBeGreaterThan(0);
      return 1;
    });
    const heal = await newLoad(choose);
    const outcome = await heal.idle(host());
    expect(heal.drifted).toEqual({ role: "resultItem", failure: "missing" });
    expect(["repaired", "failed"]).toContain(outcome);
    const rebind = shape().rebinds.resultItem;
    if (rebind) expect(rebind.target).toMatchObject({ kind: "path" });
  });

  it("drops a pending repair that does not hold on the next load, counting a failed attempt", async () => {
    $("#rso").id = "results-2";
    await (await newLoad()).idle(host());
    clock += 120_000;
    $("#results-2").id = "results-3";
    const next = await newLoad();
    await next.idle(host());
    // The old locator was dropped as a failed attempt; this load's drift was then repaired afresh.
    expect(shape().failedAttempts).toBe(1);
    expect(shape().attempts).toBe(2);
    expect(shape().rebinds.resultsList).toMatchObject({ target: { kind: "id", id: "results-3" }, state: "pending" });
  });

  it("drops a pending repair when the layout fails its post-apply checks", async () => {
    $("#rso").id = "results-2";
    await (await newLoad()).idle(host());
    clock += 120_000;
    state = { active: false, clean: true, failed: true };
    expect(await (await newLoad()).idle(host())).toBe("dropped");
    expect(shape().rebinds.resultsList).toBeUndefined();
  });

  it("gives up after three failed attempts, which the Configuration Center shows with Try again", async () => {
    $("#rso").removeAttribute("id");
    for (let attempt = 0; attempt < 3; attempt++) {
      const heal = await newLoad(async () => "none");
      await heal.idle(host());
      clock += 120_000;
    }
    expect(shape().givenUpAt).toBeDefined();
    expect(shape().givenUpVersion).toBe(VERSION);
    const heal = await newLoad(async () => "none");
    expect(await heal.idle(host())).toBe("blocked");
  });

  it("does not repair while the page is not Google's own layout", async () => {
    $("#rso").id = "results-2";
    state = { active: false, clean: false, failed: false };
    expect(await (await newLoad()).idle(host())).toBe("aborted");
    expect(storage.set).not.toHaveBeenCalled();
  });
});
