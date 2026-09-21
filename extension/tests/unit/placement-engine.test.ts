import { describe, expect, it } from "vitest";
import { decidePlacement } from "../../src/content/placement-engine";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import type { ViewportSnapshot, WhitespaceCandidate } from "../../src/shared/types";

function makeSnapshot(candidateRects: WhitespaceCandidate[]): ViewportSnapshot {
  return {
    timestamp: new Date().toISOString(),
    viewportWidth: 1440,
    viewportHeight: 900,
    whitespaceRatio: 0.4,
    candidateRects,
  };
}

function makeCandidate(overrides: Partial<WhitespaceCandidate>): WhitespaceCandidate {
  return {
    id: "c1",
    x: 1040,
    y: 20,
    width: 380,
    height: 780,
    area: 296400,
    edgeAffinity: "right",
    overlapRiskScore: 0.15,
    stabilityScore: 0.7,
    finalScore: 0.82,
    ...overrides,
  };
}

describe("decidePlacement", () => {
  it("selects panel mode when candidate is large and low-risk", () => {
    const candidate = makeCandidate({});
    const snapshot = makeSnapshot([candidate]);

    const result = decidePlacement(snapshot, [candidate], DEFAULT_PREFERENCES);

    expect(result.mode).toBe("panel");
    expect(result.reasonCode).toBe("SUCCESS");
    expect((result.panelWidth ?? 0) > 0).toBe(true);
    expect((result.panelHeight ?? 0) > 0).toBe(true);
    expect((result.panelWidth ?? 0) >= 180).toBe(true);
    expect((result.panelHeight ?? 0) >= 160).toBe(true);
    expect(result.selectedCandidateId).toBe(candidate.id);
  });

  it("returns hidden when no verified compact rectangle can fit", () => {
    const candidate = makeCandidate({
      width: 150,
      height: 360,
      finalScore: 0.6,
    });
    const snapshot = makeSnapshot([candidate]);

    const result = decidePlacement(snapshot, [candidate], DEFAULT_PREFERENCES);

    expect(result.mode).toBe("hidden");
    expect(result.reasonCode).toBe("NO_SPACE");
  });

  it("uses flexible panel mode for medium whitespace when strict minimum is too high", () => {
    const mediumCandidate = makeCandidate({
      id: "medium",
      x: 1180,
      width: 320,
      height: 520,
      area: 166400,
      finalScore: 0.6,
    });
    const snapshot = makeSnapshot([mediumCandidate]);

    const result = decidePlacement(snapshot, [mediumCandidate], {
      ...DEFAULT_PREFERENCES,
      minWhitespaceWidthPx: 320,
      minWhitespaceHeightPx: 260,
    });

    expect(result.mode).toBe("panel");
    expect(result.selectedCandidateId).toBe("medium");
    expect((result.panelWidth ?? 0) >= 180).toBe(true);
  });

  it("returns hidden when preferences disable the extension", () => {
    const candidate = makeCandidate({});
    const snapshot = makeSnapshot([candidate]);

    const result = decidePlacement(snapshot, [candidate], {
      ...DEFAULT_PREFERENCES,
      enabled: false,
    });

    expect(result.mode).toBe("hidden");
    expect(result.reasonCode).toBe("PERMISSION_DISABLED");
  });

  it("uses final rectangle clearance instead of a heuristic risk cutoff", () => {
    const risky = makeCandidate({ overlapRiskScore: 0.95 });
    const snapshot = makeSnapshot([risky]);

    const result = decidePlacement(snapshot, [risky], DEFAULT_PREFERENCES);

    expect(result.mode).toBe("panel");
  });

  it("picks the largest usable whitespace candidate for panel mode", () => {
    const small = makeCandidate({
      id: "small",
      x: 960,
      width: 340,
      height: 420,
      area: 142800,
      finalScore: 0.7,
    });
    const large = makeCandidate({
      id: "large",
      x: 1000,
      width: 410,
      height: 700,
      area: 287000,
      finalScore: 0.68,
    });
    const snapshot = makeSnapshot([small, large]);

    const result = decidePlacement(snapshot, [small, large], DEFAULT_PREFERENCES);
    expect(result.mode).toBe("panel");
    expect(result.selectedCandidateId).toBe("large");
  });

  it("sizes panel by usage ratio (about 50% by default) when whitespace is ample", () => {
    const candidate = makeCandidate({
      width: 500,
      height: 700,
      area: 350000,
    });
    const snapshot = makeSnapshot([candidate]);

    const result = decidePlacement(snapshot, [candidate], {
      ...DEFAULT_PREFERENCES,
      panelOccupancyPercent: 50,
      whitespacePaddingPercent: 5,
    });

    expect(result.mode).toBe("panel");
    expect((result.panelWidth ?? 0) >= 220).toBe(true);
    expect((result.panelHeight ?? 0) >= 300).toBe(true);
  });

  it("treats padding as clearance without reducing the occupancy target", () => {
    const candidate = makeCandidate({
      width: 500,
      height: 700,
      area: 350000,
    });
    const snapshot = makeSnapshot([candidate]);

    const lowPadding = decidePlacement(snapshot, [candidate], {
      ...DEFAULT_PREFERENCES,
      whitespacePaddingPercent: 2,
    });
    const highPadding = decidePlacement(snapshot, [candidate], {
      ...DEFAULT_PREFERENCES,
      whitespacePaddingPercent: 20,
    });

    expect(lowPadding.mode).toBe("panel");
    expect(highPadding.mode).toBe("panel");
    const lowArea = (lowPadding.panelWidth ?? 0) * (lowPadding.panelHeight ?? 0);
    const highArea = (highPadding.panelWidth ?? 0) * (highPadding.panelHeight ?? 0);
    expect(Math.abs(highArea - lowArea) / lowArea).toBeLessThan(0.02);
  });

  it("expands fragmented vertical whitespace into a larger stable panel region", () => {
    const upper = makeCandidate({
      id: "upper",
      x: 1040,
      y: 40,
      width: 420,
      height: 230,
      area: 96600,
      finalScore: 0.7,
    });
    const lower = makeCandidate({
      id: "lower",
      x: 1042,
      y: 286,
      width: 418,
      height: 260,
      area: 108680,
      finalScore: 0.69,
    });
    const snapshot = makeSnapshot([upper, lower]);

    const result = decidePlacement(snapshot, [upper, lower], DEFAULT_PREFERENCES);
    expect(result.mode).toBe("panel");
    expect((result.panelHeight ?? 0) >= 220).toBe(true);
  });

  it("uses a tall vertical rail panel for narrow but deep side whitespace", () => {
    const rail = makeCandidate({
      id: "rail",
      x: 1160,
      y: 36,
      width: 300,
      height: 780,
      area: 234000,
      finalScore: 0.74,
      overlapRiskScore: 0.24,
    });
    const snapshot = makeSnapshot([rail]);

    const result = decidePlacement(snapshot, [rail], {
      ...DEFAULT_PREFERENCES,
      panelOccupancyPercent: 50,
    });

    expect(result.mode).toBe("panel");
    expect((result.panelHeight ?? 0) >= 700).toBe(true);
    expect((result.panelHeight ?? 0) > (result.panelWidth ?? 0) * 2).toBe(true);
  });

  it("returns hidden when no safe whitespace candidate exists", () => {
    const snapshot = makeSnapshot([]);

    const result = decidePlacement(snapshot, [], DEFAULT_PREFERENCES);

    expect(result.mode).toBe("hidden");
    expect(result.reasonCode).toBe("NO_SPACE");
  });

  it("snaps to dominant card dimensions when whitespace permits", () => {
    const candidate = makeCandidate({
      x: 900,
      y: 40,
      width: 500,
      height: 600,
    });
    const snapshot: ViewportSnapshot = {
      ...makeSnapshot([candidate]),
      dominantCard: {
        width: 360,
        height: 202,
        count: 6,
        aspectRatio: 360 / 202,
      },
    };

    const result = decidePlacement(snapshot, [candidate], DEFAULT_PREFERENCES);
    expect(result.mode).toBe("panel");
    expect(result.panelWidth).toBe(360);
    expect(result.panelHeight).toBe(202);
  });
});
