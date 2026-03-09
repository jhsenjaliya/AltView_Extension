import { describe, it, expect, vi } from "vitest";
import {
  resolveLayoutRect,
  checkLayoutCompatibility,
  type LayoutGeometry,
} from "../../src/content/manual-layout";
import { MIN_VISIBLE_EDGE_PX, LAYOUT_SHRINK_TOLERANCE } from "../../src/shared/constants";

// Helper to build a minimal LayoutGeometry
function makeLayout(overrides: Partial<LayoutGeometry> = {}): LayoutGeometry {
  return {
    width: 300,
    height: 200,
    panelXPercent: 10,
    panelYPercent: 10,
    horizontalAnchor: "left",
    verticalAnchor: "top",
    ...overrides,
  };
}

const alwaysClear = () => true;
const neverClear = () => false;

describe("resolveLayoutRect", () => {
  it("left/top anchor: x and y are percent of viewport", () => {
    const layout = makeLayout({ panelXPercent: 20, panelYPercent: 30, width: 300, height: 200 });
    const rect = resolveLayoutRect(layout, 1000, 800);
    expect(rect.x).toBe(200); // 20% of 1000
    expect(rect.y).toBe(240); // 30% of 800
    expect(rect.width).toBe(300);
    expect(rect.height).toBe(200);
  });

  it("right anchor: x is percent of viewport minus panel width", () => {
    const layout = makeLayout({
      panelXPercent: 80,
      panelYPercent: 10,
      width: 300,
      height: 200,
      horizontalAnchor: "right",
    });
    const rect = resolveLayoutRect(layout, 1000, 800);
    // x = 80% of 1000 - 300 = 800 - 300 = 500
    expect(rect.x).toBe(500);
  });

  it("bottom anchor: y is percent of viewport minus panel height", () => {
    const layout = makeLayout({
      panelXPercent: 10,
      panelYPercent: 90,
      width: 300,
      height: 200,
      verticalAnchor: "bottom",
    });
    const rect = resolveLayoutRect(layout, 1000, 800);
    // y = 90% of 800 - 200 = 720 - 200 = 520
    expect(rect.y).toBe(520);
  });
});

describe("checkLayoutCompatibility", () => {
  it("layout that fits exactly within viewport returns compatible: true", () => {
    // Panel 300x200, viewport 1000x800 → no shrinkage needed
    const layout = makeLayout({ width: 300, height: 200, panelXPercent: 10, panelYPercent: 10 });
    const result = checkLayoutCompatibility(layout, 1000, 800, alwaysClear);
    expect(result.compatible).toBe(true);
    expect(result.adjustedWidth).toBeUndefined();
    expect(result.adjustedHeight).toBeUndefined();
  });

  it("layout needing <= 20% width shrink returns compatible with adjustedWidth", () => {
    // maxWidth = viewportWidth - 50. Panel width slightly over max but within 20% tolerance.
    // viewport 400, maxWidth = 350, panel width = 400 (shrink = 50/400 = 12.5% <= 20%)
    const layout = makeLayout({ width: 400, height: 200, panelXPercent: 0, panelYPercent: 0 });
    const result = checkLayoutCompatibility(layout, 400, 800, alwaysClear);
    expect(result.compatible).toBe(true);
    // adjustedWidth should be maxWidth = 350
    expect(result.adjustedWidth).toBe(350);
    expect(result.adjustedHeight).toBeUndefined();
  });

  it("layout needing > 20% width shrink returns compatible: false", () => {
    // viewport 400, maxWidth = 350. Panel width = 500 → shrink = 150/500 = 30% > 20%
    const layout = makeLayout({ width: 500, height: 200, panelXPercent: 0, panelYPercent: 0 });
    const result = checkLayoutCompatibility(layout, 400, 800, alwaysClear);
    expect(result.compatible).toBe(false);
  });

  it("layout needing > 20% height shrink returns compatible: false", () => {
    // viewport height 300, maxHeight = 250. Panel height = 500 → shrink = 250/500 = 50% > 20%
    const layout = makeLayout({ width: 200, height: 500, panelXPercent: 0, panelYPercent: 0 });
    const result = checkLayoutCompatibility(layout, 1000, 300, alwaysClear);
    expect(result.compatible).toBe(false);
  });

  it("returns compatible: false when panelRectIsClear returns false", () => {
    const layout = makeLayout({ width: 300, height: 200, panelXPercent: 10, panelYPercent: 10 });
    const result = checkLayoutCompatibility(layout, 1000, 800, neverClear);
    expect(result.compatible).toBe(false);
  });

  it("panel at viewport right edge is clamped to MIN_VISIBLE_EDGE_PX visible", () => {
    // panelXPercent = 100 would put panel at x=1000. It should be clamped to viewportWidth - MIN_VISIBLE_EDGE_PX = 950
    const capturedRects: Array<{ x: number; y: number; width: number; height: number }> = [];
    const layout = makeLayout({ width: 300, height: 200, panelXPercent: 100, panelYPercent: 10 });
    checkLayoutCompatibility(layout, 1000, 800, (rect) => {
      capturedRects.push({ ...rect });
      return true;
    });
    expect(capturedRects[0].x).toBeLessThanOrEqual(1000 - MIN_VISIBLE_EDGE_PX);
  });

  it("panel at viewport bottom edge is clamped to MIN_VISIBLE_EDGE_PX visible", () => {
    const capturedRects: Array<{ x: number; y: number; width: number; height: number }> = [];
    const layout = makeLayout({ width: 300, height: 200, panelXPercent: 10, panelYPercent: 100 });
    checkLayoutCompatibility(layout, 1000, 800, (rect) => {
      capturedRects.push({ ...rect });
      return true;
    });
    expect(capturedRects[0].y).toBeLessThanOrEqual(800 - MIN_VISIBLE_EDGE_PX);
  });

  it("very small viewport makes layout incompatible due to excessive shrinkage", () => {
    // viewport 100x100, panel 300x200 → shrink far exceeds 20%
    const layout = makeLayout({ width: 300, height: 200 });
    const result = checkLayoutCompatibility(layout, 100, 100, alwaysClear);
    expect(result.compatible).toBe(false);
  });

  it("viewport resize that invalidates a previously compatible layout", () => {
    const layout = makeLayout({ width: 300, height: 200, panelXPercent: 10, panelYPercent: 10 });

    // First check at large viewport → compatible
    const firstResult = checkLayoutCompatibility(layout, 1000, 800, alwaysClear);
    expect(firstResult.compatible).toBe(true);

    // Shrink viewport drastically → incompatible (panel is 300 wide, viewport 200 wide → shrink 50% > 20%)
    const secondResult = checkLayoutCompatibility(layout, 200, 800, alwaysClear);
    expect(secondResult.compatible).toBe(false);
  });

  it("panelRectIsClear is called with clamped rect coordinates", () => {
    const panelRectIsClear = vi.fn().mockReturnValue(true);
    const layout = makeLayout({
      width: 300,
      height: 200,
      panelXPercent: 0,
      panelYPercent: 0,
      horizontalAnchor: "left",
      verticalAnchor: "top",
    });
    checkLayoutCompatibility(layout, 1000, 800, panelRectIsClear);
    expect(panelRectIsClear).toHaveBeenCalledOnce();
    const calledRect = panelRectIsClear.mock.calls[0][0];
    // x=0 is fine (not negative here)
    expect(calledRect.x).toBeGreaterThanOrEqual(-300 + MIN_VISIBLE_EDGE_PX);
    expect(calledRect.y).toBeGreaterThanOrEqual(-200 + MIN_VISIBLE_EDGE_PX);
  });
});
