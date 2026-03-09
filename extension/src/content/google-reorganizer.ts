import {
  REORGANIZER_DEBOUNCE_MS,
  REORGANIZER_GOOGLE_SEARCH_PATH,
  REORGANIZER_VIEWPORT_THRESHOLD,
} from "../shared/constants";
import { getUserPreferences } from "../shared/storage";
import {
  getReorganizerState,
  saveReorganizerState,
} from "../shared/storage";
import { detectGoogleSearchSections } from "./google-detector";
import {
  createSidePanel,
  removeSidePanel,
  getSidePanel,
  updatePanelWidth,
  showPanel,
  hidePanel,
} from "./google-side-panel";
import {
  relocateSections,
  restoreAllSections,
  getRelocationCount,
  clearRelocations,
} from "./google-relocator";

// ---------------------------------------------------------------------------
// Google Search URL detection
// ---------------------------------------------------------------------------

function isGoogleSearchPage(): boolean {
  const hostname = window.location.hostname;
  const pathname = window.location.pathname;

  return (
    (hostname === "www.google.com" ||
      hostname.endsWith(".google.com") ||
      hostname === "google.com") &&
    pathname.startsWith(REORGANIZER_GOOGLE_SEARCH_PATH)
  );
}

// ---------------------------------------------------------------------------
// GoogleReorganizer class
// ---------------------------------------------------------------------------

export class GoogleReorganizer {
  private enabled = true;
  private active = false;
  private panelContent: HTMLElement | null = null;
  private mutationObserver: MutationObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private debounceTimer: number | null = null;
  private navigationListener: (() => void) | null = null;
  private destroyed = false;

  /**
   * Initialize the reorganizer. Checks if we're on a Google Search page,
   * loads state, and runs initial detection if enabled.
   */
  async start(): Promise<void> {
    if (this.destroyed) return;

    try {
      if (!isGoogleSearchPage()) {
        return;
      }
    } catch {
      return; // URL parsing failed, not a Google page
    }

    // Load preferences and state
    try {
      const [prefs, state] = await Promise.all([
        getUserPreferences(),
        getReorganizerState(),
      ]);

      this.enabled = prefs.reorganizerEnabled && state.enabled;
    } catch {
      this.enabled = true; // Default to enabled on error
    }

    if (!this.enabled) {
      return;
    }

    this.active = true;
    this.runDetectionAndRelocation();
    this.setupObservers();
    this.setupNavigationListener();
    this.updateSessionStats();
  }

  /**
   * Run the core detection and relocation cycle.
   */
  private runDetectionAndRelocation(): void {
    if (!this.enabled || this.destroyed) return;

    try {
      const result = detectGoogleSearchSections();

      if (result.sections.length === 0) {
        // No target sections found — clean up any existing panel
        if (getSidePanel()) {
          restoreAllSections();
          removeSidePanel();
          this.panelContent = null;
        }
        return;
      }

      // Create panel if not exists
      if (!this.panelContent) {
        this.panelContent = createSidePanel();
      }

      // Clear existing relocations before re-running
      restoreAllSections();
      const contentEl = this.panelContent;
      if (contentEl) {
        contentEl.innerHTML = "";
      }

      // Relocate detected sections
      relocateSections(result.sections, this.panelContent);

      // Update stats
      void saveReorganizerState({
        itemsMovedTotal: getRelocationCount(),
        lastActiveAt: new Date().toISOString(),
      }).catch(() => {
        // Non-critical, ignore
      });
    } catch (error) {
      console.warn("[xspace-reorganizer] Detection/relocation cycle failed:", error);
    }
  }

  /**
   * Set up MutationObserver to watch for dynamically injected content.
   */
  private setupObservers(): void {
    // MutationObserver: watch for new content in search results
    const searchContainer =
      document.querySelector("#rso") ??
      document.querySelector("#search") ??
      document.querySelector("#main");

    if (searchContainer) {
      this.mutationObserver = new MutationObserver(() => {
        this.debouncedRerun();
      });

      this.mutationObserver.observe(searchContainer, {
        childList: true,
        subtree: true,
      });
    }

    // ResizeObserver: handle viewport changes
    this.resizeObserver = new ResizeObserver(() => {
      this.handleResize();
    });
    this.resizeObserver.observe(document.documentElement);
  }

