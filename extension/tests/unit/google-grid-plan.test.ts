import { describe, expect, it } from "vitest";
import { LEGACY_COLUMN_PLAN, nativeStartLine, planColumns } from "../../src/content/adapters/google-grid-plan";

describe("planColumns", () => {
  it("derives lines from the five-track grid Google serves now", () => {
    // margin | results | gutter | rail | margin, as measured on a live results page;
    // the rail starts right after results so its own divider padding does not double the gutter.
    const plan = planColumns([225.5, 708, 76, 428, 225.5], 2, 0);
    expect(plan).toMatchObject({ results: "2", rail: "3 / -1", source: "derived" });
    expect(plan!.railPx).toBeCloseTo(729.5);
  });

  it("keeps the fine-grained grid placement when the grid has that many tracks", () => {
    const tracks = [200, ...Array.from({ length: 18 }, () => 40), 200];
    expect(planColumns(tracks, 2, 0)).toMatchObject({ results: "2 / span 12", rail: "14 / -1", source: "legacy" });
  });

  it("keeps the established placement when the template is unresolved", () => {
    expect(planColumns(null, null)).toBe(LEGACY_COLUMN_PLAN);
  });

  it("widens the results across tracks until they are readable", () => {
    expect(planColumns([100, 400, 300, 40, 400, 100], 2, 0)).toMatchObject({ results: "2 / 4", rail: "4 / -1" });
  });

  it("adds the column gap when it measures the results and the rail", () => {
    const plan = planColumns([100, 330, 330, 40, 400, 100], 2, 10);
    expect(plan).toMatchObject({ results: "2 / 4", rail: "4 / -1" });
    expect(plan!.railPx).toBe(40 + 10 + 400 + 10 + 100);
  });

  it("follows a different native start line", () => {
    expect(planColumns([50, 50, 700, 60, 300, 50], 3, 0)).toMatchObject({ results: "3", rail: "4 / -1" });
  });

  it("falls back to the second track when the native start is unusable", () => {
    expect(planColumns([225, 708, 76, 428, 225], null, 0)).toMatchObject({ results: "2", rail: "3 / -1" });
  });

  it("returns no plan when the grid cannot hold readable results", () => {
    expect(planColumns([100, 300, 40, 300, 100], 2, 0)).toBeNull();
    expect(planColumns([300, 300], 2, 0)).toBeNull();
  });
});

describe("nativeStartLine", () => {
  it("reads a numeric line and ignores everything else", () => {
    expect(nativeStartLine("2")).toBe(2);
    expect(nativeStartLine("auto")).toBeNull();
    expect(nativeStartLine("span 3")).toBeNull();
  });
});
