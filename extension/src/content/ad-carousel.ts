import type { AdCreative, AdCarouselState } from "../shared/ad-types";
import {
  AD_CAROUSEL_TRANSITION_MS,
  AD_CAROUSEL_RESUME_DELAY_MS,
} from "../shared/constants";

interface CarouselOptions {
  onChange?: (index: number) => void;
}

export class AdCarouselController {
  private state: AdCarouselState;
  private timer: ReturnType<typeof setInterval> | null = null;
  private resumeTimer: ReturnType<typeof setTimeout> | null = null;
  private onChange?: (index: number) => void;

  constructor(ads: AdCreative[], options?: CarouselOptions) {
    this.state = {
      ads,
      activeIndex: 0,
      isPaused: false,
      rotationIntervalMs: 10000,
    };
    this.onChange = options?.onChange;
  }

  getState(): Readonly<AdCarouselState> {
    return this.state;
  }

  getActiveAd(): AdCreative | null {
    return this.state.ads[this.state.activeIndex] ?? null;
  }

  start(intervalMs: number): void {
    this.state.rotationIntervalMs = intervalMs;
    this.stopTimer();
    if (this.state.ads.length <= 1) return;
    this.timer = setInterval(() => {
      if (!this.state.isPaused) {
        this.advanceIndex(1);
      }
    }, intervalMs);
  }

  pause(): void {
    this.state.isPaused = true;
    this.clearResumeTimer();
  }

  resume(): void {
    this.state.isPaused = false;
    this.clearResumeTimer();
  }

  pauseWithAutoResume(): void {
    this.pause();
    this.clearResumeTimer();
    this.resumeTimer = setTimeout(() => {
      this.resume();
    }, AD_CAROUSEL_RESUME_DELAY_MS);
  }

  next(): void {
    this.advanceIndex(1);
    this.pauseWithAutoResume();
  }

  prev(): void {
    this.advanceIndex(-1);
    this.pauseWithAutoResume();
  }

  goTo(index: number): void {
    const len = this.state.ads.length;
    if (len === 0) return;
    this.state.activeIndex = ((index % len) + len) % len;
    this.onChange?.(this.state.activeIndex);
    this.pauseWithAutoResume();
  }

  destroy(): void {
    this.stopTimer();
    this.clearResumeTimer();
  }

  private advanceIndex(delta: number): void {
    const len = this.state.ads.length;
    if (len <= 1) return;
    this.state.activeIndex = ((this.state.activeIndex + delta) % len + len) % len;
    this.onChange?.(this.state.activeIndex);
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private clearResumeTimer(): void {
    if (this.resumeTimer !== null) {
      clearTimeout(this.resumeTimer);
      this.resumeTimer = null;
    }
  }
}

export function getCarouselTransitionMs(): number {
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    return 0;
  }
  return AD_CAROUSEL_TRANSITION_MS;
}
