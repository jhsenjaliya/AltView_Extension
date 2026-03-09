import {
  REORGANIZER_PANEL_MIN_WIDTH,
  REORGANIZER_PANEL_MAX_WIDTH,
  REORGANIZER_PANEL_HEADER_HEIGHT,
  REORGANIZER_VIEWPORT_THRESHOLD,
  REORGANIZER_PANEL_ID,
} from "../shared/constants";

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Detect whether the current page is using a dark colour scheme.
 * Google Search sets `data-darkmode="true"` or `html[dark]` in dark mode;
 * we also fall back to the standard `prefers-color-scheme` media query.
 */
function isDarkMode(): boolean {
  const html = document.documentElement;
  if (
    html.getAttribute("data-darkmode") === "true" ||
    html.hasAttribute("dark")
  ) {
    return true;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/**
 * Calculate the ideal panel width given the current viewport width.
 * Linearly scales between MIN and MAX within a reasonable viewport range.
 */
function computePanelWidth(): number {
  const vw = window.innerWidth;
  // Scale linearly: at 1200px viewport -> min width, at 1920px+ -> max width
  const scaleFactor = Math.min(
    1,
    Math.max(0, (vw - REORGANIZER_VIEWPORT_THRESHOLD) / (1920 - REORGANIZER_VIEWPORT_THRESHOLD)),
  );
  return Math.round(
    REORGANIZER_PANEL_MIN_WIDTH +
      scaleFactor * (REORGANIZER_PANEL_MAX_WIDTH - REORGANIZER_PANEL_MIN_WIDTH),
  );
}

/**
 * Build the <style> block injected inside the panel container.
 * All selectors are scoped under `#${REORGANIZER_PANEL_ID}` to avoid leaking.
 */
function buildStyles(dark: boolean): string {
  const bg = dark ? "#303134" : "#ffffff";
  const border = dark ? "#5f6368" : "#dadce0";
  const headerText = dark ? "#e8eaed" : "#202124";
  const shadow = dark ? "rgba(0,0,0,0.3)" : "rgba(0,0,0,0.08)";
  const scrollThumb = dark ? "#5f6368" : "#dadce0";
  const scrollTrack = dark ? "#303134" : "#f1f3f4";

  return `
    #${REORGANIZER_PANEL_ID} {
      position: fixed;
      top: 0;
      right: 0;
      height: calc(100vh - 100px);
      box-sizing: border-box;
      background: ${bg};
      border-left: 1px solid ${border};
      border-radius: 8px;
      box-shadow: 0 1px 6px ${shadow};
      z-index: 2147483640;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      transition: opacity 0.2s ease, transform 0.2s ease;
      font-family: Google Sans, Roboto, Arial, sans-serif;
    }

    #${REORGANIZER_PANEL_ID}.reorganizer-panel--hidden {
      opacity: 0;
      pointer-events: none;
      transform: translateX(20px);
    }

    #${REORGANIZER_PANEL_ID} .reorganizer-header {
      height: ${REORGANIZER_PANEL_HEADER_HEIGHT}px;
      min-height: ${REORGANIZER_PANEL_HEADER_HEIGHT}px;
      display: flex;
      align-items: center;
      padding: 0 16px;
      font-size: 14px;
      font-weight: 500;
      color: ${headerText};
      border-bottom: 1px solid ${border};
      position: sticky;
      top: 0;
      background: ${bg};
      z-index: 1;
      user-select: none;
    }

    #${REORGANIZER_PANEL_ID} .reorganizer-content {
      flex: 1 1 auto;
      overflow-y: auto;
      overflow-x: hidden;
      padding: 12px 16px;
    }

    /* Custom scrollbar */
    #${REORGANIZER_PANEL_ID} .reorganizer-content::-webkit-scrollbar {
      width: 8px;
    }

    #${REORGANIZER_PANEL_ID} .reorganizer-content::-webkit-scrollbar-track {
      background: ${scrollTrack};
      border-radius: 4px;
    }

    #${REORGANIZER_PANEL_ID} .reorganizer-content::-webkit-scrollbar-thumb {
      background: ${scrollThumb};
      border-radius: 4px;
    }

    #${REORGANIZER_PANEL_ID} .reorganizer-content::-webkit-scrollbar-thumb:hover {
      background: ${dark ? "#80868b" : "#bdc1c6"};
    }

    /* Hide on narrow viewports */
    @media (max-width: ${REORGANIZER_VIEWPORT_THRESHOLD - 1}px) {
      #${REORGANIZER_PANEL_ID} {
        display: none !important;
      }
    }
  `;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Create the side panel, append it to `document.body`, and return the
 * `.reorganizer-content` container element (where relocated content is placed).
 *
 * If a panel already exists it is removed first so we always start fresh.
 */
export function createSidePanel(): HTMLElement {
  // Clean up any prior instance
  removeSidePanel();

  const dark = isDarkMode();
  const width = computePanelWidth();

  // Root container
  const panel = document.createElement("div");
  panel.id = REORGANIZER_PANEL_ID;
  panel.style.width = `${width}px`;
  panel.setAttribute("role", "complementary");
  panel.setAttribute("aria-label", "Reorganized search content");
  panel.setAttribute("tabindex", "-1");

  // Scoped styles
  const style = document.createElement("style");
  style.textContent = buildStyles(dark);
  panel.appendChild(style);

  // Header
  const header = document.createElement("div");
  header.className = "reorganizer-header";
  header.textContent = "Additional Information";
  header.setAttribute("role", "heading");
  header.setAttribute("aria-level", "2");
  panel.appendChild(header);

  // Scrollable content area
  const content = document.createElement("div");
  content.className = "reorganizer-content";
  content.setAttribute("role", "region");
  content.setAttribute("aria-label", "Relocated search sections");
  panel.appendChild(content);

  document.body.appendChild(panel);

  // Listen for colour-scheme changes and rebuild styles when needed
  const mqListener = (e: MediaQueryListEvent): void => {
    const styleEl = panel.querySelector("style");
    if (styleEl) {
      styleEl.textContent = buildStyles(e.matches);
    }
  };
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener("change", mqListener);

  // Store listener reference for cleanup
  (panel as unknown as Record<string, unknown>).__mqCleanup = () =>
    mq.removeEventListener("change", mqListener);

  return content;
}

/**
 * Remove the panel from the DOM and clean up event listeners.
 */
export function removeSidePanel(): void {
  const panel = document.getElementById(REORGANIZER_PANEL_ID);
  if (!panel) return;

  // Clean up media-query listener
  const cleanup = (panel as unknown as Record<string, unknown>).__mqCleanup;
  if (typeof cleanup === "function") {
    (cleanup as () => void)();
  }

  panel.remove();
}

/**
 * Return the existing panel element, or `null` if it hasn't been created yet.
 */
export function getSidePanel(): HTMLElement | null {
  return document.getElementById(REORGANIZER_PANEL_ID);
}

/**
 * Recalculate and apply the panel width based on the current viewport size.
 */
export function updatePanelWidth(): void {
  const panel = getSidePanel();
  if (!panel) return;
  panel.style.width = `${computePanelWidth()}px`;
}

/**
 * Returns `true` when the panel exists in the DOM and is not hidden.
 */
export function isPanelVisible(): boolean {
  const panel = getSidePanel();
  if (!panel) return false;
  return !panel.classList.contains("reorganizer-panel--hidden");
}

/**
 * Make the panel visible (remove the hidden modifier class).
 */
export function showPanel(): void {
  const panel = getSidePanel();
  if (!panel) return;
  panel.classList.remove("reorganizer-panel--hidden");
}

/**
 * Hide the panel without removing it from the DOM.
 */
export function hidePanel(): void {
  const panel = getSidePanel();
  if (!panel) return;
  panel.classList.add("reorganizer-panel--hidden");
}
