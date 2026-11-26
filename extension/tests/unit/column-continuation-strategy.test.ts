import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { invalidateContentMap } from "../../src/content/content-map";
import { decidePlacement } from "../../src/content/placement-engine";
import { ColumnContinuationStrategy } from "../../src/content/placement-strategies/column-continuation-strategy";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import type { ViewportSnapshot } from "../../src/shared/types";

describe("ColumnContinuationStrategy", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
    Object.defineProperty(window, "scrollX", { configurable: true, value: 0 });
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    document.body.innerHTML = "";
    invalidateContentMap();
  });

  afterEach(() => {
    delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
    document.body.innerHTML = "";
    invalidateContentMap();
  });

  function createMockCard(x: number, y: number, width: number, height: number): HTMLElement {
    const card = document.createElement("div");
    card.className = "card";
    card.style.position = "absolute";
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
    card.style.width = `${width}px`;
    card.style.height = `${height}px`;
    card.style.backgroundColor = "rgb(255, 255, 255)";
    card.style.borderRadius = "8px";
    document.body.appendChild(card);

    card.getBoundingClientRect = () =>
      ({
        left: x,
        top: y - window.scrollY,
        right: x + width,
        bottom: y - window.scrollY + height,
        width,
        height,
        x,
        y: y - window.scrollY,
        toJSON: () => {},
      }) as DOMRect;

    return card;
  }

  it("detects two vertical cards on the right side and finds the column geometry", () => {
    // Two vertical cards on the right rail (like Google Search: x=850, width=360)
    // Card 1: top=120, height=280 (bottom=400)
    // Card 2: top=420, height=300 (bottom=720)
    createMockCard(850, 120, 360, 280);
    createMockCard(850, 420, 360, 300);

    const strategy = new ColumnContinuationStrategy();
    const group = strategy.findDominantColumn(document);

    expect(group).not.toBeNull();
    expect(group?.x).toBe(850);
    expect(group?.width).toBe(360);
    expect(group?.bottomDocY).toBe(720);
    expect(group?.cards.length).toBe(2);
  });

  it("keeps card x in viewport coordinates when the page is scrolled sideways", () => {
    // getBoundingClientRect already reports viewport x; scrollX must not be added to it.
    Object.defineProperty(window, "scrollX", { configurable: true, value: 120 });
    createMockCard(850, 120, 360, 280);
    createMockCard(850, 420, 360, 300);
    // The same element also matches a second selector; it must count once.
    document.body.lastElementChild?.classList.add("feed-card");

    const group = new ColumnContinuationStrategy().findDominantColumn(document);
    expect(group?.x).toBe(850);
    expect(group?.cards.length).toBe(2);
  });

  it("places an exact matching rectangle below the cards where whitespace is available", () => {
    // 2 vertical cards on right side ending at y=700
    createMockCard(850, 100, 360, 260);
    createMockCard(850, 380, 360, 320); // bottom = 700

    const mockSnapshot: ViewportSnapshot = {
      timestamp: new Date().toISOString(),
      viewportWidth: 1440,
      viewportHeight: 1200, // tall viewport where y=700..1200 is visible whitespace
      whitespaceRatio: 0.4,
      candidateRects: [],
      dominantCard: null,
      pageStyle: null,
    };

    const strategy = new ColumnContinuationStrategy();
    const decision = strategy.solve({
      snapshot: mockSnapshot,
      candidates: [],
      prefs: DEFAULT_PREFERENCES,
      sizingModel: { usageWidthRatio: 0.7, usageHeightRatio: 0.7, paddingRatio: 0.05 },
      doc: document,
    });

    expect(decision).not.toBeNull();
    expect(decision?.mode).toBe("panel");
    expect(decision?.strategyId).toBe("column-continuation");
    expect(decision?.shapeMatched).toBe(true);

    // Exact matching rectangle: exact same X and exact same Width!
    expect(decision?.panelX).toBe(850);
    expect(decision?.panelWidth).toBe(360);
    // Starts right below the bottom of the column (700 + gutter 16 = 716)
    expect(decision?.panelY).toBe(716);
    expect((decision?.panelHeight ?? 0) >= 200).toBe(true);
  });

  it("places matching rectangle when user scrolls down as new whitespace becomes available", () => {
    // 2 vertical cards ending at y=700 in document space
    createMockCard(850, 100, 360, 260);
    createMockCard(850, 380, 360, 320);

    // User scrolls down by 400px
    Object.defineProperty(window, "scrollY", { configurable: true, value: 400 });

    const mockSnapshot: ViewportSnapshot = {
      timestamp: new Date().toISOString(),
      viewportWidth: 1440,
      viewportHeight: 900,
      whitespaceRatio: 0.4,
      candidateRects: [],
      dominantCard: null,
      pageStyle: null,
    };

    const strategy = new ColumnContinuationStrategy();
    const decision = strategy.solve({
      snapshot: mockSnapshot,
      candidates: [],
      prefs: DEFAULT_PREFERENCES,
      sizingModel: { usageWidthRatio: 0.7, usageHeightRatio: 0.7, paddingRatio: 0.05 },
      doc: document,
    });

    expect(decision).not.toBeNull();
    expect(decision?.mode).toBe("panel");
    expect(decision?.panelX).toBe(850);
    expect(decision?.panelWidth).toBe(360);
    // In viewport coordinates: continuationDocY = 716, scrollY = 400 => viewport Y = 316
    expect(decision?.panelY).toBe(316);
  });
});
