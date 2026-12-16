import { describe, expect, it } from "vitest";
import {
  DETECT_HARD, DETECT_MATCH, readBaseline, readFingerprint, similarity, type ElementFingerprint,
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
