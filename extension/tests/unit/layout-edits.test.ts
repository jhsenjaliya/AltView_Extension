import { describe, expect, it } from "vitest";
import { MAX_LAYOUT_EDITS, readLayout, type LayoutAnchor } from "../../src/shared/layout-authoring";
import { createLayoutContribution } from "../../src/shared/layout-contribution";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import { preferencesFromStoredValue } from "../../src/shared/storage";

const target: LayoutAnchor = { tag: "article", signature: "0123abcd.89abcdef" };
const layout = (...edits: unknown[]) => readLayout({ version: 1, name: "Layout", edits });

describe("readLayout for simple edits", () => {
  it("accepts hide and collapse with exactly an anchor", () => {
    expect(layout({ kind: "hide", target })?.edits).toEqual([{ kind: "hide", target }]);
    expect(layout({ kind: "collapse", target })?.edits).toEqual([{ kind: "collapse", target }]);
    for (const kind of ["hide", "collapse"]) {
      expect(layout({ kind })).toBeNull();
      expect(layout({ kind, target: { tag: "ARTICLE", signature: "0123abcd.89abcdef" } })).toBeNull();
      expect(layout({ kind, target: { tag: "article", signature: "short" } })).toBeNull();
      expect(layout({ kind, target, selector: "#a" })).toBeNull();
    }
  });

  it("accepts style presets and rejects unknown, empty or out-of-range ones", () => {
    const preset = { textSize: 2, width: "narrow", spacing: "roomy" };
    expect(layout({ kind: "style", target, preset })?.edits).toEqual([{ kind: "style", target, preset }]);
    expect(layout({ kind: "style", target, preset: { width: "full" } })).not.toBeNull();
    for (const bad of [
      {}, { textSize: 5 }, { textSize: -3 }, { textSize: 1.5 }, { textSize: 0 }, { textSize: "2" },
      { width: "huge" }, { spacing: "tight" }, { textSize: 1, color: "red" }, null, "narrow", [],
    ]) expect(layout({ kind: "style", target, preset: bad }), JSON.stringify(bad)).toBeNull();
    expect(layout({ kind: "style", preset })).toBeNull();
    expect(layout({ kind: "style", target, preset, css: "x" })).toBeNull();
  });

  it("accepts one page edit with reader mode, a theme, or both", () => {
    expect(layout({ kind: "page", reader: true })?.edits).toEqual([{ kind: "page", reader: true }]);
    expect(layout({ kind: "page", theme: "sepia" })?.edits).toEqual([{ kind: "page", theme: "sepia" }]);
    expect(layout({ kind: "page", reader: true, theme: "dark" })?.edits).toEqual([{ kind: "page", reader: true, theme: "dark" }]);
    for (const bad of [{}, { reader: false }, { reader: "yes" }, { theme: "neon" }, { theme: "dark", css: "x" }]) {
      expect(layout({ kind: "page", ...bad }), JSON.stringify(bad)).toBeNull();
    }
    expect(layout({ kind: "page", reader: true }, { kind: "page", theme: "dark" })).toBeNull();
  });

  it("allows up to 60 edits", () => {
    expect(MAX_LAYOUT_EDITS).toBe(60);
    const many = (count: number) => Array.from({ length: count }, () => ({ kind: "hide", target }));
    expect(layout(...many(60))?.edits).toHaveLength(60);
    expect(layout(...many(61))).toBeNull();
  });
});

