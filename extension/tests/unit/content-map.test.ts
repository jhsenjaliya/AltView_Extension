import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildContentMap, contentGap } from "../../src/content/content-map";

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

function mockRect(element: Element, box: Box): void {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      x: box.left,
      y: box.top,
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height,
      right: box.left + box.width,
      bottom: box.top + box.height,
      toJSON: () => ({}),
    }),
  });
}

function add(
  tag: string,
  box: Box,
  options: { text?: string; style?: Partial<CSSStyleDeclaration>; parent?: Element } = {},
): HTMLElement {
  const element = document.createElement(tag);
  if (options.text) {
    element.textContent = options.text;
  }
  Object.assign(element.style, options.style ?? {});
  mockRect(element, box);
  (options.parent ?? document.body).appendChild(element);
  return element;
}

/** jsdom has no text layout, so each text node reports its parent element's box as one line. */
function installTextGeometry(): void {
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value(this: Range) {
      const parent = this.startContainer.parentElement ?? (this.startContainer as Element);
      const rect = parent.getBoundingClientRect();
      return [rect];
    },
  });
}

describe("buildContentMap", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
    installTextGeometry();
  });

  afterEach(() => {
    delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
  });

  it("records a single text line that cell-center sampling would miss", () => {
    add("p", { left: 1100, top: 312, width: 240, height: 14 }, { text: "One short caption" });

    const map = buildContentMap(document);

    expect(map.complete).toBe(true);
    expect(map.boxes.some((box) => box.kind === "text" && box.y === 312)).toBe(true);
    expect(contentGap(map, { x: 1100, y: 300, width: 200, height: 40 }, 16)).toBe(-1);
    expect(contentGap(map, { x: 1100, y: 340, width: 200, height: 80 }, 32)).toBe(14);
    expect(contentGap(map, { x: 1100, y: 400, width: 200, height: 80 }, 32)).toBe(32);
  });

  it("records controls and painted cards but not an unpainted wrapper", () => {
    const wrapper = add("div", { left: 0, top: 0, width: 1440, height: 900 });
    add("button", { left: 40, top: 40, width: 120, height: 36 }, { parent: wrapper });
    add(
      "div",
      { left: 40, top: 120, width: 360, height: 200 },
      { parent: wrapper, style: { backgroundColor: "rgb(226, 232, 240)" } },
    );

    const map = buildContentMap(document);
    const kinds = map.boxes.map((box) => box.kind).sort();

    expect(kinds).toEqual(["control", "painted"]);
  });

  it("treats a page-level painted wrapper as surface, not content", () => {
    add(
      "div",
      { left: 0, top: 0, width: 1400, height: 880 },
      { style: { backgroundColor: "rgb(255, 255, 255)" } },
    );

    const map = buildContentMap(document);

    expect(map.boxes).toHaveLength(0);
  });

  it("skips hidden subtrees and the assistant's own hosts", () => {
    const hidden = add("div", { left: 0, top: 0, width: 400, height: 400 }, { style: { display: "none" } });
    add("p", { left: 10, top: 10, width: 200, height: 20 }, { text: "hidden text", parent: hidden });
    const host = add("div", { left: 1000, top: 40, width: 300, height: 300 });
    host.setAttribute("data-myspace-assistant", "true");
    add("button", { left: 1010, top: 50, width: 60, height: 30 }, { parent: host });

    const map = buildContentMap(document);

    expect(map.boxes).toHaveLength(0);
  });

  it("clips content to an overflow-hidden ancestor", () => {
    const viewport = add(
      "div",
      { left: 0, top: 0, width: 600, height: 200 },
      { style: { overflow: "hidden" } },
    );
    add("p", { left: 0, top: 150, width: 600, height: 400 }, { text: "long list", parent: viewport });

    const map = buildContentMap(document);
    const text = map.boxes.find((box) => box.kind === "text");

    expect(text?.height).toBe(50);
  });

  it("reports an incomplete inventory when the walk runs out of budget", () => {
    for (let index = 0; index < 20; index += 1) {
      add("p", { left: 10, top: index * 30, width: 200, height: 20 }, { text: `row ${index}` });
    }

    const map = buildContentMap(document, 5);

    expect(map.complete).toBe(false);
  });

  it("collects card style and typography samples from what is on screen", () => {
    for (const left of [40, 420, 800]) {
      const card = add(
        "div",
        { left, top: 80, width: 360, height: 200 },
        {
          style: {
            backgroundColor: "rgb(255, 255, 255)",
            borderTopLeftRadius: "12px",
            paddingLeft: "16px",
            paddingTop: "16px",
          },
        },
      );
      add("span", { left: left + 16, top: 96, width: 200, height: 20 }, { text: "Post title", parent: card });
    }

    const map = buildContentMap(document);

    expect(map.boxStyles).toHaveLength(3);
    expect(map.boxStyles[0].radius).toBe(12);
    expect(map.boxStyles[0].paddingX).toBe(16);
    expect(map.textStyles.length).toBeGreaterThanOrEqual(3);
  });
});
