import { LOAD_QUIET_PERIOD_MS, SPA_QUIET_PERIOD_MS, SPA_HARD_CAP_MS } from "../shared/constants";

export class PlacementGate {
  private isOpen = false;
  private loadFired = false;
  private quietTimerHandle: number | null = null;
  private mutationObserver: MutationObserver | null = null;
  private hardCapTimerHandle: number | null = null;
  private isSpaNavigation = false;
  private resolveReady: (() => void) | null = null;

  waitForReady(): Promise<void> {
    if (this.isOpen) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.resolveReady = resolve;

      if (document.readyState === "complete") {
        this.loadFired = true;
        this.startMutationWatching();
      } else {
        const onLoad = (): void => {
          window.removeEventListener("load", onLoad);
          this.loadFired = true;
          this.startMutationWatching();
        };
        window.addEventListener("load", onLoad);
      }
    });
  }

  resetForSpaNavigation(): void {
    this.closeGate();
    this.isSpaNavigation = true;
    this.loadFired = true;

    this.startQuietTimer();

    this.hardCapTimerHandle = window.setTimeout(() => {
      this.hardCapTimerHandle = null;
      this.openGate();
    }, SPA_HARD_CAP_MS);

    this.startMutationWatching();
  }

  destroy(): void {
    if (this.quietTimerHandle !== null) {
      window.clearTimeout(this.quietTimerHandle);
      this.quietTimerHandle = null;
    }

    if (this.hardCapTimerHandle !== null) {
      window.clearTimeout(this.hardCapTimerHandle);
      this.hardCapTimerHandle = null;
    }

    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }

    this.resolveReady = null;
  }

  private closeGate(): void {
    this.isOpen = false;

    if (this.quietTimerHandle !== null) {
      window.clearTimeout(this.quietTimerHandle);
      this.quietTimerHandle = null;
    }

    if (this.hardCapTimerHandle !== null) {
      window.clearTimeout(this.hardCapTimerHandle);
      this.hardCapTimerHandle = null;
    }

    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }
  }

  private openGate(): void {
    if (this.isOpen) {
      return;
    }

    this.isOpen = true;

    if (this.quietTimerHandle !== null) {
      window.clearTimeout(this.quietTimerHandle);
      this.quietTimerHandle = null;
    }

    if (this.hardCapTimerHandle !== null) {
      window.clearTimeout(this.hardCapTimerHandle);
      this.hardCapTimerHandle = null;
    }

    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }

    if (this.resolveReady) {
      this.resolveReady();
      this.resolveReady = null;
    }
  }

  private get quietPeriodMs(): number {
    return this.isSpaNavigation ? SPA_QUIET_PERIOD_MS : LOAD_QUIET_PERIOD_MS;
  }

  private startQuietTimer(): void {
    if (this.quietTimerHandle !== null) {
      window.clearTimeout(this.quietTimerHandle);
    }

    this.quietTimerHandle = window.setTimeout(() => {
      this.quietTimerHandle = null;
      this.openGate();
    }, this.quietPeriodMs);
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

  private hasLayoutMutation(records: MutationRecord[]): boolean {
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
        return true;
      }
    }

    return false;
  }

  private startMutationWatching(): void {
    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
    }

    const body = document.body;
    if (!body) {
      // No body yet, open immediately
      this.openGate();
      return;
    }

    this.startQuietTimer();

    this.mutationObserver = new MutationObserver((records) => {
      if (!this.hasLayoutMutation(records)) {
        return;
      }

      // Reset quiet timer on layout-affecting mutation
      this.startQuietTimer();
    });

    this.mutationObserver.observe(body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class"],
    });
  }
}
