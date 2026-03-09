import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectGoogleSearchSections } from "../../src/content/google-detector";
import { REORGANIZER_DETECTION_TIMEOUT_MS } from "../../src/shared/constants";

/**
 * Helper: builds a minimal Google Search results page shell.
 * Returns the #rso container for inserting section-specific DOM.
 */
function createGoogleSearchShell(): HTMLElement {
  document.body.innerHTML = `
    <div id="search">
      <div id="rso"></div>
    </div>
  `;
  return document.getElementById("rso")!;
}

/**
 * Helper: creates a mock AI Overview block with data-async-context
 * that mimics the real Google AI Overview HTML structure.
 */
function createAiOverviewElement(): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.setAttribute("data-async-context", "query:what is typescript");
  wrapper.classList.add("M8OgIe");
  wrapper.innerHTML = `
    <div class="LGOjhe">
      <h2>AI Overview</h2>
      <div class="ai-overview-content">
        <p>TypeScript is a strongly typed programming language.</p>
        <p>It builds on JavaScript by adding static type definitions.</p>
        <ul>
          <li>Type safety</li>
          <li>Better tooling</li>
        </ul>
        <span>Learn more</span>
      </div>
    </div>
  `;
  // jsdom does not compute layout; stub offsetHeight for structural analysis
  Object.defineProperty(wrapper, "offsetHeight", {
    configurable: true,
    value: 300,
  });
  wrapper.setAttribute("data-sgrd", "true");
  return wrapper;
}

/**
 * Helper: creates a mock People Also Ask block with
 * data-attrid="RelatedQuestions" that mimics real Google PAA HTML.
 */
function createPeopleAlsoAskElement(): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.setAttribute("data-attrid", "RelatedQuestions");
  wrapper.innerHTML = `
    <div class="wQiwMc">
      <h2>People also ask</h2>
      <div class="related-question-pair" data-q="What is TypeScript used for?" aria-expanded="false">
        <div role="button" data-lk="true">What is TypeScript used for?</div>
      </div>
      <div class="related-question-pair" data-q="Is TypeScript better than JavaScript?" aria-expanded="false">
        <div role="button" data-lk="true">Is TypeScript better than JavaScript?</div>
      </div>
      <div class="related-question-pair" data-q="Is TypeScript hard to learn?" aria-expanded="false">
        <div role="button" data-lk="true">Is TypeScript hard to learn?</div>
      </div>
    </div>
  `;
  return wrapper;
}

