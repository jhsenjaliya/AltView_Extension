import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PanelDragHandler,
  type DragResult,
  type PanelDragHandlerOptions,
} from "../../src/content/panel-drag";
import { DRAG_THRESHOLD_PX, MIN_VISIBLE_EDGE_PX } from "../../src/shared/constants";

function createHostElement(
  left = 100,
  top = 100,
  width = 300,
  height = 200,
): HTMLElement {
  const host = document.createElement("div");
  Object.assign(host.style, {
    position: "absolute",
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
  });
  document.body.appendChild(host);

  // jsdom doesn't compute layout, so we stub getBoundingClientRect
  host.getBoundingClientRect = () => ({
    left: parseFloat(host.style.left),
    top: parseFloat(host.style.top),
    width,
    height,
    right: parseFloat(host.style.left) + width,
    bottom: parseFloat(host.style.top) + height,
    x: parseFloat(host.style.left),
    y: parseFloat(host.style.top),
    toJSON() {
      return {};
    },
  });

  return host;
}

function createDragHandle(): HTMLElement {
  const handle = document.createElement("div");
  handle.style.width = "100px";
  handle.style.height = "30px";

  // Stub setPointerCapture / releasePointerCapture for jsdom
  handle.setPointerCapture = vi.fn();
  handle.releasePointerCapture = vi.fn();

  document.body.appendChild(handle);
  return handle;
}

function firePointer(
  target: HTMLElement,
  type: "pointerdown" | "pointermove" | "pointerup",
  clientX: number,
  clientY: number,
  pointerId = 1,
): void {
  const event = new PointerEvent(type, {
    clientX,
    clientY,
    pointerId,
    bubbles: true,
  });
  target.dispatchEvent(event);
}

