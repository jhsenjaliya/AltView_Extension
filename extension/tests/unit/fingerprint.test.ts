import { describe, expect, it } from "vitest";
import {
  DETECT_HARD, DETECT_MATCH, labelScore, readBaseline, readFingerprint, similarity, type ElementFingerprint,
} from "../../src/shared/fingerprint";

const base: ElementFingerprint = {
  tag: "div", role: "main", landmark: { tag: "main", role: null, id: "content" },
  label: "Web results", stableId: "rso", classes: ["dURPMd"], parent: { tag: "div", id: "search" },
  siblings: { count: 1, index: 0 },
};

describe("similarity", () => {
  it("scores an identical fingerprint 1 in both modes", () => {
    expect(similarity(base, base, "detect")).toBe(1);
    const shaped = { ...base, shape: { links: 9, images: 1, headings: 9, items: 0 } };
    expect(similarity(shaped, { ...shaped }, "repair")).toBe(1);
  });

  it("stays a match when only classes change", () => {
    expect(similarity(base, { ...base, classes: ["x1", "x2"] }, "detect")).toBeGreaterThanOrEqual(DETECT_MATCH);
  });

  it("is soft drift when the id is gone but label, role and landmark hold", () => {
    const s = similarity(base, { ...base, stableId: null, classes: [] }, "detect");
    expect(s).toBeGreaterThanOrEqual(DETECT_HARD);
    expect(s).toBeLessThan(DETECT_MATCH);
  });

  it("is hard drift for a different element", () => {
    const other = { ...base, tag: "section", role: null, label: "People also ask", stableId: null, classes: [], landmark: null };
    expect(similarity(base, other, "detect")).toBeLessThan(DETECT_HARD);
  });

  it("ignores box and shape in detect mode", () => {
    const a = { ...base, box: { left: 0.1, width: 0.4, top: 200, height: "l" as const } };
    const b = { ...base, box: { left: 0.6, width: 0.2, top: 2200, height: "s" as const } };
    expect(similarity(a, b, "detect")).toBe(1);
  });

  it("uses box and shape in repair mode", () => {
    const a = { ...base, box: { left: 0.1, width: 0.4, top: 200, height: "l" as const }, shape: { links: 9, images: 1, headings: 9, items: 0 } };
    const b = { ...base, box: { left: 0.6, width: 0.2, top: 2200, height: "s" as const }, shape: { links: 0, images: 9, headings: 0, items: 30 } };
    expect(similarity(a, b, "repair")).toBeLessThan(similarity(a, a, "repair"));
  });

  it("compares non-English labels case- and whitespace-insensitively", () => {
    expect(similarity({ ...base, label: "Résultats  Web" }, { ...base, label: "résultats web" }, "detect")).toBe(1);
    expect(similarity({ ...base, label: "ウェブ検索結果" }, { ...base, label: "ウェブ検索結果" }, "detect")).toBe(1);
  });

  it("scores a field present on only one side as a miss", () => {
    expect(similarity(base, { ...base, stableId: null }, "detect")).toBeLessThan(1);
    expect(similarity({ ...base, stableId: null }, { ...base, stableId: null }, "detect")).toBe(1);
  });
});

describe("label comparison", () => {
  it("does not treat two different symbol-only labels as equal", () => {
    expect(labelScore("🔍", "🏠")).toBe(0);
    expect(labelScore("🔍", "🔍")).toBe(1);
  });

  it("scores CJK labels with partial overlap high instead of all-or-nothing", () => {
    expect(labelScore("ウェブ検索結果", "ウェブ検索結果 約100件")).toBeGreaterThan(0.6);
    expect(labelScore("ウェブ検索結果", "画像検索結果")).toBeLessThan(labelScore("ウェブ検索結果", "ウェブ検索結果 約100件"));
    expect(labelScore("ウェブ検索結果", "ニュース")).toBeLessThan(0.2);
  });

  it("keeps combining marks inside a word", () => {
    // Without marks, "नमस्ते" would split into fragments and the shared word would not count once.
    expect(labelScore("नमस्ते दुनिया", "नमस्ते घर")).toBeCloseTo(1 / 3, 5);
  });
});

describe("siblings tolerance", () => {
  const item: ElementFingerprint = {
    tag: "article", role: null, landmark: null, label: "", stableId: null, classes: ["card"],
    parent: { tag: "div", id: null }, siblings: { count: 20, index: 5 },
  };

  it("keeps a feed item a match when its position shifts by one", () => {
    expect(similarity(item, { ...item, siblings: { count: 21, index: 6 } }, "detect")).toBeGreaterThanOrEqual(DETECT_MATCH);
  });

  it("is hard drift when the tag and the parent tag both change", () => {
    const moved = { ...item, tag: "li", parent: { tag: "ul", id: null } };
    expect(similarity(item, moved, "detect")).toBeLessThan(DETECT_HARD);
  });
});

describe("score bounds", () => {
  it("stays within 0..1 when the current side holds out-of-range numbers", () => {
    const saved = { ...base, shape: { links: 1, images: 1, headings: 1, items: 1 }, box: { left: 0.1, width: 0.4, top: 200, height: "m" as const } };
    const current = {
      ...base, siblings: { count: -5, index: -5 },
      shape: { links: -50, images: -50, headings: -50, items: -50 },
      box: { left: 0.1, width: 0.4, top: -1000, height: "m" as const },
    };
    for (const mode of ["detect", "repair"] as const) {
      const score = similarity(saved, current, mode);
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(1);
    }
    expect(similarity({ ...saved, box: { ...saved.box, top: 0 } }, { ...current, shape: saved.shape, box: { ...current.box, top: -3 } }, "repair"))
      .toBeGreaterThanOrEqual(0);
  });
});

describe("readFingerprint", () => {
  it("reads valid fingerprints and drops malformed ones", () => {
    expect(readFingerprint(base)).toEqual(base);
    const bad = [
      null, "x", { ...base, tag: 3 }, { ...base, label: "x".repeat(81) }, { ...base, classes: ["a", "b", "c", "d", "e", "f"] },
      { ...base, box: { left: "0", width: 1, top: 0, height: "m" } },
      { ...base, shape: { links: 51, images: 0, headings: 0, items: 0 } },
      { ...base, parent: null }, { ...base, siblings: { count: -1, index: 0 } }, { ...base, landmark: { tag: 1, role: null, id: null } },
    ];
    for (const value of bad) expect(readFingerprint(value), JSON.stringify(value)).toBeNull();
  });

  it("keeps optional shape and box when valid", () => {
    const full = { ...base, shape: { links: 9, images: 1, headings: 9, items: 0 }, box: { left: 0.1, width: 0.4, top: 200, height: "xl" as const } };
    expect(readFingerprint(full)).toEqual(full);
  });
});

describe("readBaseline", () => {
  it("caps the baseline outline at 40 nodes", () => {
    const outline = Array.from({ length: 41 }, () => ({ tag: "h2", role: null, label: "x" }));
    expect(readBaseline({ kind: "search", viewportWidth: 1665, outline })).toBeNull();
    expect(readBaseline({ kind: "search", viewportWidth: 1665, outline: outline.slice(0, 40) })?.outline).toHaveLength(40);
  });

  it("rejects an unknown kind or a bad width", () => {
    expect(readBaseline({ kind: "nope", viewportWidth: 1665, outline: [] })).toBeNull();
    expect(readBaseline({ kind: "feed", viewportWidth: "wide", outline: [] })).toBeNull();
    expect(readBaseline(null)).toBeNull();
  });
});