describe("readLayout for the move, pin, grid, filter and text edits", () => {
  const container: LayoutAnchor = { tag: "aside", signature: "89abcdef.01234567" };

  it("accepts relocate with two anchors and a child position", () => {
    const edit = { kind: "relocate", source: target, container, index: 2 };
    expect(layout(edit)?.edits).toEqual([edit]);
    expect(layout({ ...edit, index: 0 })).not.toBeNull();
    for (const bad of [
      { index: -1 }, { index: 1.5 }, { index: 200 }, { index: "1" }, { index: undefined }, { container: undefined },
      { source: { tag: "ARTICLE", signature: target.signature } }, { container: { tag: "aside", signature: "x" } },
      { selector: "#a" },
    ]) expect(layout({ ...edit, ...bad }), JSON.stringify(bad)).toBeNull();
  });

  it("accepts pin on the left or right only", () => {
    for (const side of ["left", "right"]) expect(layout({ kind: "pin", target, side })?.edits).toEqual([{ kind: "pin", target, side }]);
    for (const bad of [{ side: "top" }, { side: undefined }, { target: undefined }, { side: "left", css: "x" }]) {
      expect(layout({ kind: "pin", target, side: "left", ...bad }), JSON.stringify(bad)).toBeNull();
    }
  });

  it("accepts a grid of 2, 3 or auto columns", () => {
    for (const columns of [2, 3, "auto"]) expect(layout({ kind: "grid", target, columns })?.edits).toEqual([{ kind: "grid", target, columns }]);
    for (const columns of [1, 4, "2", "wide", null, undefined]) {
      expect(layout({ kind: "grid", target, columns }), String(columns)).toBeNull();
    }
    expect(layout({ kind: "grid", target, columns: 2, gap: 4 })).toBeNull();
  });

  it("accepts a filter with 1 to 20 short words and hide or dim", () => {
    const edit = { kind: "filter", target, keywords: ["Sponsored", " ad "], mode: "dim" };
    expect(layout(edit)?.edits).toEqual([{ ...edit, keywords: ["Sponsored", "ad"] }]);
    expect(layout({ ...edit, keywords: ["Ad", "AD"] })?.edits[0]).toMatchObject({ keywords: ["Ad"] });
    expect(layout({ ...edit, keywords: Array.from({ length: 20 }, (_, i) => "w" + i) })).not.toBeNull();
    expect(layout({ ...edit, keywords: ["x".repeat(40)] })).not.toBeNull();
    for (const bad of [
      { keywords: [] }, { keywords: Array.from({ length: 21 }, (_, i) => "w" + i) }, { keywords: ["x".repeat(41)] },
      { keywords: ["  "] }, { keywords: [1] }, { keywords: "ad" }, { keywords: ["a\nb"] }, { mode: "remove" }, { mode: undefined },
      { regex: "a" },
    ]) expect(layout({ ...edit, ...bad }), JSON.stringify(bad)).toBeNull();
  });

  it("accepts replacement text of up to 320 plain characters", () => {
    expect(layout({ kind: "text", target, text: "  Hello  " })?.edits).toEqual([{ kind: "text", target, text: "Hello" }]);
    expect(layout({ kind: "text", target, text: "x".repeat(320) })).not.toBeNull();
    for (const bad of ["", "   ", "x".repeat(321), "line\nbreak", "tab\there", 5, null, undefined]) {
      expect(layout({ kind: "text", target, text: bad }), JSON.stringify(bad)).toBeNull();
    }
    expect(layout({ kind: "text", target, text: "ok", html: "<b>" })).toBeNull();
  });

  it("rejects the whole layout when any new edit is malformed", () => {
    expect(layout({ kind: "hide", target }, { kind: "pin", target, side: "up" })).toBeNull();
  });
});

