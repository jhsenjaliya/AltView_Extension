import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlacementGate } from "../../src/content/placement-gate";
import { LOAD_QUIET_PERIOD_MS, SPA_QUIET_PERIOD_MS } from "../../src/shared/constants";

/**
 * Integration tests for deferred placement.
 *
 * These tests verify the full gate lifecycle:
 * 1. No DOM injection before gate opens
 * 2. First cycle runs after gate opens
 * 3. SPA re-gating works
 */
describe("Deferred Placement Integration", () => {
  let panelHost: HTMLElement | null;

  beforeEach(() => {
    document.body.innerHTML = "<div id='page-content'>Main content</div>";
    panelHost = null;
    vi.useFakeTimers();
    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "complete",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    panelHost?.remove();
  });

  function injectPanel(): void {
    panelHost = document.createElement("div");
    panelHost.id = "myspace-assist-host";
    panelHost.setAttribute("data-myspace-assistant", "true");
    panelHost.style.position = "absolute";
    panelHost.textContent = "Assistant Panel";
    document.body.appendChild(panelHost);
  }

  function getPanelHost(): HTMLElement | null {
    return document.getElementById("myspace-assist-host");
  }

  it("no DOM injection before gate opens", async () => {
    const gate = new PlacementGate();
    let gateOpen = false;

    void gate.waitForReady().then(() => {
      gateOpen = true;
      injectPanel();
    });

    // Before quiet period elapses, panel should not exist
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS - 10);
    expect(gateOpen).toBe(false);
    expect(getPanelHost()).toBeNull();

    gate.destroy();
  });

  it("first cycle runs after gate opens", async () => {
    const gate = new PlacementGate();
    let gateOpen = false;

    void gate.waitForReady().then(() => {
      gateOpen = true;
      injectPanel();
    });

    // Advance past quiet period
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS);
    expect(gateOpen).toBe(true);
    expect(getPanelHost()).not.toBeNull();
    expect(getPanelHost()?.textContent).toBe("Assistant Panel");

    gate.destroy();
  });

  it("SPA re-gating works", async () => {
    const gate = new PlacementGate();
    let openCount = 0;

    void gate.waitForReady().then(() => {
      openCount += 1;
    });

    // Open initial gate
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS);
    expect(openCount).toBe(1);

    // Reset for SPA navigation
    gate.resetForSpaNavigation();

    let spaOpenCount = 0;
    void gate.waitForReady().then(() => {
      spaOpenCount += 1;
    });

    // Not yet open during SPA quiet period
    await vi.advanceTimersByTimeAsync(SPA_QUIET_PERIOD_MS - 10);
    expect(spaOpenCount).toBe(0);

    // Gate opens after SPA quiet period
    await vi.advanceTimersByTimeAsync(10);
    expect(spaOpenCount).toBe(1);

    gate.destroy();
  });

  it("SPA re-gating removes old panel and allows new injection after gate", async () => {
    const gate = new PlacementGate();

    void gate.waitForReady().then(() => {
      injectPanel();
    });

    // Open initial gate
    await vi.advanceTimersByTimeAsync(LOAD_QUIET_PERIOD_MS);
    expect(getPanelHost()).not.toBeNull();

    // Simulate SPA navigation: remove old panel
    getPanelHost()?.remove();
    panelHost = null;

    // Reset the gate
    gate.resetForSpaNavigation();

    void gate.waitForReady().then(() => {
      injectPanel();
    });

    // Panel should not be re-injected during SPA quiet period
    await vi.advanceTimersByTimeAsync(SPA_QUIET_PERIOD_MS - 10);
    expect(getPanelHost()).toBeNull();

    // After SPA gate opens, panel is injected
    await vi.advanceTimersByTimeAsync(10);
    expect(getPanelHost()).not.toBeNull();

    gate.destroy();
  });
});
