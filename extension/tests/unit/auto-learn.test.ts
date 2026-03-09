import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AUTO_LEARN_QUIET_PERIOD_MS } from "../../src/shared/constants";

// We test the AutoLearnTimer class in isolation
import { AutoLearnTimer } from "../../src/content/auto-learn";

describe("AutoLearnTimer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("calls onLearn after quiet period elapses", () => {
    const onLearn = vi.fn();
    const timer = new AutoLearnTimer(onLearn);

    timer.start({
      panelX: 800,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    });

    expect(onLearn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(AUTO_LEARN_QUIET_PERIOD_MS);

    expect(onLearn).toHaveBeenCalledOnce();
    expect(onLearn).toHaveBeenCalledWith({
      panelX: 800,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    });
  });

  it("does not fire if cancelled before quiet period", () => {
    const onLearn = vi.fn();
    const timer = new AutoLearnTimer(onLearn);

    timer.start({
      panelX: 800,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    });

    vi.advanceTimersByTime(20_000);
    timer.cancel();
    vi.advanceTimersByTime(30_000);

    expect(onLearn).not.toHaveBeenCalled();
  });

  it("resets timer if start is called again", () => {
    const onLearn = vi.fn();
    const timer = new AutoLearnTimer(onLearn);

    timer.start({
      panelX: 800,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    });

    vi.advanceTimersByTime(30_000);
    expect(onLearn).not.toHaveBeenCalled();

    // Restart with new placement
    timer.start({
      panelX: 900,
      panelY: 200,
      panelWidth: 280,
      panelHeight: 350,
    });

    vi.advanceTimersByTime(AUTO_LEARN_QUIET_PERIOD_MS);

    expect(onLearn).toHaveBeenCalledOnce();
    expect(onLearn).toHaveBeenCalledWith({
      panelX: 900,
      panelY: 200,
      panelWidth: 280,
      panelHeight: 350,
    });
  });

  it("destroy prevents future firing", () => {
    const onLearn = vi.fn();
    const timer = new AutoLearnTimer(onLearn);

    timer.start({
      panelX: 800,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    });

    timer.destroy();
    vi.advanceTimersByTime(AUTO_LEARN_QUIET_PERIOD_MS + 10_000);

    expect(onLearn).not.toHaveBeenCalled();
  });

  it("isRunning returns correct state", () => {
    const timer = new AutoLearnTimer(vi.fn());

    expect(timer.isRunning()).toBe(false);

    timer.start({
      panelX: 800,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    });
    expect(timer.isRunning()).toBe(true);

    timer.cancel();
    expect(timer.isRunning()).toBe(false);
  });
});
