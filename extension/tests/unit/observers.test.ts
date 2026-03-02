import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DetectionObservers } from "../../src/content/observers";
import { SCROLL_REDETECT_STEP_PX } from "../../src/shared/constants";

function setScroll(x: number, y: number): void {
  Object.defineProperty(window, "scrollX", {
    configurable: true,
    writable: true,
    value: x,
  });

  Object.defineProperty(window, "scrollY", {
    configurable: true,
    writable: true,
    value: y,
  });
}

describe("DetectionObservers", () => {
  beforeEach(() => {
    document.body.innerHTML = "<div>content</div>";
    setScroll(0, 0);
    Object.defineProperty(document, "hidden", {
      configurable: true,
      writable: true,
      value: false,
    });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("triggers callback when scroll movement crosses the threshold", () => {
    const callback = vi.fn();
    const observers = new DetectionObservers(callback, 5);
    observers.start();

    const largeViewportStep = Math.floor(window.innerHeight * 0.9) + 12;
    setScroll(0, Math.max(SCROLL_REDETECT_STEP_PX + 8, largeViewportStep));
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(5);

    expect(callback).toHaveBeenCalledTimes(1);
    observers.stop();
  });

  it("ignores tiny scroll movements below threshold", () => {
    const callback = vi.fn();
    const observers = new DetectionObservers(callback, 5);
    observers.start();

    setScroll(0, SCROLL_REDETECT_STEP_PX - 10);
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(5);

    expect(callback).toHaveBeenCalledTimes(0);
    observers.stop();
  });

  it("defers callback while tab is hidden and runs after becoming visible", () => {
    const callback = vi.fn();
    const observers = new DetectionObservers(callback, 5);
    observers.start();

    Object.defineProperty(document, "hidden", {
      configurable: true,
      writable: true,
      value: true,
    });
    window.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(20);
    expect(callback).toHaveBeenCalledTimes(0);

    Object.defineProperty(document, "hidden", {
      configurable: true,
      writable: true,
      value: false,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(6);

    expect(callback).toHaveBeenCalledTimes(1);
    observers.stop();
  });
});
