import { DETECTION_DEBOUNCE_MS } from "../shared/constants";

export class DetectionObservers {
  private mutationObserver: MutationObserver | null = null;
  private timer: number | null = null;
  private readonly callback: (immediate?: boolean) => void;
  private readonly debounceMs: number;
  private pendingFollowupRun = false;
  private lastUrl = typeof window !== "undefined" ? window.location.href : "";
  private lastSectionScrollY = typeof window !== "undefined" ? window.scrollY : 0;
  private originalPushState: typeof history.pushState | null = null;
  private wrappedPushState: typeof history.pushState | null = null;
  private originalReplaceState: typeof history.replaceState | null = null;
  private wrappedReplaceState: typeof history.replaceState | null = null;
  private running = false;
  private urlWatched = false;

  private readonly onResize = (): void => {
    if (typeof window !== "undefined") {
      this.lastSectionScrollY = window.scrollY;
    }
    this.schedule();
  };

  private readonly onVisibilityChange = (): void => {
    if (!document.hidden) {
      this.schedule();
    }
  };

  private triggerImmediate(urlChanged = false): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.pendingFollowupRun = false;
    this.callback(urlChanged);
  }

  private readonly onUrlEvent = (): void => {
    if (typeof window !== "undefined" && window.location.href !== this.lastUrl) {
      this.lastUrl = window.location.href;
      this.lastSectionScrollY = window.scrollY;
      this.triggerImmediate(true);
    }
  };

  private readonly onScroll = (): void => {
    const deltaY = Math.abs(window.scrollY - this.lastSectionScrollY);
    const threshold = Math.max(400, Math.floor(window.innerHeight * 1.25));
    if (deltaY < threshold) {
      return;
    }
    this.lastSectionScrollY = window.scrollY;
    this.schedule();
  };

  constructor(callback: (immediate?: boolean) => void, debounceMs = DETECTION_DEBOUNCE_MS) {
    this.callback = callback;
    this.debounceMs = debounceMs;
  }

  private schedule(): void {
    if (document.hidden) {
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
      this.callback();

      if (shouldRunAgain) {
        this.schedule();
      }
    }, this.debounceMs);
  }

  private matchesNodeOrAncestor(node: Node | null, selector: string): boolean {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) {
      return false;
    }

    const element = node as Element;
    if (typeof element.matches === "function") {
      try {
        if (element.matches(selector)) return true;
      } catch {
        // Ignore invalid selector checks on exotic nodes.
      }
    }

    if (typeof element.closest === "function") {
      try {
        return Boolean(element.closest(selector));
      } catch {
        return false;
      }
    }

    return false;
  }

  private isInjectedNode(node: Node | null): boolean {
    const target = node && node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    if (this.matchesNodeOrAncestor(target, "[data-altview-local-ai]")) return true;
    return this.matchesNodeOrAncestor(
      target,
      "[data-myspace-assistant], [data-myspace-assistant-debug], [data-myspace-managed], .myspace-ai-rail",
    );
  }

  private isExtensionOverlayNode(node: Node | null): boolean {
    const target = node && node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    if (this.matchesNodeOrAncestor(target, "[data-altview-local-ai]")) return true;
    return this.matchesNodeOrAncestor(
      target,
      "[data-myspace-assistant], [data-myspace-assistant-debug], #myspace-google-search-options, #myspace-google-side, .myspace-ai-rail",
    );
  }

  private hasUrgentMutation(records: MutationRecord[]): boolean {
    const isGoogle =
      typeof window !== "undefined" &&
      Boolean(
        window.location.hostname === "www.google.com" ||
          window.location.hostname.endsWith(".google.com") ||
          window.location.hostname === "localhost" ||
          window.location.hostname === "127.0.0.1",
      );

    const urgentHeadingRe = /^(?:people\s+also\s+(?:ask|search\s+for)|related\s+searches|find\s+related\s+products\s*(?:&|and)\s*services)$/i;

    for (const record of records) {
      if (record.type === "childList") {
        if (this.isExtensionOverlayNode(record.target)) {
          continue;
        }
        const added = record.addedNodes;
        for (let i = 0; i < added.length; i += 1) {
          const node = added[i];
          if (!node || node.nodeType !== Node.ELEMENT_NODE || this.isExtensionOverlayNode(node)) {
            continue;
          }
          const el = node as Element;
          if (
            el.id === "ai-overview-block" ||
            el.classList?.contains("ai-overview-container") ||
            el.getAttribute?.("data-attrid") === "AIOverview"
          ) {
            return true;
          }

          if (isGoogle) {
            if (
              el.id === "Odp5De" ||
              el.id === "search" ||
              el.id === "rcnt" ||
              el.classList?.contains("hdzaWe") ||
              el.classList?.contains("M8OgIe") ||
              el.classList?.contains("GcKpu")
            ) {
              return true;
            }
            if (el.matches('h2, h3, [role="heading"]') && urgentHeadingRe.test((el.textContent || "").trim())) {
              return true;
            }
            if (el.childElementCount > 0) {
              const headings = el.querySelectorAll('h2, h3, [role="heading"]');
              for (let j = 0; j < headings.length; j += 1) {
                if (urgentHeadingRe.test((headings[j].textContent || "").trim())) {
                  return true;
                }
              }
              if (
                el.querySelector?.(
                  '#Odp5De, #ai-overview-block, .ai-overview-container, .hdzaWe, .M8OgIe, .GcKpu, [data-attrid="AIOverview"], [data-attnms]',
                )
              ) {
                return true;
              }
            }
          }
        }
      }
    }
    return false;
  }

  private hasMeaningfulMutation(records: MutationRecord[]): boolean {
    for (const record of records) {
      if (record.type === "childList") {
        const added = record.addedNodes;
        for (let i = 0; i < added.length; i += 1) {
          if (!this.isInjectedNode(added[i])) return true;
        }
        const removed = record.removedNodes;
        for (let i = 0; i < removed.length; i += 1) {
          if (!this.isInjectedNode(removed[i])) return true;
        }
        continue;
      }

      if (record.type === "attributes") {
        const target = record.target as Element | null;
        if (!target || this.isInjectedNode(target)) {
          continue;
        }
        if (this.matchesNodeOrAncestor(target, "g-scrolling-carousel")) {
          continue;
        }
        if (record.attributeName === "class" || record.attributeName === "style") {
          return true;
        }
      }
    }

    return false;
  }

  /** True while the DOM, viewport and URL are all watched (start() ran and stop() has not). */
  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running || this.mutationObserver !== null) {
      this.stop();
    }

    const root = document.documentElement || document.body;
    if (!root) {
      return;
    }

    this.running = true;

    if (typeof window !== "undefined") {
      this.lastSectionScrollY = window.scrollY;
    }

    this.mutationObserver = new MutationObserver((records) => {
      if (typeof window !== "undefined" && window.location.href !== this.lastUrl) {
        this.lastUrl = window.location.href;
        this.triggerImmediate(true);
        return;
      }
      if (this.hasUrgentMutation(records)) {
        this.triggerImmediate();
        return;
      }
      if (!this.hasMeaningfulMutation(records)) {
        return;
      }
      this.schedule();
    });

    this.mutationObserver.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class"],
    });

    window.addEventListener("resize", this.onResize, { passive: true });
    window.addEventListener("scroll", this.onScroll, { passive: true });
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.startUrlWatch();
  }

  /**
   * Stops watching the DOM and viewport but keeps watching the URL, for a page that shows
   * nothing now yet may qualify after a same-document navigation.
   */
  watchUrlOnly(): void {
    this.stopDomWatch();
    this.startUrlWatch();
  }

  stop(): void {
    this.stopDomWatch();
    this.stopUrlWatch();
  }

  private stopDomWatch(): void {
    this.running = false;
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
  }

  private startUrlWatch(): void {
    if (typeof window !== "undefined") {
      this.lastUrl = window.location.href;
    }
    if (this.urlWatched) {
      return;
    }
    this.urlWatched = true;
    window.addEventListener("popstate", this.onUrlEvent);
    window.addEventListener("hashchange", this.onUrlEvent);
    // The Navigation API reports the page's own pushState/replaceState calls, which the
    // history wrappers below cannot see from the content script's isolated world.
    navigationApi()?.addEventListener("currententrychange", this.onUrlEvent);

    try {
      if (typeof history !== "undefined") {
        const originalPushState = history.pushState;
        this.originalPushState = originalPushState;
        this.wrappedPushState = (...args) => {
          const res = originalPushState.apply(history, args);
          this.onUrlEvent();
          return res;
        };
        history.pushState = this.wrappedPushState;
        const originalReplaceState = history.replaceState;
        this.originalReplaceState = originalReplaceState;
        this.wrappedReplaceState = (...args) => {
          const res = originalReplaceState.apply(history, args);
          this.onUrlEvent();
          return res;
        };
        history.replaceState = this.wrappedReplaceState;
      }
    } catch {
      // Ignore if history cannot be wrapped
    }
  }

  private stopUrlWatch(): void {
    if (!this.urlWatched) {
      return;
    }
    this.urlWatched = false;
    window.removeEventListener("popstate", this.onUrlEvent);
    window.removeEventListener("hashchange", this.onUrlEvent);
    navigationApi()?.removeEventListener("currententrychange", this.onUrlEvent);

    try {
      if (this.originalPushState && typeof history !== "undefined") {
        if (history.pushState === this.wrappedPushState) {
          history.pushState = this.originalPushState;
        }
        this.originalPushState = null;
        this.wrappedPushState = null;
      }
      if (this.originalReplaceState && typeof history !== "undefined") {
        if (history.replaceState === this.wrappedReplaceState) {
          history.replaceState = this.originalReplaceState;
        }
        this.originalReplaceState = null;
        this.wrappedReplaceState = null;
      }
    } catch {
      // Ignore
    }
  }
}

function navigationApi(): EventTarget | null {
  const nav = typeof window !== "undefined" ? (window as { navigation?: unknown }).navigation : undefined;
  return nav instanceof EventTarget ? nav : null;
}
