import { describe, expect, it } from "vitest";
import { aiEditsToAnswer, aiEditsToLayoutEdits, AI_EDITS_SCHEMA, readAiEdits } from "../../src/shared/layout-ai-edits";
import type { LayoutAnchor } from "../../src/shared/layout-authoring";
import { invertMatrix, multiplyMatrix, sepiaCounterValues, sepiaMatrix } from "../../src/shared/theme-filters";

const target: LayoutAnchor = { tag: "section", signature: "0123abcd.89abcdef" };
const list: LayoutAnchor = { tag: "ul", signature: "01234567.89abcdef" };

describe("on-device AI edit suggestions", () => {
  it("accepts a short list of simple edits", () => {
    const five = readAiEdits({ edits: [
      { kind: "style", size: 2, width: "narrow", spacing: "roomy" },
      { kind: "page", reader: true, theme: "sepia" },
      { kind: "grid", columns: "3" },
      { kind: "filter", words: ["Sponsored", "ad"], mode: "dim" },
      { kind: "note", text: "Come back to this" },
    ] });
    expect(five).toEqual({ edits: [
      { kind: "style", preset: { textSize: 2, width: "narrow", spacing: "roomy" } },
      { kind: "page", reader: true, theme: "sepia" },
      { kind: "grid", columns: 3 },
      { kind: "filter", keywords: ["Sponsored", "ad"], mode: "dim" },
      { kind: "note", text: "Come back to this" },
    ] });
    expect(readAiEdits({ edits: [{ kind: "headings" }, { kind: "emphasis" }, { kind: "hide" }] })).toEqual({
      edits: [{ kind: "headings" }, { kind: "emphasis" }, { kind: "hide" }],
    });
    expect(readAiEdits({ edits: [{ kind: "grid", columns: "auto" }] })).toEqual({ edits: [{ kind: "grid", columns: "auto" }] });
  });

  it("still understands the older single-edit answer", () => {
    expect(readAiEdits({ kind: "emphasis", text: "" })).toEqual({ edits: [{ kind: "emphasis" }] });
    expect(readAiEdits({ kind: "note", text: "Hi" })).toEqual({ edits: [{ kind: "note", text: "Hi" }] });
    expect("reason" in readAiEdits({ kind: "emphasis", text: "x" })).toBe(true);
  });

  it("rejects more than five edits with a friendly message", () => {
    const six = readAiEdits({ edits: Array.from({ length: 6 }, () => ({ kind: "hide" })) });
    expect(six).toEqual({ reason: expect.stringMatching(/too many changes/i) });
    expect(AI_EDITS_SCHEMA.properties.edits.maxItems).toBe(5);
  });

  it("rejects anything outside the schema", () => {
    const bad: unknown[] = [
      null, "hide", [], {}, { edits: [] }, { edits: {} }, { edits: "hide" }, { edits: [], extra: 1 },
      { edits: [{ kind: "unsupported" }] },
      { edits: [{ kind: "relocate" }] }, { edits: [{ kind: "pin", side: "left" }] }, { edits: [{ kind: "text", text: "x" }] },
      { edits: [{ kind: "script", code: "alert(1)" }] }, { edits: [{ kind: "hide", selector: "#a" }] },
      { edits: [{ kind: "hide", text: "" }] }, { edits: [{ kind: "style" }] }, { edits: [{ kind: "style", size: 9 }] },
      { edits: [{ kind: "style", width: "full" }] }, { edits: [{ kind: "style", css: "color:red" }] },
      { edits: [{ kind: "page" }] }, { edits: [{ kind: "page", theme: "neon" }] }, { edits: [{ kind: "page", reader: false }] },
      { edits: [{ kind: "page", reader: true }, { kind: "page", theme: "dark" }] },
      { edits: [{ kind: "grid", columns: "5" }] }, { edits: [{ kind: "grid" }] },
      { edits: [{ kind: "filter", words: [], mode: "hide" }] },
      { edits: [{ kind: "filter", words: ["a"], mode: "delete" }] },
      { edits: [{ kind: "filter", words: ["x".repeat(41)], mode: "hide" }] },
      { edits: [{ kind: "filter", words: Array.from({ length: 21 }, (_, i) => "w" + i), mode: "hide" }] },
      { edits: [{ kind: "note" }] }, { edits: [{ kind: "note", text: "x".repeat(321) }] },
      { edits: [{ kind: "hide" }, null] }, { edits: [{ kind: "hide" }, "hide"] }, { edits: [{ kind: 4 }] },
    ];
    for (const value of bad) {
      const result = readAiEdits(value);
      expect("reason" in result, JSON.stringify(value)).toBe(true);
    }
  });

  it("builds validated layout edits for a selection, a list and the whole page", () => {
    const suggestion = readAiEdits({ edits: [
      { kind: "hide" }, { kind: "style", size: 1 }, { kind: "grid", columns: "2" },
      { kind: "filter", words: ["ad"], mode: "hide" }, { kind: "note", text: "Hello" }, 
    ] });
    expect("edits" in suggestion).toBe(true);
    if (!("edits" in suggestion)) return;
    expect(aiEditsToLayoutEdits(suggestion.edits, target, list)).toEqual({ edits: [
      { kind: "hide", target }, { kind: "style", target, preset: { textSize: 1 } }, { kind: "grid", target: list, columns: 2 },
      { kind: "filter", target: list, keywords: ["ad"], mode: "hide" },
      { kind: "enhance", target, enhancement: { kind: "note", text: "Hello" } },
    ] });
    // Page-wide requests have no element to hide or filter.
    expect(aiEditsToLayoutEdits(suggestion.edits, null)).toEqual({ reason: expect.stringMatching(/select an element/i) });
    expect(aiEditsToLayoutEdits(suggestion.edits, target, null)).toEqual({ reason: expect.stringMatching(/select an element/i) });
    expect(aiEditsToLayoutEdits([{ kind: "page", theme: "dark" }, { kind: "headings" }], null)).toEqual({ edits: [
      { kind: "page", theme: "dark" }, { kind: "enhance", target: null, enhancement: { kind: "headings" } },
    ] });
  });
});

describe("sepia counter filter", () => {
  it("undoes the sepia tint so images and the toolbar keep their colors", () => {
    const product = multiplyMatrix(invertMatrix(sepiaMatrix())!, sepiaMatrix());
    for (let row = 0; row < 3; row++) for (let column = 0; column < 3; column++) {
      expect(product[row][column]).toBeCloseTo(row === column ? 1 : 0, 6);
    }
    const values = sepiaCounterValues().split(" ").map(Number);
    expect(values).toHaveLength(20);
    expect(values.every(Number.isFinite)).toBe(true);
  });
});

describe("the answer that travels to the page", () => {
  it("round-trips through the same checks", () => {
    const parsed = readAiEdits({ edits: [
      { kind: "style", size: 2, width: "narrow", spacing: "roomy" }, { kind: "page", reader: true, theme: "sepia" },
      { kind: "grid", columns: "3" }, { kind: "filter", words: ["ad"], mode: "dim" }, { kind: "note", text: "Hi" }, { kind: "hide" },
    ].slice(0, 5) });
    expect("edits" in parsed).toBe(true);
    if (!("edits" in parsed)) return;
    expect(readAiEdits({ edits: aiEditsToAnswer(parsed.edits) })).toEqual(parsed);
  });
});
