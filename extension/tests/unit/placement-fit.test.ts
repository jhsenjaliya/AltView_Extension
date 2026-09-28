import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { invalidateContentMap } from "../../src/content/content-map";
import { evaluatePlacementFit, requiredClearancePx } from "../../src/content/placement-fit";
import { MIN_CONTENT_CLEARANCE_PX } from "../../src/shared/constants";

function addTextLine(left: number, top: number, width: number, height: number): void {
  const line = document.createElement("p");
  line.textContent = "A line of page text";
  Object.defineProperty(line, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      x: left,
      y: top,
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      toJSON: () => ({}),
    }),
  });
  document.body.appendChild(line);
}

describe("evaluatePlacementFit", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value(this: Range) {
        const parent = this.startContainer.parentElement as Element;
        return [parent.getBoundingClientRect()];
      },
    });
    invalidateContentMap();
  });

  afterEach(() => {
    delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
    document.body.innerHTML = "";
    invalidateContentMap();
  });

  it("rejects a box that touches page text", () => {
    addTextLine(1000, 300, 300, 18);

    const fit = evaluatePlacementFit({ x: 1100, y: 200, width: 200, height: 110 }, 16, undefined);

    expect(fit.ok).toBe(false);
    expect(fit.reason).toBe("overlap");
  });

  it("rejects a box that is clear but closer to content than the required clearance", () => {
    addTextLine(1000, 300, 300, 18);

    const fit = evaluatePlacementFit({ x: 1100, y: 128, width: 200, height: 162 }, 16, undefined);

    expect(fit.ok).toBe(false);
    expect(fit.reason).toBe("clearance");
    expect(fit.clearancePx).toBe(10);
  });

  it("accepts a box that keeps its clearance and reports the measured gap", () => {
    addTextLine(1000, 300, 300, 18);

    const fit = evaluatePlacementFit({ x: 1100, y: 100, width: 200, height: 176 }, 16, undefined);

    expect(fit.ok).toBe(true);
    expect(fit.clearancePx).toBe(24);
    expect(fit.confidence).toBe(1);
  });

  it("derives clearance from the padding setting, never below the minimum", () => {
    const region = { x: 0, y: 0, width: 400, height: 800 };

    expect(requiredClearancePx(region, 0)).toBe(MIN_CONTENT_CLEARANCE_PX);
    expect(requiredClearancePx(region, 0.05)).toBe(20);
    expect(requiredClearancePx(region, 0.2)).toBe(80);
  });
});
