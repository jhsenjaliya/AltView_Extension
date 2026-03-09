import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  relocateSection,
  relocateSections,
  restoreAllSections,
  getRelocationCount,
  getRelocations,
  clearRelocations,
} from "../../src/content/google-relocator";
import { REORGANIZER_HIDDEN_CLASS } from "../../src/shared/constants";

interface DetectedSection {
  element: HTMLElement;
  sectionType: "ai-overview" | "people-also-ask";
  detectedBy: ("attribute" | "text" | "pattern" | "structural")[];
  confidence: number;
  parentContainer: HTMLElement;
}

function createDetectedSection(
  overrides: Partial<DetectedSection> = {},
): DetectedSection {
  const parentContainer =
    overrides.parentContainer ?? document.createElement("div");
  const element = overrides.element ?? document.createElement("div");

  if (!element.parentElement) {
    parentContainer.appendChild(element);
  }

  return {
    element,
    sectionType: "ai-overview",
    detectedBy: ["attribute"],
    confidence: 0.95,
    parentContainer,
    ...overrides,
  };
}

describe("google-relocator", () => {
  let panelContent: HTMLElement;
  let parentContainer: HTMLElement;
  let sectionElement: HTMLElement;
  let section: DetectedSection;

  beforeEach(() => {
    document.body.innerHTML = "";

    panelContent = document.createElement("div");
    panelContent.id = "panel-content";
    document.body.appendChild(panelContent);

    parentContainer = document.createElement("div");
    parentContainer.id = "search-results";
    document.body.appendChild(parentContainer);

    sectionElement = document.createElement("div");
    sectionElement.id = "ai-overview-section";
    sectionElement.textContent = "AI Overview content";
    parentContainer.appendChild(sectionElement);

    section = createDetectedSection({
      element: sectionElement,
      sectionType: "ai-overview",
      parentContainer,
    });
  });

  afterEach(() => {
    restoreAllSections();
    clearRelocations();
    document.body.innerHTML = "";
  });

  describe("relocateSection", () => {
    it("clones element to panel and hides original with display:none", () => {
      const record = relocateSection(section, panelContent);

      expect(sectionElement.style.display).toBe("none");
      expect(panelContent.contains(record.clone)).toBe(true);
      expect(record.clone.textContent).toBe("AI Overview content");
    });

    it("marks original with reorganizer-hidden class", () => {
      relocateSection(section, panelContent);

      expect(sectionElement.classList.contains(REORGANIZER_HIDDEN_CLASS)).toBe(
        true,
      );
    });

    it("preserves original element in DOM (never removes)", () => {
      relocateSection(section, panelContent);

      expect(parentContainer.contains(sectionElement)).toBe(true);
      expect(sectionElement.isConnected).toBe(true);
    });

    it("creates RelocationRecord with correct references", () => {
      const nextSibling = document.createElement("span");
      parentContainer.appendChild(nextSibling);
      // Re-insert sectionElement before the sibling so originalNextSibling is set
      parentContainer.insertBefore(sectionElement, nextSibling);

      const record = relocateSection(section, panelContent);

      expect(record.id).toBeDefined();
      expect(typeof record.id).toBe("string");
      expect(record.original).toBe(sectionElement);
      expect(record.originalParent).toBe(parentContainer);
      expect(record.originalNextSibling).toBe(nextSibling);
      expect(record.sectionType).toBe("ai-overview");
      expect(record.clone).toBeInstanceOf(HTMLElement);
      expect(record.clone).not.toBe(sectionElement);
    });

    it("wraps clone in section-wrapper container", () => {
      const record = relocateSection(section, panelContent);

      const wrapper = record.clone.parentElement;
      expect(wrapper).not.toBeNull();
      expect(wrapper!.classList.contains("reorganizer-section-wrapper")).toBe(true);
      expect(panelContent.contains(wrapper!)).toBe(true);
    });
  });

  describe("restoreAllSections", () => {
    beforeEach(() => {
      relocateSection(section, panelContent);
    });

    it("shows hidden originals (removes display:none)", () => {
      expect(sectionElement.style.display).toBe("none");

      restoreAllSections();

      expect(sectionElement.style.display).not.toBe("none");
    });

    it("removes reorganizer-hidden class", () => {
      expect(sectionElement.classList.contains(REORGANIZER_HIDDEN_CLASS)).toBe(
        true,
      );

      restoreAllSections();

      expect(sectionElement.classList.contains(REORGANIZER_HIDDEN_CLASS)).toBe(
        false,
      );
    });

    it("clears relocation records", () => {
      expect(getRelocationCount()).toBeGreaterThan(0);

      restoreAllSections();

      expect(getRelocationCount()).toBe(0);
      expect(getRelocations()).toHaveLength(0);
    });
  });

  describe("getRelocationCount", () => {
    it("returns correct count after relocations", () => {
      expect(getRelocationCount()).toBe(0);

      relocateSection(section, panelContent);
      expect(getRelocationCount()).toBe(1);

      const secondElement = document.createElement("div");
      secondElement.textContent = "People also ask";
      parentContainer.appendChild(secondElement);

      const secondSection = createDetectedSection({
        element: secondElement,
        sectionType: "people-also-ask",
        parentContainer,
      });

      relocateSection(secondSection, panelContent);
      expect(getRelocationCount()).toBe(2);
    });
  });

  describe("clearRelocations", () => {
    it("resets internal state", () => {
      relocateSection(section, panelContent);
      expect(getRelocationCount()).toBe(1);
      expect(getRelocations().length).toBe(1);

      clearRelocations();

      expect(getRelocationCount()).toBe(0);
      expect(getRelocations()).toHaveLength(0);
    });
  });
});
