import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DetectionObservers } from "../../src/content/observers";
import { decidePlacement } from "../../src/content/placement-engine";
import {
  DEFAULT_PREFERENCES,
  DETECTION_DEBOUNCE_MS,
  SCROLL_REDETECT_STEP_PX,
} from "../../src/shared/constants";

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

  it("ignores scroll movements so placed panels remain statically anchored", () => {
    const callback = vi.fn();
    const observers = new DetectionObservers(callback, 5);
    observers.start();

    const largeViewportStep = Math.floor(window.innerHeight * 0.9) + 12;
    setScroll(0, Math.max(SCROLL_REDETECT_STEP_PX + 8, largeViewportStep));
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(20);

    expect(callback).toHaveBeenCalledTimes(0);
    observers.stop();
  });

  it.each(["People also ask", "People also search for", "Related searches"])("detects %s added inside Google's managed results column", async (heading) => {
    window.history.replaceState({}, "", "/tests/fixtures/google-search.html");
    document.body.innerHTML = '<div id="center_col" data-myspace-managed="true"><div id="rso"></div></div>';
    const callback = vi.fn();
    const observers = new DetectionObservers(callback, 5);
    observers.start();

    document.getElementById("rso")!.insertAdjacentHTML("beforeend", `
      <div class="ULSxyf"><h2>${heading}</h2><button>Why?</button></div>`);
    await vi.advanceTimersByTimeAsync(20);

    expect(callback).toHaveBeenCalledTimes(1);
    observers.stop();
  });

  it("ignores sections relocated inside #myspace-google-search-options or #myspace-google-side", async () => {
    window.history.replaceState({}, "", "/tests/fixtures/google-search.html");
    document.body.innerHTML =
      '<div id="myspace-google-search-options" data-myspace-managed="true"><div id="myspace-google-related-panel"></div></div>' +
      '<div id="myspace-google-side" data-myspace-managed="true"></div>';
    const callback = vi.fn();
    const observers = new DetectionObservers(callback, 5);
    observers.start();

    document.getElementById("myspace-google-related-panel")!.insertAdjacentHTML(
      "beforeend",
      '<section id="related"><h2>Related searches</h2></section>',
    );
    document.getElementById("myspace-google-side")!.insertAdjacentHTML(
      "beforeend",
      '<section id="paa"><h2>People also ask</h2></section>',
    );
    await vi.advanceTimersByTimeAsync(20);

    expect(callback).toHaveBeenCalledTimes(0);
    observers.stop();
  });

  it("schedules detection when scrolling into a new vertical section (> 1.25 viewports)", () => {
    const callback = vi.fn();
    const observers = new DetectionObservers(callback, 5);
    observers.start();

    const newSectionStep = Math.floor(window.innerHeight * 1.3);
    setScroll(0, newSectionStep);
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(20);

    expect(callback).toHaveBeenCalledTimes(1);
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

  it("completes observer scheduling and placement within the 150ms budget", () => {
    let elapsedMs = Number.POSITIVE_INFINITY;
    const candidate = {
      id: "timed-candidate",
      x: 1040,
      y: 20,
      width: 380,
      height: 780,
      area: 296400,
      edgeAffinity: "right" as const,
      overlapRiskScore: 0.1,
      stabilityScore: 0.8,
      finalScore: 0.9,
    };
    const snapshot = {
      timestamp: new Date().toISOString(),
      viewportWidth: 1440,
      viewportHeight: 900,
      whitespaceRatio: 0.4,
      candidateRects: [candidate],
    };
    const startedAt = performance.now();
    const observers = new DetectionObservers(() => {
      decidePlacement(snapshot, [candidate], DEFAULT_PREFERENCES);
      elapsedMs = performance.now() - startedAt;
    });
    observers.start();

    window.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(DETECTION_DEBOUNCE_MS);

    expect(elapsedMs).toBeLessThan(150);
    observers.stop();
  });

  it("is idempotent on repeated start() calls and restores native history on stop()", () => {
    const originalPushState = window.history.pushState;
    const originalReplaceState = window.history.replaceState;
    const callback = vi.fn();
    const observers = new DetectionObservers(callback, 5);

    // Call start twice
    observers.start();
    observers.start();

    // Trigger history navigation
    window.history.pushState({}, "", "/test-path");
    vi.advanceTimersByTime(20);
    expect(callback).toHaveBeenCalledTimes(1);

    // Stop must restore original history methods and unbind
    observers.stop();
    expect(window.history.pushState).toBe(originalPushState);
    expect(window.history.replaceState).toBe(originalReplaceState);

    // Further navigation should not trigger callback
    window.history.pushState({}, "", "/another-path");
    vi.advanceTimersByTime(20);
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
