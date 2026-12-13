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

describe("contributions", () => {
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
