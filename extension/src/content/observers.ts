import { DETECTION_DEBOUNCE_MS, SCROLL_REDETECT_STEP_PX } from "../shared/constants";

export class DetectionObservers {
  private mutationObserver: MutationObserver | null = null;
  private timer: number | null = null;
  private readonly callback: () => void;
  private readonly debounceMs: number;
  private readonly onSpaNavigation?: () => void;
  private lastScrollX = 0;
  private lastScrollY = 0;
  private pendingHiddenRun = false;
  private pendingFollowupRun = false;

  private originalPushState: History["pushState"] | null = null;
  private originalReplaceState: History["replaceState"] | null = null;
  private lastUrl = "";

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
      Math.floor(window.innerHeight * 0.4),
    );

    if (deltaX < thresholdX && deltaY < thresholdY) {
      return;
    }

    this.lastScrollX = window.scrollX;
    this.lastScrollY = window.scrollY;
    this.schedule();
  };

  private readonly onPopState = (): void => {
    this.checkUrlChange();
  };

  constructor(
    callback: () => void,
    debounceMs = DETECTION_DEBOUNCE_MS,
    onSpaNavigation?: () => void,
  ) {
    this.callback = callback;
    this.debounceMs = debounceMs;
    this.onSpaNavigation = onSpaNavigation;
  }

  private checkUrlChange(): void {
    const currentUrl = window.location.href;
    if (currentUrl !== this.lastUrl) {
      this.lastUrl = currentUrl;
      this.onSpaNavigation?.();
    }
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
    this.lastUrl = window.location.href;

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

    // Patch History API for SPA navigation detection
    if (this.onSpaNavigation) {
      this.originalPushState = history.pushState.bind(history);
      this.originalReplaceState = history.replaceState.bind(history);

      const self = this;
      history.pushState = function (...args: Parameters<History["pushState"]>) {
        self.originalPushState!(...args);
        self.checkUrlChange();
      };
      history.replaceState = function (...args: Parameters<History["replaceState"]>) {
        self.originalReplaceState!(...args);
        self.checkUrlChange();
      };

      window.addEventListener("popstate", this.onPopState);
    }
  }

  stop(): void {
    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }

    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("scroll", this.onScroll);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);

    // Restore History API
    if (this.originalPushState) {
      history.pushState = this.originalPushState;
      this.originalPushState = null;
    }
    if (this.originalReplaceState) {
      history.replaceState = this.originalReplaceState;
      this.originalReplaceState = null;
    }
    if (this.onSpaNavigation) {
      window.removeEventListener("popstate", this.onPopState);
    }

    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.pendingFollowupRun = false;
    this.pendingHiddenRun = false;
  }
}