  /**
   * Listen for SPA-style navigation (Google uses History API).
   */
  private setupNavigationListener(): void {
    const handler = (): void => {
      if (this.destroyed) return;

      if (isGoogleSearchPage()) {
        // Re-run detection after a short delay to let DOM settle
        window.setTimeout(() => {
          if (!this.destroyed) {
            this.runDetectionAndRelocation();
          }
        }, 300);
      } else {
        // Left Google Search — clean up
        this.cleanup();
      }
    };

    window.addEventListener("popstate", handler);
    this.navigationListener = handler;

    // Also intercept pushState/replaceState
    const originalPushState = history.pushState.bind(history);
    const originalReplaceState = history.replaceState.bind(history);

    history.pushState = (...args: Parameters<typeof history.pushState>) => {
      originalPushState(...args);
      handler();
    };

    history.replaceState = (...args: Parameters<typeof history.replaceState>) => {
      originalReplaceState(...args);
      handler();
    };
  }

  /**
   * Debounced re-run of detection to avoid excessive processing
   * during rapid DOM mutations.
   */
  private debouncedRerun(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      if (!this.destroyed && this.enabled) {
        this.runDetectionAndRelocation();
      }
    }, REORGANIZER_DEBOUNCE_MS);
  }

  /**
   * Handle viewport resize events.
   */
  private handleResize(): void {
    const panelExists = getSidePanel() !== null;

    if (window.innerWidth < REORGANIZER_VIEWPORT_THRESHOLD) {
      if (panelExists) {
        hidePanel();
        // Temporarily restore originals so content is visible
        restoreAllSections();
      }
    } else {
      if (panelExists) {
        showPanel();
        updatePanelWidth();
        // Re-run relocation since we restored originals when hiding
        this.runDetectionAndRelocation();
      } else if (this.enabled) {
        // Panel was never created or was removed — try again
        this.runDetectionAndRelocation();
      }
    }
  }

  /**
   * Enable the reorganizer.
   */
  async enable(): Promise<void> {
    this.enabled = true;
    await saveReorganizerState({ enabled: true });
    this.runDetectionAndRelocation();
    this.setupObservers();
  }

  /**
   * Disable the reorganizer and restore original layout.
   */
  async disable(): Promise<void> {
    this.enabled = false;
    await saveReorganizerState({ enabled: false });
    this.cleanup();
  }

  /**
   * Toggle the reorganizer on/off.
   */
  async toggle(): Promise<boolean> {
    if (this.enabled) {
      await this.disable();
    } else {
      await this.enable();
    }
    return this.enabled;
  }

  /**
   * Force a re-run of detection and relocation.
   */
  refresh(): void {
    if (!this.enabled) return;
    this.runDetectionAndRelocation();
  }

  /**
   * Get current status info for the popup.
   */
  getStatus(): { enabled: boolean; itemsMoved: number; active: boolean } {
    return {
      enabled: this.enabled,
      itemsMoved: getRelocationCount(),
      active: this.active && this.enabled,
    };
  }

  /**
   * Clean up relocations and panel without disabling.
   */
  private cleanup(): void {
    restoreAllSections();
    removeSidePanel();
    this.panelContent = null;
    this.stopObservers();
  }

  /**
   * Stop all observers.
   */
  private stopObservers(): void {
    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  /**
   * Update session statistics.
   */
  private updateSessionStats(): void {
    void getReorganizerState()
      .then((state) => {
        void saveReorganizerState({
          sessionCount: state.sessionCount + 1,
          lastActiveAt: new Date().toISOString(),
        });
      })
      .catch(() => {
        // Non-critical
      });
  }

  /**
   * Full teardown — disconnect everything and restore.
   */
  destroy(): void {
    this.destroyed = true;
    this.cleanup();

    if (this.navigationListener) {
      window.removeEventListener("popstate", this.navigationListener);
      this.navigationListener = null;
    }

    clearRelocations();
  }
}

// Singleton instance for message handling
let reorganizerInstance: GoogleReorganizer | null = null;

/**
 * Get or create the singleton reorganizer instance.
 */
export function getReorganizerInstance(): GoogleReorganizer {
  if (!reorganizerInstance) {
    reorganizerInstance = new GoogleReorganizer();
  }
  return reorganizerInstance;
}

/**
 * Initialize the Google Search Reorganizer.
 * Called from the content script entry point.
 */
export async function initGoogleReorganizer(): Promise<void> {
  const instance = getReorganizerInstance();
  await instance.start();

  // Listen for messages from popup/background
  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === "REORGANIZER_TOGGLE") {
        void instance.toggle().then((enabled) => {
          sendResponse({ ok: true, enabled, itemsMoved: instance.getStatus().itemsMoved });
        });
        return true; // Async response
      }

      if (message?.type === "REORGANIZER_GET_STATUS") {
        sendResponse({ ok: true, ...instance.getStatus() });
        return false;
      }

      if (message?.type === "REORGANIZER_REFRESH") {
        instance.refresh();
        sendResponse({ ok: true, itemsMoved: instance.getStatus().itemsMoved });
        return false;
      }

      return false;
    });
  }
}
