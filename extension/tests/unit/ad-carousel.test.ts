import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { AdCreative } from "../../src/shared/ad-types";

const makeAd = (id: string): AdCreative => ({
  id, headline: `Ad ${id}`, body: `Body ${id}`,
  clickUrl: `https://example.com/${id}`, advertiser: `Brand ${id}`,
  adSize: { width: 320, height: 280 },
});

import { AdCarouselController } from "../../src/content/ad-carousel";

describe("AdCarouselController", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("initializes with first ad active", () => {
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2")]);
    expect(ctrl.getState().activeIndex).toBe(0);
    expect(ctrl.getState().ads).toHaveLength(2);
  });

  it("advances to next ad on tick", () => {
    const onChange = vi.fn();
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2"), makeAd("3")], { onChange });
    ctrl.start(5000);
    vi.advanceTimersByTime(5000);
    expect(ctrl.getState().activeIndex).toBe(1);
    expect(onChange).toHaveBeenCalledWith(1);
  });

  it("wraps around to first ad after last", () => {
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2")]);
    ctrl.start(5000);
    vi.advanceTimersByTime(5000);
    expect(ctrl.getState().activeIndex).toBe(1);
    vi.advanceTimersByTime(5000);
    expect(ctrl.getState().activeIndex).toBe(0);
  });

  it("pauses and resumes", () => {
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2")]);
    ctrl.start(5000);
    ctrl.pause();
    expect(ctrl.getState().isPaused).toBe(true);
    vi.advanceTimersByTime(10000);
    expect(ctrl.getState().activeIndex).toBe(0);
    ctrl.resume();
    vi.advanceTimersByTime(5000);
    expect(ctrl.getState().activeIndex).toBe(1);
  });

  it("goTo sets specific index", () => {
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2"), makeAd("3")]);
    ctrl.goTo(2);
    expect(ctrl.getState().activeIndex).toBe(2);
  });

  it("next and prev navigate manually", () => {
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2"), makeAd("3")]);
    ctrl.next();
    expect(ctrl.getState().activeIndex).toBe(1);
    ctrl.prev();
    expect(ctrl.getState().activeIndex).toBe(0);
    ctrl.prev();
    expect(ctrl.getState().activeIndex).toBe(2);
  });

  it("does not rotate with single ad", () => {
    const ctrl = new AdCarouselController([makeAd("1")]);
    ctrl.start(5000);
    vi.advanceTimersByTime(15000);
    expect(ctrl.getState().activeIndex).toBe(0);
  });

  it("destroy stops timer", () => {
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2")]);
    ctrl.start(5000);
    ctrl.destroy();
    vi.advanceTimersByTime(10000);
    expect(ctrl.getState().activeIndex).toBe(0);
  });
});