describe("contributions", () => {
  it("drop replaced text and filter words along with notes", () => {
    const personal = [
      { kind: "text", target, text: "My secret heading" },
      { kind: "filter", target, keywords: ["my-employer"], mode: "hide" },
      { kind: "enhance", target: null, enhancement: { kind: "note", text: "Private" } },
    ];
    const shared = [
      { kind: "hide", target },
      { kind: "pin", target, side: "left" },
      { kind: "grid", target, columns: 3 },
      { kind: "relocate", source: target, container: { tag: "aside", signature: "89abcdef.01234567" }, index: 1 },
    ];
    const contribution = createLayoutContribution("https://example.org/docs", "Shared", layout(...personal, ...shared)!)!;
    expect(contribution.omittedNotes).toBe(3);
    expect(contribution.layout.edits).toEqual(shared);
    const json = JSON.stringify(contribution);
    for (const secret of ["My secret heading", "my-employer", "Private"]) expect(json).not.toContain(secret);
    expect(createLayoutContribution("https://example.org/docs", "Only personal", layout(...personal)!)).toBeNull();
  });

  it("keep hide, collapse, style and page edits and drop personal notes", () => {
    const edits = [
      { kind: "hide", target },
      { kind: "collapse", target },
      { kind: "style", target, preset: { textSize: 1 } },
      { kind: "page", reader: true, theme: "dark" },
      { kind: "enhance", target: null, enhancement: { kind: "note", text: "Private" } },
    ];
    const saved = layout(...edits)!;
    const contribution = createLayoutContribution("https://example.org/docs?x=1", "Shared", saved)!;
    expect(contribution.omittedNotes).toBe(1);
    expect(contribution.layout.edits).toEqual(edits.slice(0, 4));
    expect(JSON.stringify(contribution)).not.toContain("Private");
  });
});

describe("advancedEditing preference", () => {
  it("defaults to off and only accepts a boolean", () => {
    expect(DEFAULT_PREFERENCES.advancedEditing).toBe(false);
    expect(preferencesFromStoredValue({}).advancedEditing).toBe(false);
    expect(preferencesFromStoredValue({ advancedEditing: true }).advancedEditing).toBe(true);
    expect(preferencesFromStoredValue({ advancedEditing: "yes" }).advancedEditing).toBe(false);
  });
});

describe("readLayout fingerprints", () => {
  it("keeps fingerprints only for the layout's own anchors and drops bad ones", () => {
    const fp = { tag: "article", role: null, landmark: null, label: "Post", stableId: null, classes: [], parent: { tag: "div", id: null }, siblings: { count: 3, index: 1 } };
    const read = readLayout({
      version: 1, name: "L", edits: [{ kind: "hide", target }],
      fingerprints: { [target.signature]: fp, "ffffffff.ffffffff": fp, "0123abcd.00000000": { tag: 1 } },
    });
    expect(read?.fingerprints).toEqual({ [target.signature]: fp });
  });

  it("omits fingerprints and baseline when absent or malformed", () => {
    const read = readLayout({ version: 1, name: "L", edits: [{ kind: "hide", target }], fingerprints: "x", baseline: { kind: "nope" } });
    expect(read?.fingerprints).toBeUndefined();
    expect(read?.baseline).toBeUndefined();
  });

  it("keeps a valid baseline", () => {
    const baseline = { kind: "feed", viewportWidth: 1280, outline: [{ tag: "h1", role: null, label: "Home" }] };
    expect(readLayout({ version: 1, name: "L", edits: [], baseline })?.baseline).toEqual(baseline);
  });
});

describe("layout contributions", () => {
  it("leave the page's labels and headings out", () => {
    const fp = { tag: "article", role: null, landmark: null, label: "Private heading", stableId: null, classes: [], parent: { tag: "div", id: null }, siblings: { count: 3, index: 1 } };
    const saved = readLayout({
      version: 1, name: "L", edits: [{ kind: "hide", target }],
      fingerprints: { [target.signature]: fp },
      baseline: { kind: "feed", viewportWidth: 1280, outline: [{ tag: "h1", role: null, label: "Private heading" }] },
    })!;
    expect(saved.fingerprints).toBeDefined();
    const contribution = createLayoutContribution("https://example.org/docs", "Shared", saved)!;
    expect(contribution.layout.fingerprints).toBeUndefined();
    expect(contribution.layout.baseline).toBeUndefined();
    expect(JSON.stringify(contribution)).not.toContain("Private heading");
  });
});
