import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkElement, checkView, viewBlocked } from "../../src/content/drift";
import { captureFingerprint } from "../../src/content/fingerprint-capture";
import { anchorFor } from "../../src/content/layout-dom";
import type { ElementFingerprint } from "../../src/shared/fingerprint";
import { emptyShape, type ShapeState } from "../../src/shared/heal-store";
import type { SavedLayout } from "../../src/shared/layout-authoring";

function byId(id: string): HTMLElement {
  return document.getElementById(id) as HTMLElement;
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  document.body.innerHTML = '<main id="content"><div id="rso"><h2>Web results</h2><a href="/a">A</a></div>' +
    '<div id="side"><h2>Related</h2></div></main>';
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("checkElement", () => {
  const rso = () => byId("rso");
  const saved = (): ElementFingerprint => captureFingerprint(rso(), false);

  it("reports a missing expected element as hard/missing and an unexpected one as absent", () => {
    expect(checkElement("a", null, 0, saved(), undefined, true)).toEqual({ id: "a", state: "hard", failure: "missing" });
    expect(checkElement("a", null, 0, saved(), undefined, false)).toEqual({ id: "a", state: "absent" });
  });

  it("reports several matches as hard/ambiguous when expected", () => {
    expect(checkElement("a", null, 2, saved(), undefined, true)).toEqual({ id: "a", state: "hard", failure: "ambiguous" });
    expect(checkElement("a", null, 2, saved(), undefined, false)).toEqual({ id: "a", state: "absent" });
  });

  it("matches an unchanged element", () => {
    const health = checkElement("a", rso(), 1, saved(), undefined, true);
    expect(health).toMatchObject({ id: "a", state: "match", element: rso() });
  });

  it("classifies by similarity: soft between 0.5 and 0.8, hard below 0.5", () => {
    const base = saved();
    const soft: ElementFingerprint = { ...base, stableId: "other", label: "Web results" };
    const softHealth = checkElement("a", rso(), 1, soft, undefined, true);
    expect(softHealth.state).toBe("soft");
    const far: ElementFingerprint = {
      ...base, tag: "ul", role: "list", stableId: "zzz", label: "Totally different", classes: ["x", "y"],
      landmark: null, parent: { tag: "section", id: "p" }, siblings: { count: 9, index: 7 },
    };
    expect(checkElement("a", rso(), 1, far, undefined, true)).toEqual({ id: "a", state: "hard", failure: "changed" });
  });

  it("does not judge a resolved element the shape does not expect", () => {
    const far: ElementFingerprint = {
      ...saved(), tag: "ul", role: "list", stableId: "zzz", label: "Totally different", classes: ["x"],
      landmark: null, parent: { tag: "section", id: "p" }, siblings: { count: 9, index: 7 },
    };
    expect(checkElement("a", rso(), 1, far, undefined, false)).toMatchObject({ id: "a", state: "match", element: rso() });
  });

  it("compares against the override instead of the saved fingerprint", () => {
    const far: ElementFingerprint = {
      ...saved(), tag: "ul", role: "list", stableId: "zzz", label: "Totally different", classes: ["x"],
      landmark: null, parent: { tag: "section", id: "p" }, siblings: { count: 9, index: 7 },
    };
    expect(checkElement("a", rso(), 1, far, undefined, true).state).toBe("hard");
    expect(checkElement("a", rso(), 1, far, saved(), true).state).toBe("match");
    expect(checkElement("a", rso(), 1, saved(), far, true).state).toBe("hard");
  });

  it("treats a view without a fingerprint like today: match when resolved, absent when not", () => {
    expect(checkElement("a", rso(), 1, undefined, undefined, true).state).toBe("match");
    expect(checkElement("a", null, 0, undefined, undefined, true)).toEqual({ id: "a", state: "absent" });
    expect(checkElement("a", null, 2, undefined, undefined, true)).toEqual({ id: "a", state: "absent" });
  });

  it("does no layout reads", () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    checkElement("a", rso(), 1, saved(), undefined, true);
    expect(rect).not.toHaveBeenCalled();
  });
});

