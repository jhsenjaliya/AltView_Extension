import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleAiResizeHandles } from "../../src/content/adapters/google-ai-resize";

describe("GoogleAiResizeHandles", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    document.getElementById("altview-ai-resize-styles")?.remove();
  });

  it("supports dragging from both left and right vertical boundaries with clamping", () => {
    const doc = document;
    const host = doc.createElement("div");
    doc.body.appendChild(host);

    let width = 600;
    const onPreview = vi.fn((next: number) => {
      width = next;
    });
    const onCommit = vi.fn((next: number | null) => {
      if (next !== null) width = next;
    });

    const handles = new GoogleAiResizeHandles(doc, host, {
      minWidthPx: 320,
      maxWidthPx: () => 900,
      getCurrentWidthPx: () => width,
      onPreview,
      onCommit,
    });

    expect(doc.getElementById("altview-ai-resize-styles")).not.toBeNull();
    const left = host.querySelector<HTMLElement>('[data-altview-ai-resize="true"][data-edge="left"]')!;
    const right = host.querySelector<HTMLElement>('[data-altview-ai-resize="true"][data-edge="right"]')!;
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    expect(right.getAttribute("aria-valuenow")).toBe("600");

    host.style.paddingLeft = "86px";
    host.style.paddingRight = "32px";
    handles.sync();
    expect(host.style.getPropertyValue("--altview-resize-left")).toBe("86px");
    expect(host.style.getPropertyValue("--altview-resize-right")).toBe("32px");

    // Drag right edge +80px -> 680px
    right.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 500 }) as unknown as PointerEvent);
    window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 580 }) as unknown as PointerEvent);
    expect(onPreview).toHaveBeenLastCalledWith(680, expect.stringMatching(/^(left|right)$/));
    window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 580 }) as unknown as PointerEvent);
    expect(onCommit).toHaveBeenLastCalledWith(680, expect.stringMatching(/^(left|right)$/));

    // Drag left edge -100px (leftward) widens to 780px
    left.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 300 }) as unknown as PointerEvent);
    window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 200 }) as unknown as PointerEvent);
    expect(onPreview).toHaveBeenLastCalledWith(780, expect.stringMatching(/^(left|right)$/));
    window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 200 }) as unknown as PointerEvent);
    expect(onCommit).toHaveBeenLastCalledWith(780, expect.stringMatching(/^(left|right)$/));

    // Drag right edge past maxWidthPx -> clamped to 900
    right.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 500 }) as unknown as PointerEvent);
    window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 900 }) as unknown as PointerEvent);
    expect(onPreview).toHaveBeenLastCalledWith(900, expect.stringMatching(/^(left|right)$/));
    window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 900 }) as unknown as PointerEvent);
    expect(onCommit).toHaveBeenLastCalledWith(900, expect.stringMatching(/^(left|right)$/));

    // Double-click resets width to null
    left.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(onCommit).toHaveBeenLastCalledWith(null, expect.stringMatching(/^(left|right)$/));

    handles.destroy();
    expect(host.querySelectorAll("[data-altview-ai-resize]")).toHaveLength(0);
    expect(doc.getElementById("altview-ai-resize-styles")).toBeNull();
  });

  it("supports keyboard resizing and reset on both edges", () => {
    const doc = document;
    const host = doc.createElement("div");
    doc.body.appendChild(host);

    let width = 500;
    const onPreview = vi.fn((next: number) => {
      width = next;
    });
    const onCommit = vi.fn((next: number | null) => {
      if (next !== null) width = next;
    });

    const handles = new GoogleAiResizeHandles(doc, host, {
      minWidthPx: 320,
      maxWidthPx: () => 800,
      getCurrentWidthPx: () => width,
      onPreview,
      onCommit,
    });

    const left = host.querySelector<HTMLElement>('[data-edge="left"]')!;
    const right = host.querySelector<HTMLElement>('[data-edge="right"]')!;

    right.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(width).toBe(516);
    left.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }));
    expect(width).toBe(564);
    right.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(width).toBe(320);
    left.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(width).toBe(800);
    left.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    expect(onCommit).toHaveBeenLastCalledWith(null, expect.stringMatching(/^(left|right)$/));

    handles.destroy();
  });
});