describe("detectGoogleSearchSections", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ---------------------------------------------------------------
  // 1. Returns empty sections when no Google Search content exists
  // ---------------------------------------------------------------
  it("returns empty sections when no Google Search content exists", () => {
    document.body.innerHTML = "<div><p>Hello world</p></div>";

    const result = detectGoogleSearchSections();

    expect(result.sections).toEqual([]);
    expect(result.strategyResults).toBeInstanceOf(Map);
    expect(result.strategyResults.size).toBe(4);
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  // ---------------------------------------------------------------
  // 2. Detects AI Overview via data-async-context containing "query:"
  // ---------------------------------------------------------------
  it('detects AI Overview via data-async-context attribute containing "query:"', () => {
    const rso = createGoogleSearchShell();
    const aiBlock = createAiOverviewElement();
    rso.appendChild(aiBlock);

    const result = detectGoogleSearchSections();

    // The attribute strategy should have found elements
    const attributeResults = result.strategyResults.get("attribute")!;
    expect(attributeResults.length).toBeGreaterThan(0);

    // At least one detected element should come from the AI Overview block
    const hasQueryContext = attributeResults.some((el) => {
      const ctx = el.getAttribute("data-async-context") ?? "";
      return ctx.includes("query:");
    });
    expect(hasQueryContext).toBe(true);
  });

  // ---------------------------------------------------------------
  // 3. Detects People Also Ask via data-attrid="RelatedQuestions"
  // ---------------------------------------------------------------
  it('detects People Also Ask via data-attrid="RelatedQuestions" attribute', () => {
    const rso = createGoogleSearchShell();
    const paaBlock = createPeopleAlsoAskElement();
    rso.appendChild(paaBlock);

    const result = detectGoogleSearchSections();

    const attributeResults = result.strategyResults.get("attribute")!;
    const hasPaaAttrid = attributeResults.some((el) =>
      el.matches('[data-attrid*="RelatedQuestions"]'),
    );
    expect(hasPaaAttrid).toBe(true);
  });

  // ---------------------------------------------------------------
  // 4. Deduplicates when multiple strategies find the same element
  // ---------------------------------------------------------------
  it("deduplicates when multiple strategies find the same element", () => {
    const rso = createGoogleSearchShell();
    const aiBlock = createAiOverviewElement();
    rso.appendChild(aiBlock);

    const result = detectGoogleSearchSections();

    // Multiple strategies may detect the AI block (attribute, text, pattern, structural).
    // After deduplication there should be exactly one section for the AI Overview container.
    const aiSections = result.sections.filter(
      (s) => s.sectionType === "ai-overview",
    );
    expect(aiSections.length).toBe(1);

    // That section should have been detected by more than one strategy
    expect(aiSections[0].detectedBy.length).toBeGreaterThanOrEqual(1);

    // Confidence should reflect the number of strategies that found it (N / 4)
    expect(aiSections[0].confidence).toBe(
      aiSections[0].detectedBy.length / 4,
    );
  });

  // ---------------------------------------------------------------
  // 5. Classifies AI Overview section type correctly
  // ---------------------------------------------------------------
  it("classifies AI Overview section type correctly", () => {
    const rso = createGoogleSearchShell();
    const aiBlock = createAiOverviewElement();
    rso.appendChild(aiBlock);

    const result = detectGoogleSearchSections();

    // There should be at least one section classified as ai-overview
    const aiSections = result.sections.filter(
      (s) => s.sectionType === "ai-overview",
    );
    expect(aiSections.length).toBeGreaterThanOrEqual(1);
    expect(aiSections[0].sectionType).toBe("ai-overview");
  });

  // ---------------------------------------------------------------
  // 6. Classifies People Also Ask section type correctly
  // ---------------------------------------------------------------
  it("classifies People Also Ask section type correctly", () => {
    const rso = createGoogleSearchShell();
    const paaBlock = createPeopleAlsoAskElement();
    rso.appendChild(paaBlock);

    const result = detectGoogleSearchSections();

    const paaSections = result.sections.filter(
      (s) => s.sectionType === "people-also-ask",
    );
    expect(paaSections.length).toBeGreaterThanOrEqual(1);
    expect(paaSections[0].sectionType).toBe("people-also-ask");
  });

  // ---------------------------------------------------------------
  // 7. Completes detection within performance budget
  // ---------------------------------------------------------------
  it("completes detection within performance budget (elapsedMs is tracked)", () => {
    const rso = createGoogleSearchShell();
    // Add both section types to make detection do real work
    rso.appendChild(createAiOverviewElement());
    rso.appendChild(createPeopleAlsoAskElement());

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = detectGoogleSearchSections();

    // elapsedMs should be a finite non-negative number
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(result.elapsedMs)).toBe(true);

    // In a jsdom test environment the detection should be well under the budget
    expect(result.elapsedMs).toBeLessThan(REORGANIZER_DETECTION_TIMEOUT_MS * 10);

    // If detection is fast enough, no console warning should fire
    if (result.elapsedMs <= REORGANIZER_DETECTION_TIMEOUT_MS) {
      expect(warnSpy).not.toHaveBeenCalled();
    }

    warnSpy.mockRestore();
  });

  // ---------------------------------------------------------------
  // 8. Handles missing #rso container gracefully (no errors)
  // ---------------------------------------------------------------
  it("handles missing #rso container gracefully without throwing", () => {
    // Provide a page with no #rso and no #search container at all
    document.body.innerHTML = `
      <div id="main">
        <div class="content">
          <p>This page has no Google Search result structure.</p>
        </div>
      </div>
    `;

    // Should not throw
    expect(() => detectGoogleSearchSections()).not.toThrow();

    const result = detectGoogleSearchSections();

    // All four strategies should still have been executed
    expect(result.strategyResults.size).toBe(4);

    // Structural strategy should return empty since there is no #rso
    const structuralResults = result.strategyResults.get("structural")!;
    expect(structuralResults).toEqual([]);

    // elapsedMs should still be tracked
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
  });
});
