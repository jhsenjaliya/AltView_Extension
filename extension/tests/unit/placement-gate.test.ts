import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlacementGate } from "../../src/content/placement-gate";
import { LOAD_QUIET_PERIOD_MS, SPA_QUIET_PERIOD_MS, SPA_HARD_CAP_MS } from "../../src/shared/constants";

describe("PlacementGate", () => {
  beforeEach(() => {
    document.body.innerHTML = "<div>content</div>";
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("gate stays closed before load fires", async () => {
    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "loading",
    });

    const gate = new PlacementGate();
    let resolved = false;

    void gate.waitForReady().then(() => {
      resolved = true;
    });

    // Advance past quiet period - should still not resolve because load hasn't fired
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS + 100);
    expect(resolved).toBe(false);

    gate.destroy();

    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "complete",
    });
  });

  it("gate opens after load + quiet period with no mutations", async () => {
    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "loading",
    });

    const gate = new PlacementGate();
    let resolved = false;

    void gate.waitForReady().then(() => {
      resolved = true;
    });

    // Fire the load event
    window.dispatchEvent(new Event("load"));

    // Not yet open - quiet period hasn't elapsed
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS - 1);
    expect(resolved).toBe(false);

    // Now the quiet period fires
    await vi.advanceTimersByTimeAsync(1);
    expect(resolved).toBe(true);

    gate.destroy();

    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "complete",
    });
  });

  it("mutation resets quiet timer", async () => {
    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "complete",
    });

    const gate = new PlacementGate();
    let resolved = false;

    void gate.waitForReady().then(() => {
      resolved = true;
    });

    // Wait most of the quiet period
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS - 50);
    expect(resolved).toBe(false);

    // Add a DOM mutation (not injected by extension)
    const newDiv = document.createElement("div");
    newDiv.textContent = "dynamic content";
    document.body.appendChild(newDiv);

    // Flush the MutationObserver
    await vi.advanceTimersByTimeAsync(0);

    // The quiet timer was reset, so advancing by the original remaining time is not enough
    await vi.advanceTimersByTimeAsync(50);
    expect(resolved).toBe(false);

    // Need a full quiet period from the last mutation
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS - 50);
    expect(resolved).toBe(true);

    gate.destroy();
  });

  it("filters out extension-injected nodes from mutations", async () => {
    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "complete",
    });

    const gate = new PlacementGate();
    let resolved = false;

    void gate.waitForReady().then(() => {
      resolved = true;
    });

    // Wait most of the quiet period
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS - 50);
    expect(resolved).toBe(false);

    // Add an extension-injected node
    const injectedDiv = document.createElement("div");
    injectedDiv.setAttribute("data-myspace-assistant", "true");
    document.body.appendChild(injectedDiv);

    // Flush MutationObserver
    await vi.advanceTimersByTimeAsync(0);

    // This mutation should be ignored, so the timer should NOT reset
    await vi.advanceTimersByTimeAsync(50);
    expect(resolved).toBe(true);

    gate.destroy();
  });

  it("SPA reset uses SPA_QUIET_PERIOD_MS", async () => {
    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "complete",
    });

    const gate = new PlacementGate();
    let resolved = false;

    void gate.waitForReady().then(() => {
      resolved = true;
    });

    // Let the initial gate open
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS);
    expect(resolved).toBe(true);

    // Reset for SPA
    gate.resetForSpaNavigation();

    let spaResolved = false;
    void gate.waitForReady().then(() => {
      spaResolved = true;
    });

    // SPA quiet period not yet elapsed
    await vi.advanceTimersByTimeAsync(SPA_QUIET_PERIOD_MS - 1);
    expect(spaResolved).toBe(false);

    // Now SPA quiet fires
    await vi.advanceTimersByTimeAsync(1);
    expect(spaResolved).toBe(true);

    gate.destroy();
  });

  it("SPA hard cap forces gate open even if mutations continue", async () => {
    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "complete",
    });

    const gate = new PlacementGate();

    // Open the initial gate
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS);
    void gate.waitForReady();

    // Reset for SPA
    gate.resetForSpaNavigation();

    let spaResolved = false;
    void gate.waitForReady().then(() => {
      spaResolved = true;
    });

    // Keep injecting mutations to prevent quiet timer from firing
    const injectMutation = async () => {
      const el = document.createElement("span");
      el.textContent = String(Math.random());
      document.body.appendChild(el);
      await vi.advanceTimersByTimeAsync(0); // flush MutationObserver
    };

    // Inject mutations every 200ms, which should keep resetting the SPA quiet timer (500ms)
    for (let i = 0; i < 8; i++) {
      await vi.advanceTimersByTimeAsync(200);
      await injectMutation();
    }

    // We're now at 1600ms. Gate should still be closed.
    expect(spaResolved).toBe(false);

    // Advance to just past the hard cap (2000ms)
    await vi.advanceTimersByTimeAsync(SPA_HARD_CAP_MS - 1600);
    expect(spaResolved).toBe(true);

    gate.destroy();
  });

  it("destroy() cleans up all timers and observers", async () => {
    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "complete",
    });

    const gate = new PlacementGate();
    let resolved = false;

    void gate.waitForReady().then(() => {
      resolved = true;
    });

    gate.destroy();

    // Advancing timers should not resolve the promise
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS * 10);
    expect(resolved).toBe(false);
  });

  it("already-loaded page proceeds to mutation watching immediately", async () => {
    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "complete",
    });

    const gate = new PlacementGate();
    let resolved = false;

    void gate.waitForReady().then(() => {
      resolved = true;
    });

    // Should start mutation watching immediately (no need to wait for load event)
    // After quiet period, gate opens
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS);
    expect(resolved).toBe(true);

    gate.destroy();
  });

  it("waitForReady resolves immediately if gate is already open", async () => {
    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "complete",
    });

    const gate = new PlacementGate();

    void gate.waitForReady();
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS);

    // Gate is now open, calling waitForReady again should resolve immediately
    let resolved = false;
    void gate.waitForReady().then(() => {
      resolved = true;
    });

    // Should resolve synchronously (Promise.resolve)
    await vi.advanceTimersByTimeAsync(0);
    expect(resolved).toBe(true);

    gate.destroy();
  });
});
