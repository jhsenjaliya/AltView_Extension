import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectWhitespaceCandidates } from "../../src/content/detector";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

interface MockRect {
  element: HTMLElement;
  left: number;
  top: number;
  width: number;
  height: number;
}

const mockRects: MockRect[] = [];

function setViewport(width: number, height: number): void {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });

  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    writable: true,
    value: height,
  });
}

function addMockElement(
  tag: string,
  left: number,
  top: number,
  width: number,
  height: number,
  painted = true,
): HTMLElement {
  const element = document.createElement(tag);
  element.style.display = "block";
  element.style.visibility = "visible";
  element.style.opacity = "1";
  element.style.backgroundColor = painted ? "rgb(239, 242, 248)" : "transparent";

  Object.defineProperty(element, "getBoundingClientRect", {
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

  mockRects.push({ element, left, top, width, height });
  document.body.appendChild(element);
  return element;
}

function installElementsFromPointMock(): void {
  Object.defineProperty(document, "elementsFromPoint", {
    configurable: true,
    value: (x: number, y: number): Element[] => {
      const hits: Element[] = [];

      for (let i = mockRects.length - 1; i >= 0; i -= 1) {
        const rect = mockRects[i];
        const inside =
          x >= rect.left &&
          x <= rect.left + rect.width &&
          y >= rect.top &&
          y <= rect.top + rect.height;

        if (inside) {
          hits.push(rect.element);
        }
      }

      hits.push(document.body);
      hits.push(document.documentElement);
      return hits;
    },
  });
}

describe("detectWhitespaceCandidates", () => {
  beforeEach(() => {
    mockRects.length = 0;
    document.body.innerHTML = "";
    setViewport(1440, 900);
    installElementsFromPointMock();
  });

  it("detects substantial right-side whitespace when content is left-aligned", () => {
    addMockElement("main", 0, 0, 930, 860, true);

    const result = detectWhitespaceCandidates(DEFAULT_PREFERENCES);

    const rightCandidate = result.candidates.find((candidate) => candidate.edgeAffinity === "right");
    expect(rightCandidate).toBeTruthy();
    expect((rightCandidate?.width ?? 0) >= 280).toBe(true);
    expect(result.snapshot.whitespaceRatio).toBeGreaterThan(0.2);
    expect(result.snapshot.whitespaceRatio).toBeLessThan(1);
  });

  it("detects multiple usable whitespace regions across the viewport", () => {
    addMockElement("main", 340, 40, 700, 780, true);

    const result = detectWhitespaceCandidates(DEFAULT_PREFERENCES);

    expect(result.candidates.some((candidate) => candidate.edgeAffinity === "left")).toBe(true);
    expect(result.candidates.some((candidate) => candidate.edgeAffinity === "right")).toBe(true);
  });

  it("does not create wide candidates when page occupies almost all width", () => {
    addMockElement("main", 0, 0, 1390, 860, true);

    const result = detectWhitespaceCandidates({
      ...DEFAULT_PREFERENCES,
      minWhitespaceWidthPx: 340,
    });

    const panelSized = result.candidates.filter((candidate) => candidate.width >= 340);
    expect(panelSized.length).toBe(0);
  });

  it("detects dominant card dimensions from repeating elements on the page", () => {
    addMockElement("article", 40, 40, 360, 202, true);
    addMockElement("article", 420, 40, 360, 202, true);
    addMockElement("article", 40, 260, 360, 202, true);
    addMockElement("article", 420, 260, 360, 202, true);

    const result = detectWhitespaceCandidates(DEFAULT_PREFERENCES);
    expect(result.snapshot.dominantCard).toBeDefined();
    expect(result.snapshot.dominantCard?.width).toBe(360);
    expect(result.snapshot.dominantCard?.height).toBe(202);
    expect(result.snapshot.dominantCard?.count).toBe(4);
  });

  describe("with text layout", () => {
    beforeEach(() => {
      Object.defineProperty(Range.prototype, "getClientRects", {
        configurable: true,
        value(this: Range) {
          const parent = this.startContainer.parentElement as Element;
          return [parent.getBoundingClientRect()];
        },
      });
    });

    afterEach(() => {
      delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
    });

    it("treats a single text line between sample rows as occupied", () => {
      addMockElement("main", 0, 0, 930, 860, true);
      // Cell centers sit at y = 21 + 22k, so a line spanning 309..327 falls between rows.
      const caption = addMockElement("p", 1000, 309, 340, 18, false);
      caption.textContent = "A caption the grid would otherwise skip";

      const result = detectWhitespaceCandidates(DEFAULT_PREFERENCES);
      const crossesCaption = result.candidates.filter(
        (candidate) =>
          candidate.x < 1340 &&
          candidate.x + candidate.width > 1000 &&
          candidate.y < 327 &&
          candidate.y + candidate.height > 309,
      );

      expect(result.candidates.some((candidate) => candidate.edgeAffinity === "right")).toBe(true);
      expect(crossesCaption).toHaveLength(0);
    });
  });
});