describe("checkView", () => {
  function layoutFor(): { layout: SavedLayout; rsoSig: string; sideSig: string } {
    const rsoAnchor = anchorFor(byId("rso"))!;
    const sideAnchor = anchorFor(byId("side"))!;
    const layout: SavedLayout = {
      version: 1, name: "v",
      edits: [
        { kind: "hide", target: rsoAnchor },
        { kind: "collapse", target: sideAnchor },
        { kind: "move", source: rsoAnchor, peer: sideAnchor, side: "before" },
      ],
      fingerprints: {
        [rsoAnchor.signature]: captureFingerprint(byId("rso"), false),
        [sideAnchor.signature]: captureFingerprint(byId("side"), false),
      },
    };
    return { layout, rsoSig: rsoAnchor.signature, sideSig: sideAnchor.signature };
  }

  it("returns one entry per distinct anchor in order of first appearance", () => {
    const { layout, rsoSig, sideSig } = layoutFor();
    const health = checkView(layout, emptyShape(), "page");
    expect(health.map((item) => item.id)).toEqual([rsoSig, sideSig]);
    expect(health.every((item) => item.state === "match")).toBe(true);
    expect(viewBlocked(health)).toBe(false);
  });

  it("blocks when an expected element is gone", () => {
    const { layout, rsoSig } = layoutFor();
    byId("rso").remove();
    const health = checkView(layout, emptyShape(), "page");
    expect(health.find((item) => item.id === rsoSig)).toEqual({ id: rsoSig, state: "hard", failure: "missing" });
    expect(viewBlocked(health)).toBe(true);
  });

  it("does not block on a missing element that the shape does not expect", () => {
    const { layout, rsoSig } = layoutFor();
    byId("rso").remove();
    const health = checkView(layout, emptyShape(), "similar");
    expect(health.find((item) => item.id === rsoSig)).toEqual({ id: rsoSig, state: "absent" });
    expect(viewBlocked(health)).toBe(false);
  });

  it("uses a rebind's anchor and fingerprint in place of the original, keyed by the original signature", () => {
    const { layout, rsoSig } = layoutFor();
    const original = byId("rso");
    original.id = "renamed";
    const wrapper = document.createElement("div");
    wrapper.id = "wrapped";
    original.replaceWith(wrapper);
    wrapper.append(original);
    const target = anchorFor(wrapper)!;
    expect(checkView(layout, emptyShape(), "page").find((item) => item.id === rsoSig)?.state).toBe("hard");
    const shape: ShapeState = {
      ...emptyShape(),
      rebinds: { [rsoSig]: { target, fingerprint: captureFingerprint(wrapper, false), state: "pending" } },
    };
    const health = checkView(layout, shape, "page").find((item) => item.id === rsoSig);
    expect(health).toMatchObject({ id: rsoSig, state: "match", element: wrapper });
    const confirmed: ShapeState = { ...shape, rebinds: { [rsoSig]: { ...shape.rebinds[rsoSig], state: "confirmed" } } };
    expect(checkView(layout, confirmed, "page").find((item) => item.id === rsoSig)?.state).toBe("match");
  });

  it("ignores role-locator rebinds", () => {
    const { layout, rsoSig } = layoutFor();
    byId("rso").remove();
    const shape: ShapeState = {
      ...emptyShape(),
      rebinds: { [rsoSig]: { target: { kind: "id", id: "side" }, fingerprint: captureFingerprint(byId("side"), false), state: "confirmed" } },
    };
    expect(checkView(layout, shape, "page").find((item) => item.id === rsoSig)?.state).toBe("hard");
  });

  it("prefers an override over the as-saved fingerprint", () => {
    const { layout, rsoSig } = layoutFor();
    const far: ElementFingerprint = {
      ...layout.fingerprints![rsoSig], tag: "ul", role: "list", stableId: "zzz", label: "Totally different", classes: ["x"],
      landmark: null, parent: { tag: "section", id: "p" }, siblings: { count: 9, index: 7 },
    };
    const drifted: SavedLayout = { ...layout, fingerprints: { ...layout.fingerprints, [rsoSig]: far } };
    expect(checkView(drifted, emptyShape(), "page").find((item) => item.id === rsoSig)?.state).toBe("hard");
    const shape: ShapeState = { ...emptyShape(), overrides: { [rsoSig]: captureFingerprint(byId("rso"), false) } };
    const health = checkView(drifted, shape, "page");
    expect(health.find((item) => item.id === rsoSig)?.state).toBe("match");
    expect(viewBlocked(health)).toBe(false);
  });
});