function setViewportSize(width: number, height: number): void {
  Object.defineProperty(window, "innerWidth", {
    value: width,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(window, "innerHeight", {
    value: height,
    writable: true,
    configurable: true,
  });
}

describe("PanelDragHandler", () => {
  let host: HTMLElement;
  let handle: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = "";
    setViewportSize(1280, 720);
    host = createHostElement();
    handle = createDragHandle();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("click without drag (< 5px movement) does NOT trigger onDragEnd", () => {
    const onDragEnd = vi.fn();
    const onDragStart = vi.fn();
    const handler = new PanelDragHandler({
      onDragStart,
      onDragEnd,
      getHostElement: () => host,
    });
    handler.attach(handle);

    // Move less than DRAG_THRESHOLD_PX (5px)
    firePointer(handle, "pointerdown", 200, 200);
    firePointer(handle, "pointermove", 203, 202); // ~3.6px distance
    firePointer(handle, "pointerup", 203, 202);

    expect(onDragStart).not.toHaveBeenCalled();
    expect(onDragEnd).not.toHaveBeenCalled();

    handler.destroy();
  });

  it("drag beyond 5px threshold triggers onDragStart then onDragEnd with correct DragResult", () => {
    const onDragStart = vi.fn();
    const onDragEnd = vi.fn();
    const handler = new PanelDragHandler({
      onDragStart,
      onDragEnd,
      getHostElement: () => host,
    });
    handler.attach(handle);

    firePointer(handle, "pointerdown", 200, 200);
    // Move 10px right -> exceeds threshold
    firePointer(handle, "pointermove", 210, 200);
    expect(onDragStart).toHaveBeenCalledOnce();

    // Continue moving
    firePointer(handle, "pointermove", 220, 210);
    firePointer(handle, "pointerup", 220, 210);

    expect(onDragEnd).toHaveBeenCalledOnce();
    const result: DragResult = onDragEnd.mock.calls[0][0];

    // host started at (100, 100), moved dx=20 dy=10 -> (120, 110)
    expect(result.viewportX).toBe(120);
    expect(result.viewportY).toBe(110);
    expect(typeof result.xPercent).toBe("number");
    expect(typeof result.yPercent).toBe("number");

    handler.destroy();
  });

  it("position clamping keeps at least 50px visible in viewport", () => {
    const onDragEnd = vi.fn();
    // Place host near right edge
    host = createHostElement(1200, 600, 300, 200);
    const handler = new PanelDragHandler({
      onDragEnd,
      getHostElement: () => host,
    });
    handler.attach(handle);

    // Drag far to the right, pushing panel mostly off-screen
    firePointer(handle, "pointerdown", 200, 200);
    firePointer(handle, "pointermove", 800, 800); // exceeds threshold
    firePointer(handle, "pointerup", 800, 800);

    expect(onDragEnd).toHaveBeenCalledOnce();
    const result: DragResult = onDragEnd.mock.calls[0][0];

    // Max left = vw - MIN_VISIBLE_EDGE_PX = 1280 - 50 = 1230
    // Max top = vh - MIN_VISIBLE_EDGE_PX = 720 - 50 = 670
    expect(result.viewportX).toBeLessThanOrEqual(1280 - MIN_VISIBLE_EDGE_PX);
    expect(result.viewportY).toBeLessThanOrEqual(720 - MIN_VISIBLE_EDGE_PX);

    handler.destroy();
  });

  it("percentage-based coordinate output is correct", () => {
    const onDragEnd = vi.fn();
    setViewportSize(1000, 500);

    host = createHostElement(200, 100, 300, 200);
    const handler = new PanelDragHandler({
      onDragEnd,
      getHostElement: () => host,
    });
    handler.attach(handle);

    // Small drag to trigger threshold but no actual movement after that
    firePointer(handle, "pointerdown", 300, 300);
    firePointer(handle, "pointermove", 306, 300); // 6px, exceeds threshold
    firePointer(handle, "pointerup", 306, 300);

    expect(onDragEnd).toHaveBeenCalledOnce();
    const result: DragResult = onDragEnd.mock.calls[0][0];

    // host started at (200, 100), moved dx=6 dy=0 -> (206, 100)
    const expectedXPercent = (206 / 1000) * 100;
    const expectedYPercent = (100 / 500) * 100;

    expect(result.xPercent).toBeCloseTo(expectedXPercent, 5);
    expect(result.yPercent).toBeCloseTo(expectedYPercent, 5);

    handler.destroy();
  });

  it("horizontal/vertical anchor computed correctly based on panel center position", () => {
    const onDragEnd = vi.fn();
    setViewportSize(1000, 800);

    // Place panel in top-left quadrant: center at (100 + 150, 100 + 100) = (250, 200)
    host = createHostElement(100, 100, 300, 200);
    const handler = new PanelDragHandler({
      onDragEnd,
      getHostElement: () => host,
    });
    handler.attach(handle);

    // Drag just enough to trigger threshold, keep panel in top-left
    firePointer(handle, "pointerdown", 300, 300);
    firePointer(handle, "pointermove", 306, 300);
    firePointer(handle, "pointerup", 306, 300);

    let result: DragResult = onDragEnd.mock.calls[0][0];
    // Panel at (106, 100), center at (256, 200)
    // 256 < 500 (half of 1000) -> left, 200 < 400 (half of 800) -> top
    expect(result.horizontalAnchor).toBe("left");
    expect(result.verticalAnchor).toBe("top");

    handler.destroy();

    // Now test bottom-right quadrant
    onDragEnd.mockClear();
    host = createHostElement(600, 500, 300, 200);
    const handler2 = new PanelDragHandler({
      onDragEnd,
      getHostElement: () => host,
    });
    const handle2 = createDragHandle();
    handler2.attach(handle2);

    firePointer(handle2, "pointerdown", 300, 300);
    firePointer(handle2, "pointermove", 306, 300);
    firePointer(handle2, "pointerup", 306, 300);

    result = onDragEnd.mock.calls[0][0];
    // Panel at (606, 500), center at (756, 600)
    // 756 >= 500 -> right, 600 >= 400 -> bottom
    expect(result.horizontalAnchor).toBe("right");
    expect(result.verticalAnchor).toBe("bottom");

    handler2.destroy();
  });

  it("setPointerCapture called on threshold met", () => {
    const handler = new PanelDragHandler({
      getHostElement: () => host,
    });
    handler.attach(handle);

    firePointer(handle, "pointerdown", 200, 200);
    expect(handle.setPointerCapture).not.toHaveBeenCalled();

    // Move past threshold
    firePointer(handle, "pointermove", 210, 200);
    expect(handle.setPointerCapture).toHaveBeenCalledWith(1);

    firePointer(handle, "pointerup", 210, 200);
    expect(handle.releasePointerCapture).toHaveBeenCalledWith(1);

    handler.destroy();
  });

  it("onDragMove is called during drag with updated coordinates", () => {
    const onDragMove = vi.fn();
    const handler = new PanelDragHandler({
      onDragMove,
      getHostElement: () => host,
    });
    handler.attach(handle);

    firePointer(handle, "pointerdown", 200, 200);
    firePointer(handle, "pointermove", 210, 200); // threshold met
    expect(onDragMove).toHaveBeenCalledWith(110, 100);

    firePointer(handle, "pointermove", 220, 210);
    expect(onDragMove).toHaveBeenCalledWith(120, 110);

    firePointer(handle, "pointerup", 220, 210);
    handler.destroy();
  });

  it("detach removes event listeners and stops responding to pointer events", () => {
    const onDragEnd = vi.fn();
    const handler = new PanelDragHandler({
      onDragEnd,
      getHostElement: () => host,
    });
    handler.attach(handle);
    handler.detach();

    firePointer(handle, "pointerdown", 200, 200);
    firePointer(handle, "pointermove", 220, 220);
    firePointer(handle, "pointerup", 220, 220);

    expect(onDragEnd).not.toHaveBeenCalled();
  });

  it("user-select is set to none during drag and restored after", () => {
    const handler = new PanelDragHandler({
      getHostElement: () => host,
    });
    handler.attach(handle);

    firePointer(handle, "pointerdown", 200, 200);
    expect(document.documentElement.style.userSelect).not.toBe("none");

    firePointer(handle, "pointermove", 210, 200); // threshold met
    expect(document.documentElement.style.userSelect).toBe("none");

    firePointer(handle, "pointerup", 210, 200);
    expect(document.documentElement.style.userSelect).toBe("");

    handler.destroy();
  });
});
