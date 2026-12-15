import { expect, it } from "vitest";
import { describeEdit } from "../../src/shared/edit-description";
import type { LayoutAnchor, LayoutEdit } from "../../src/shared/layout-authoring";

const a: LayoutAnchor = { tag: "div", signature: "x" };
const d = (edit: LayoutEdit) => describeEdit(edit, "Recent posts");

it("describes each kind of edit in plain words", () => {
  expect(d({ kind: "hide", target: a })).toBe("Hide ‘Recent posts’");
  expect(d({ kind: "collapse", target: a })).toBe("Collapse ‘Recent posts’");
  expect(d({ kind: "style", target: a, preset: { textSize: 2 } })).toBe("Text size +2 on ‘Recent posts’");
  expect(d({ kind: "style", target: a, preset: { textSize: -1, width: "narrow", spacing: "roomy" } }))
    .toBe("Text size -1, Width narrow, Spacing roomy on ‘Recent posts’");
  expect(d({ kind: "pin", target: a, side: "left" })).toBe("Pin ‘Recent posts’ to the left side");
  expect(d({ kind: "grid", target: a, columns: "auto" })).toContain("automatic columns");
  expect(d({ kind: "filter", target: a, keywords: ["ad", "promo"], mode: "dim" })).toBe("Dim items containing “ad, promo” in ‘Recent posts’");
  expect(d({ kind: "text", target: a, text: "x" })).toBe("Replace the text of ‘Recent posts’");
  expect(d({ kind: "enhance", target: null, enhancement: { kind: "headings" } })).toBe("Add a heading index");
  expect(d({ kind: "enhance", target: null, enhancement: { kind: "note", text: "x".repeat(60) } })).toContain("…”");
  expect(d({ kind: "page", reader: true, theme: "dark" })).toBe("Page: reader view and dark theme");
  expect(d({ kind: "move", source: a, peer: a, side: "before" })).toContain("earlier");
  expect(d({ kind: "relocate", source: a, container: a, index: 1 })).toContain("another section");
  expect(d({ kind: "geometry", target: a, delta: { x: 1, y: 1, width: 0, height: 0 } })).toContain("Resize");
});

it("summarizes a whole layout without personal text", async () => {
  const { summarizeLayout } = await import("../../src/shared/edit-description");
  expect(summarizeLayout([])).toBe("No changes yet.");
  expect(summarizeLayout([
    { kind: "hide", target: a }, { kind: "hide", target: a }, { kind: "move", source: a, peer: a, side: "before" },
    { kind: "filter", target: a, keywords: ["secret"], mode: "hide" },
    { kind: "enhance", target: null, enhancement: { kind: "note", text: "private note" } },
    { kind: "page", theme: "dark" },
  ])).toBe("Hides 2 blocks, moves 1 block, filters 1 list, adds 1 note, uses the dark theme.");
});
