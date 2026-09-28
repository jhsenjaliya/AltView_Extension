import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { invalidateContentMap } from "../../src/content/content-map";
import { decidePlacement } from "../../src/content/placement-engine";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import type {
  PageStyleProfile,
  ViewportSnapshot,
  WhitespaceCandidate,
} from "../../src/shared/types";

const CONFIDENT_PAGE_STYLE: PageStyleProfile = {
  card: null,
  cardConfidence: 0,
  typography: {
    fontFamily: "system-ui, sans-serif",
    fontSize: 16,
    color: "rgb(15, 23, 42)",
    textAlign: "start",
  },
  typographyConfidence: 1,
};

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
    expect((result.panelHeight ?? 0) >= 560).toBe(true);
    expect((result.panelHeight ?? 0) > (result.panelWidth ?? 0) * 2).toBe(true);
    // The rail expands vertically but never past the configured 50% of its whitespace.
    const availableArea = (rail.width - 16) * (rail.height - 16);
    expect((result.panelWidth ?? 0) * (result.panelHeight ?? 0)).toBeLessThanOrEqual(
      availableArea * 0.5,
    );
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

  it("scales an oversized dominant card into the occupancy budget, keeping its shape", () => {
    const candidate = makeCandidate({ x: 1000, y: 40, width: 420, height: 500 });
    const snapshot: ViewportSnapshot = {
      ...makeSnapshot([candidate]),
      dominantCard: { width: 380, height: 300, count: 5, aspectRatio: 300 / 380 },
    };

    const result = decidePlacement(snapshot, [candidate], DEFAULT_PREFERENCES);

    expect(result.mode).toBe("panel");
    const width = result.panelWidth ?? 0;
    const height = result.panelHeight ?? 0;
    const budget = (candidate.width - 16) * (candidate.height - 16) * 0.5;
    expect(width * height).toBeLessThanOrEqual(budget);
    expect(width).toBeLessThan(380);
    expect(Math.abs(height / width - 300 / 380)).toBeLessThan(0.01);
  });

  it("does not let a dominant card squeeze into the breathing space beside content", () => {
    const candidate = makeCandidate({ x: 1000, y: 40, width: 420, height: 500 });
    const snapshot: ViewportSnapshot = {
      ...makeSnapshot([candidate]),
      dominantCard: { width: 360, height: 200, count: 5, aspectRatio: 200 / 360 },
    };

    const result = decidePlacement(snapshot, [candidate], DEFAULT_PREFERENCES);

    expect(result.mode).toBe("panel");
    // The content sits left of a right-side rail; the box keeps at least 48px from it.
    expect((result.panelX ?? 0) - candidate.x).toBeGreaterThanOrEqual(48);
    expect((result.panelX ?? 0) + (result.panelWidth ?? 0)).toBeLessThanOrEqual(
      candidate.x + candidate.width,
    );
  });

  it("continues the page's card grid: next column, same gutter, same row", () => {
    const members = [40, 424].flatMap((x) =>
      [84, 304, 524].map((y) => ({ x, y, width: 360, height: 200 })),
    );
    const candidate = makeCandidate({ x: 800, y: 64, width: 600, height: 800 });
    const snapshot: ViewportSnapshot = {
      ...makeSnapshot([candidate]),
      dominantCard: { width: 360, height: 200, count: 6, aspectRatio: 200 / 360, members },
    };

    const result = decidePlacement(snapshot, [candidate], DEFAULT_PREFERENCES);

    expect(result.mode).toBe("panel");
    expect(result.panelX).toBe(424 + 360 + 24);
    expect(result.panelY).toBe(84);
    expect(result.panelWidth).toBe(360);
    expect(result.panelHeight).toBe(200);
  });

  it("stays hidden with LOW_CONFIDENCE when the page shows no style to match", () => {
    const candidate = makeCandidate({});
    const snapshot: ViewportSnapshot = {
      ...makeSnapshot([candidate]),
      pageStyle: { card: null, cardConfidence: 0, typography: null, typographyConfidence: 0 },
    };

    const result = decidePlacement(snapshot, [candidate], DEFAULT_PREFERENCES);

    expect(result.mode).toBe("hidden");
    expect(result.reasonCode).toBe("LOW_CONFIDENCE");
  });

  describe("on a real surface", () => {
    beforeEach(() => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
      invalidateContentMap();
    });

    afterEach(() => {
      delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
      document.body.innerHTML = "";
      invalidateContentMap();
    });

    function surfaceElement(color: string): HTMLElement {
      const element = document.createElement("div");
      element.style.backgroundColor = color;
      document.body.appendChild(element);
      return element;
    }

    it("refuses whitespace whose background is split between two surfaces", () => {
      const white = surfaceElement("rgb(255, 255, 255)");
      const grey = surfaceElement("rgb(226, 232, 240)");
      Object.defineProperty(document, "elementsFromPoint", {
        configurable: true,
        value: (x: number, y: number) => [(Math.floor(x / 40) + Math.floor(y / 40)) % 2 ? white : grey],
      });
      const candidate = makeCandidate({});
      const snapshot: ViewportSnapshot = {
        ...makeSnapshot([candidate]),
        pageStyle: CONFIDENT_PAGE_STYLE,
      };

      const result = decidePlacement(snapshot, [candidate], DEFAULT_PREFERENCES);

      expect(result.mode).toBe("hidden");
      expect(result.reasonCode).toBe("LOW_CONFIDENCE");
    });

    it("places on one uniform surface and reports why it is a confident fit", () => {
      const plain = surfaceElement("rgb(241, 245, 249)");
      Object.defineProperty(document, "elementsFromPoint", {
        configurable: true,
        value: () => [plain],
      });
      const candidate = makeCandidate({});
      const snapshot: ViewportSnapshot = {
        ...makeSnapshot([candidate]),
        pageStyle: CONFIDENT_PAGE_STYLE,
      };

      const result = decidePlacement(snapshot, [candidate], DEFAULT_PREFERENCES);

      expect(result.mode).toBe("panel");
      expect(result.fit?.ok).toBe(true);
      expect(result.fit?.surfaceUniformity).toBe(1);
      expect(result.fit?.surfaceColor).toBe("rgb(241, 245, 249)");
      expect(result.fit?.styleMatch).toBe(1);
    });
  });
});
