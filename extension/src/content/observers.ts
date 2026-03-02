import { DETECTION_DEBOUNCE_MS, SCROLL_REDETECT_STEP_PX } from "../shared/constants";

export class DetectionObservers {
  private mutationObserver: MutationObserver | null = null;
  private timer: number | null = null;
  private readonly callback: () => void;
  private readonly debounceMs: number;
  private lastScrollX = 0;
  private lastScrollY = 0;
  private pendingHiddenRun = false;
  private pendingFollowupRun = false;

  private readonly onResize = (): void => {
    this.schedule();
  };

  private readonly onVisibilityChange = (): void => {
    if (!document.hidden) {
      this.schedule();
    }
  };

  private readonly onScroll = (): void => {
    const deltaX = Math.abs(window.scrollX - this.lastScrollX);
    const deltaY = Math.abs(window.scrollY - this.lastScrollY);
    const thresholdX = Math.max(
      SCROLL_REDETECT_STEP_PX,
      Math.floor(window.innerWidth * 0.4),
    );
    const thresholdY = Math.max(
      SCROLL_REDETECT_STEP_PX,
      Math.floor(window.innerHeight * 0.85),
    );

    if (deltaX < thresholdX && deltaY < thresholdY) {
      return;
    }

    this.lastScrollX = window.scrollX;
    this.lastScrollY = window.scrollY;
    this.schedule();
  };

  constructor(callback: () => void, debounceMs = DETECTION_DEBOUNCE_MS) {
    this.callback = callback;
    this.debounceMs = debounceMs;
  }

  private schedule(): void {
    if (document.hidden) {
      this.pendingHiddenRun = true;
      return;
    }

    if (this.timer !== null) {
      this.pendingFollowupRun = true;
      return;
    }

    this.timer = window.setTimeout(() => {
      this.timer = null;
      const shouldRunAgain = this.pendingFollowupRun;
      this.pendingFollowupRun = false;
      this.pendingHiddenRun = false;
      this.callback();

      if (shouldRunAgain) {
        this.schedule();
      }
    }, this.debounceMs);
  }

  private isInjectedNode(node: Node | null): boolean {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) {
      return false;
    }

    const element = node as Element;
    return Boolean(
      element.closest("[data-myspace-assistant]") ||
        element.closest("[data-myspace-assistant-debug]"),
    );
  }

  private hasMeaningfulMutation(records: MutationRecord[]): boolean {
    for (const record of records) {
      if (record.type === "childList") {
        const hasRealAdded = Array.from(record.addedNodes).some(
          (node) => !this.isInjectedNode(node),
        );
        const hasRealRemoved = Array.from(record.removedNodes).some(
          (node) => !this.isInjectedNode(node),
        );

        if (hasRealAdded || hasRealRemoved) {
          return true;
        }
        continue;
      }

      if (record.type === "attributes") {
        const target = record.target as Element | null;
        if (!target || this.isInjectedNode(target)) {
          continue;
        }
        if (record.attributeName === "class" || record.attributeName === "style") {
          return true;
        }
      }
    }

    return false;
  }

  start(): void {
    const body = document.body;
    if (!body) {
      return;
    }

    this.lastScrollX = window.scrollX;
    this.lastScrollY = window.scrollY;

    this.mutationObserver = new MutationObserver((records) => {
      if (!this.hasMeaningfulMutation(records)) {
        return;
      }
      this.schedule();
    });

    this.mutationObserver.observe(body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class"],
    });

    window.addEventListener("resize", this.onResize, { passive: true });
    window.addEventListener("scroll", this.onScroll, { passive: true });
    document.addEventListener("visibilitychange", this.onVisibilityChange);
  }

  stop(): void {
    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }

    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("scroll", this.onScroll);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);

    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.pendingFollowupRun = false;
    this.pendingHiddenRun = false;
  }
}
