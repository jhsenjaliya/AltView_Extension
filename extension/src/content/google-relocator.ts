import { REORGANIZER_HIDDEN_CLASS } from "../shared/constants";
import type {
  DetectedSection,
  RelocationRecord,
  ReorganizerSectionType,
} from "../shared/types";

// ---------------------------------------------------------------------------
// Internal state
// ---------------------------------------------------------------------------

const relocations: RelocationRecord[] = [];
let nextId = 0;

// ---------------------------------------------------------------------------
// Section label helpers
// ---------------------------------------------------------------------------

const SECTION_LABELS: Record<ReorganizerSectionType, string> = {
  "ai-overview": "AI Overview",
  "people-also-ask": "People Also Ask",
};

function createSectionLabel(sectionType: ReorganizerSectionType): HTMLElement {
  const label = document.createElement("div");
  label.className = "reorganizer-section-label";
  label.textContent = SECTION_LABELS[sectionType];
  return label;
}

// ---------------------------------------------------------------------------
// Click delegation
// ---------------------------------------------------------------------------

/**
 * Set up event delegation so that clicks on the cloned element are
 * forwarded to the corresponding element in the hidden original.
 *
 * This is necessary because `cloneNode(true)` copies the DOM tree but
 * does NOT copy JavaScript event listeners that Google attached.
 */
function setupClickDelegation(
  clone: HTMLElement,
  original: HTMLElement,
): void {
  clone.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    // Build a path from clone root to the clicked element
    const path: number[] = [];
    let current: HTMLElement | null = target;
    while (current && current !== clone) {
      const parent: HTMLElement | null = current.parentElement;
      if (!parent) break;
      const index = Array.from(parent.children).indexOf(current);
      path.unshift(index);
      current = parent;
    }

    // Walk the same path in the original element
    let originalTarget: HTMLElement = original;
    for (const childIndex of path) {
      const child = originalTarget.children[childIndex] as HTMLElement | undefined;
      if (!child) return; // Path doesn't match, bail
      originalTarget = child;
    }

    // Forward the click to the original
    try {
      originalTarget.click();
    } catch {
      // Original element may have been removed by Google, ignore
    }
  });

  // Also handle links directly — open in new tab context
  clone.addEventListener("click", (event) => {
    const anchor = (event.target as HTMLElement)?.closest?.("a");
    if (anchor?.href) {
      // Let the browser handle anchor clicks normally
      return;
    }
  });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Relocate a detected section from the Google Search page into the
 * side panel content container.
 *
 * 1. Store original position (parent, nextSibling)
 * 2. Deep-clone the element
 * 3. Wrap clone in a container div
 * 4. Append to panel content area
 * 5. Hide original with display:none + marker class
 *
 * Returns the RelocationRecord for tracking.
 */
export function relocateSection(
  section: DetectedSection,
  panelContent: HTMLElement,
): RelocationRecord {
  const { element, sectionType } = section;
  const originalParent = element.parentElement as HTMLElement;
  const originalNextSibling = element.nextSibling;

  // Deep clone
  const clone = element.cloneNode(true) as HTMLElement;

  // Adapt images to panel width
  const images = clone.querySelectorAll("img");
  for (const img of images) {
    img.style.maxWidth = "100%";
    img.style.height = "auto";
  }

  // Create wrapper
  const wrapper = document.createElement("div");
  wrapper.className = "reorganizer-section-wrapper";
  wrapper.appendChild(createSectionLabel(sectionType));
  wrapper.appendChild(clone);

  // Set up click delegation
  setupClickDelegation(clone, element);

  // Append to panel
  panelContent.appendChild(wrapper);

  // Hide original (NEVER remove)
  element.style.display = "none";
  element.classList.add(REORGANIZER_HIDDEN_CLASS);

  // Create record
  const record: RelocationRecord = {
    id: `reorg-${nextId++}`,
    original: element,
    clone,
    originalParent,
    originalNextSibling,
    sectionType,
  };

  relocations.push(record);
  return record;
}

/**
 * Relocate multiple detected sections to the panel, maintaining
 * their original relative order.
 */
export function relocateSections(
  sections: DetectedSection[],
  panelContent: HTMLElement,
): RelocationRecord[] {
  const records: RelocationRecord[] = [];
  for (const section of sections) {
    try {
      const record = relocateSection(section, panelContent);
      records.push(record);
    } catch (error) {
      console.warn(
        "[xspace-reorganizer] Failed to relocate section:",
        error,
      );
    }
  }
  return records;
}

/**
 * Restore ALL relocated sections to their original positions.
 *
 * 1. Show hidden originals (remove display:none)
 * 2. Remove reorganizer-hidden class
 * 3. Clear stored references
 */
export function restoreAllSections(): void {
  for (const record of relocations) {
    try {
      // Restore original visibility
      record.original.style.display = "";
      record.original.classList.remove(REORGANIZER_HIDDEN_CLASS);
    } catch {
      // Element may have been removed by Google's own DOM updates
    }
  }

  // Clear records
  relocations.length = 0;
}

/**
 * Get the count of currently relocated sections.
 */
export function getRelocationCount(): number {
  return relocations.length;
}

/**
 * Get a copy of all current relocation records.
 */
export function getRelocations(): readonly RelocationRecord[] {
  return relocations;
}

/**
 * Clean up all internal state without restoring originals.
 * Used during teardown.
 */
export function clearRelocations(): void {
  relocations.length = 0;
}
