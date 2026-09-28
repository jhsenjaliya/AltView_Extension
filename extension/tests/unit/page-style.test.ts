import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BoxStyleSample, ContentMap, TextStyleSample } from "../../src/content/content-map";
import { analyzeSurface, derivePageStyle } from "../../src/content/page-style";

function card(overrides: Partial<BoxStyleSample> = {}): BoxStyleSample {
  return {
    rect: { x: 40, y: 80, width: 360, height: 200 },
    radius: 12,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "rgb(226, 232, 240)",
    boxShadow: "rgba(0, 0, 0, 0.05) 0px 1px 3px 0px",
    background: "rgb(255, 255, 255)",
    surface: "rgb(241, 245, 249)",
    paddingX: 16,
    paddingY: 16,
    ...overrides,
  };
}

function text(overrides: Partial<TextStyleSample> = {}): TextStyleSample {
  return {
    fontFamily: "system-ui, sans-serif",
    fontSize: 16,
    color: "rgb(15, 23, 42)",
    textAlign: "start",
    weight: 40,
    ...overrides,
  };
}

function map(boxStyles: BoxStyleSample[], textStyles: TextStyleSample[]): ContentMap {
  return {
    boxes: [],
    boxStyles,
    textStyles,
    complete: true,
    region: { x: 0, y: 0, width: 1440, height: 900 },
    viewportWidth: 1440,
    viewportHeight: 900,
    scrollX: 0,
    scrollY: 0,
    builtAt: 0,
    buckets: new Map(),
  };
}

describe("derivePageStyle", () => {
  it("adopts the dominant repeated card style with high confidence", () => {
    const profile = derivePageStyle(
      map([card(), card(), card(), card(), card({ radius: 0, background: "rgb(0, 0, 0)" })], []),
    );

    expect(profile.card?.radius).toBe(12);
    expect(profile.card?.background).toBe("rgb(255, 255, 255)");
    expect(profile.card?.surface).toBe("rgb(241, 245, 249)");
    expect(profile.card?.count).toBe(4);
    expect(profile.cardConfidence).toBeGreaterThan(0.9);
  });

  it("does not treat a single styled box as a page convention", () => {
    const profile = derivePageStyle(map([card()], []));

    expect(profile.card).toBeNull();
    expect(profile.cardConfidence).toBe(0);
  });

  it("is less confident when box styles on the page disagree", () => {
    const consistent = derivePageStyle(map([card(), card(), card()], []));
    const mixed = derivePageStyle(
      map(
        [
          card(),
          card(),
          card(),
          card({ radius: 4 }),
          card({ radius: 8 }),
          card({ radius: 20 }),
        ],
        [],
      ),
    );

    expect(mixed.cardConfidence).toBeLessThan(consistent.cardConfidence);
  });

  it("takes body typography from the dominant font family, weighted by text length", () => {
    const profile = derivePageStyle(
      map(
        [],
        [
          text({ fontSize: 32, weight: 20, textAlign: "center" }),
          text({ weight: 300 }),
          text({ weight: 200 }),
          text({ fontFamily: "Georgia, serif", weight: 30 }),
        ],
      ),
    );

    expect(profile.typography).toEqual({
      fontFamily: "system-ui, sans-serif",
      fontSize: 16,
      color: "rgb(15, 23, 42)",
      textAlign: "start",
    });
    expect(profile.typographyConfidence).toBeGreaterThan(0.9);
  });

  it("has no style evidence on a page without text", () => {
    const profile = derivePageStyle(map([], []));

    expect(profile.typography).toBeNull();
    expect(profile.typographyConfidence).toBe(0);
  });

  it("needs the text it sees to agree on one font family", () => {
    const single = derivePageStyle(map([], [text({ weight: 12 })]));
    const split = derivePageStyle(
      map([], [text({ weight: 12 }), text({ fontFamily: "Georgia, serif", weight: 12 })]),
    );

    expect(single.typographyConfidence).toBe(0.5);
    expect(split.typographyConfidence).toBeLessThan(0.5);
  });
});

describe("analyzeSurface", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
  });

  afterEach(() => {
    delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
    document.body.innerHTML = "";
  });

  function surface(color: string, image = "none"): HTMLElement {
    const element = document.createElement("div");
    element.style.backgroundColor = color;
    element.style.backgroundImage = image;
    document.body.appendChild(element);
    return element;
  }

  it("reads a uniform surface as fully uniform", () => {
    const plain = surface("rgb(241, 245, 249)");
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [plain],
    });

    const reading = analyzeSurface({ x: 1000, y: 100, width: 300, height: 300 });

    expect(reading.uniformity).toBe(1);
    expect(reading.color).toBe("rgb(241, 245, 249)");
  });

  it("detects a box that would straddle two differently colored regions", () => {
    const left = surface("rgb(255, 255, 255)");
    const right = surface("rgb(226, 232, 240)");
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: (x: number) => [x < 1150 ? left : right],
    });

    const reading = analyzeSurface({ x: 1000, y: 100, width: 300, height: 300 });

    expect(reading.uniformity).toBe(0.5);
  });

  it("never treats an image background as a matching surface", () => {
    const hero = surface("rgb(255, 255, 255)", 'url("hero.jpg")');
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [hero],
    });

    const reading = analyzeSurface({ x: 1000, y: 100, width: 300, height: 300 });

    expect(reading.uniformity).toBe(0);
  });
});
