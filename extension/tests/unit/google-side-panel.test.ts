import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  createSidePanel,
  removeSidePanel,
  getSidePanel,
  isPanelVisible,
  showPanel,
  hidePanel,
} from "../../src/content/google-side-panel";
import { REORGANIZER_PANEL_ID } from "../../src/shared/constants";

// ---------------------------------------------------------------------------
// Environment helpers
// ---------------------------------------------------------------------------

/**
 * jsdom does not implement `window.matchMedia` — stub it so the module can
 * call `isDarkMode()` and register a media-query listener without throwing.
 */
function stubMatchMedia(): void {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("google-side-panel", () => {
  beforeEach(() => {
    stubMatchMedia();
    // Ensure a clean DOM before every test
    document.body.innerHTML = "";
  });

  afterEach(() => {
    // Remove any leftover panel elements
    const el = document.getElementById(REORGANIZER_PANEL_ID);
    if (el) el.remove();
  });

  // 1.
  it("createSidePanel creates a panel element with the correct ID in document.body", () => {
    createSidePanel();

    const panel = document.getElementById(REORGANIZER_PANEL_ID);
    expect(panel).not.toBeNull();
    expect(panel!.parentElement).toBe(document.body);
  });

  // 2.
  it("createSidePanel returns the content container element", () => {
    const content = createSidePanel();

    expect(content).toBeInstanceOf(HTMLElement);
    expect(content.classList.contains("reorganizer-content")).toBe(true);
  });

  // 3.
  it("createSidePanel removes an existing panel before creating a new one", () => {
    const firstContent = createSidePanel();
    const firstPanel = document.getElementById(REORGANIZER_PANEL_ID);
    expect(firstPanel).not.toBeNull();

    const secondContent = createSidePanel();

    // Only one panel should exist in the DOM
    const panels = document.querySelectorAll(`#${REORGANIZER_PANEL_ID}`);
    expect(panels.length).toBe(1);

    // The returned content container should be a fresh element
    expect(secondContent).not.toBe(firstContent);
  });

  // 4.
  it("removeSidePanel removes the panel from the DOM", () => {
    createSidePanel();
    expect(document.getElementById(REORGANIZER_PANEL_ID)).not.toBeNull();

    removeSidePanel();
    expect(document.getElementById(REORGANIZER_PANEL_ID)).toBeNull();
  });

  // 5.
  it("getSidePanel returns null when no panel exists", () => {
    expect(getSidePanel()).toBeNull();
  });

  // 6.
  it("getSidePanel returns the panel element when it exists", () => {
    createSidePanel();

    const panel = getSidePanel();
    expect(panel).not.toBeNull();
    expect(panel!.id).toBe(REORGANIZER_PANEL_ID);
  });

  // 7.
  it("isPanelVisible returns false when no panel exists", () => {
    expect(isPanelVisible()).toBe(false);
  });

  // 8.
  it("hidePanel / showPanel toggles the visibility class", () => {
    createSidePanel();

    // Panel should be visible right after creation
    expect(isPanelVisible()).toBe(true);

    hidePanel();
    const panel = getSidePanel()!;
    expect(panel.classList.contains("reorganizer-panel--hidden")).toBe(true);
    expect(isPanelVisible()).toBe(false);

    showPanel();
    expect(panel.classList.contains("reorganizer-panel--hidden")).toBe(false);
    expect(isPanelVisible()).toBe(true);
  });

  // 9.
  it("panel has ARIA attributes (role='complementary', aria-label)", () => {
    createSidePanel();

    const panel = document.getElementById(REORGANIZER_PANEL_ID)!;
    expect(panel.getAttribute("role")).toBe("complementary");
    expect(panel.getAttribute("aria-label")).toBeTruthy();
  });

  // 10.
  it('panel has a sticky header with "Additional Information" text', () => {
    createSidePanel();

    const panel = document.getElementById(REORGANIZER_PANEL_ID)!;
    const header = panel.querySelector(".reorganizer-header");

    expect(header).not.toBeNull();
    expect(header!.textContent).toBe("Additional Information");
    // The header has role="heading" in the source
    expect(header!.getAttribute("role")).toBe("heading");
  });
});
