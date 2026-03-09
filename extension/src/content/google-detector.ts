import {
  REORGANIZER_MAX_PARENT_TRAVERSAL,
  REORGANIZER_DETECTION_TIMEOUT_MS,
} from "../shared/constants";
import type {
  DetectedSection,
  DetectionResult_Reorg,
  DetectionStrategyType,
  ReorganizerSectionType,
} from "../shared/types";

// --- Strategy A: Attribute-based Detection ---

function detectByAttributes(): HTMLElement[] {
  const results: HTMLElement[] = [];

  // AI Overview: data-async-context containing "query:"
  const allElements = document.querySelectorAll<HTMLElement>(
    "[data-async-context]",
  );
  for (const el of allElements) {
    const ctx = el.getAttribute("data-async-context") ?? "";
    if (ctx.includes("query:")) {
      results.push(el);
    }
  }

  // People Also Ask: data-attrid="RelatedQuestions" or similar
  const paaByAttrid = document.querySelectorAll<HTMLElement>(
    '[data-attrid*="RelatedQuestions"], [data-attrid*="PeopleAlsoAsk"]',
  );
  for (const el of paaByAttrid) {
    results.push(el);
  }

  // AI Overview: jscontroller patterns known for AI summaries
  const aiByJscontroller = document.querySelectorAll<HTMLElement>(
    '[jscontroller][jsname][data-sgrd]',
  );
  for (const el of aiByJscontroller) {
    results.push(el);
  }

  return results;
}

// --- Strategy B: Text Matching Detection ---

const AI_OVERVIEW_TEXTS = [
  "ai overview",
  "ai-generated overview",
  "gemini",
];

const PAA_TEXTS = [
  "people also ask",
  "related questions",
  "questions & answers",
];

function detectByTextMatching(): HTMLElement[] {
  const results: HTMLElement[] = [];
  const walker = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_ELEMENT,
    {
      acceptNode(node) {
        const el = node as HTMLElement;
        // Only examine headers and divs with short text content
        const tag = el.tagName?.toLowerCase();
        if (
          tag === "h2" ||
          tag === "h3" ||
          tag === "span" ||
          tag === "div" ||
          tag === "g-section-with-header"
        ) {
          return NodeFilter.FILTER_ACCEPT;
        }
        return NodeFilter.FILTER_SKIP;
      },
    },
  );

  let node: Node | null = walker.nextNode();
  while (node) {
    const el = node as HTMLElement;
    const directText = getDirectTextContent(el).toLowerCase().trim();

    if (directText.length > 0 && directText.length < 100) {
      const isAiOverview = AI_OVERVIEW_TEXTS.some((t) => directText.includes(t));
      const isPaa = PAA_TEXTS.some((t) => directText.includes(t));

      if (isAiOverview || isPaa) {
        results.push(el);
      }
    }

    node = walker.nextNode();
  }

  return results;
}

function getDirectTextContent(el: HTMLElement): string {
  let text = "";
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      text += child.textContent ?? "";
    }
  }
  return text;
}

// --- Strategy C: Pattern Matching Detection ---

function detectByPatternMatching(): HTMLElement[] {
  const results: HTMLElement[] = [];

  // Known class patterns for AI Overview containers
  const aiOverviewSelectors = [
    ".M8OgIe", // Known AI Overview wrapper class
    ".xpdopen .LGOjhe", // Expandable AI section
    '[jsname="Cpkphb"]', // Known jsname for AI blocks
    ".IZ6rdc", // AI overview container
    "#rso > div[data-async-context]", // Top-level async content in results
  ];

  for (const selector of aiOverviewSelectors) {
    try {
      const els = document.querySelectorAll<HTMLElement>(selector);
      for (const el of els) {
        results.push(el);
      }
    } catch {
      // Invalid selector in this DOM version, skip
    }
  }

  // Known class patterns for People Also Ask
  const paaSelectors = [
    ".related-question-pair", // PAA question pairs
    '[jsname="yEVEwb"]', // Known PAA jsname
    ".wQiwMc", // PAA container class
    'div[data-initq]', // PAA with initial query
    ".xpc", // PAA expandable container
  ];

  for (const selector of paaSelectors) {
    try {
      const els = document.querySelectorAll<HTMLElement>(selector);
      for (const el of els) {
        results.push(el);
      }
    } catch {
      // Invalid selector in this DOM version, skip
    }
  }

  return results;
}

// --- Strategy D: Structural Analysis Detection ---

function detectByStructuralAnalysis(): HTMLElement[] {
  const results: HTMLElement[] = [];
  const searchResults = document.querySelector("#rso") ?? document.querySelector("#search");

  if (!searchResults) {
    return results;
  }

  // Look for large summary blocks before first organic result
  for (const child of searchResults.children) {
    const el = child as HTMLElement;

    // AI Overview heuristic: large block with nested content, no standard result structure
    if (isLikelyAiOverview(el)) {
      results.push(el);
    }

    // PAA heuristic: container with multiple expandable/collapsible items
    if (isLikelyPeopleAlsoAsk(el)) {
      results.push(el);
    }
  }

  return results;
}

function isLikelyAiOverview(el: HTMLElement): boolean {
  // Must be a substantial block
  if (el.offsetHeight < 100) {
    return false;
  }

  // Should not look like a standard organic result (no cite element, no .g class)
  if (el.classList.contains("g") || el.querySelector("cite")) {
    return false;
  }

  // Should have nested content (paragraphs, lists, formatted text)
  const hasSubstantialContent =
    el.querySelectorAll("p, ul, ol, li, span").length > 3;
  const hasDataAttributes =
    el.hasAttribute("data-async-context") || el.hasAttribute("data-sgrd");

  return hasSubstantialContent && hasDataAttributes;
}

function isLikelyPeopleAlsoAsk(el: HTMLElement): boolean {
  // PAA sections have multiple collapsible/expandable items
  const expandableItems = el.querySelectorAll(
    '[data-lk], [jsaction*="click"], [role="button"], details, summary',
  );

  if (expandableItems.length < 2) {
    return false;
  }

  // Should not be a standard result
  if (el.classList.contains("g")) {
    return false;
  }

  // Check for accordion-like structure
  const questionLikeElements = el.querySelectorAll(
    '[data-q], .related-question-pair, [aria-expanded]',
  );

  return questionLikeElements.length >= 2;
}

// --- Detection Orchestrator ---

function classifySectionType(
  el: HTMLElement,
): ReorganizerSectionType {
  const text = el.textContent?.toLowerCase() ?? "";

  // Check PAA first (more specific)
  if (
    PAA_TEXTS.some((t) => text.includes(t)) ||
    el.querySelector(".related-question-pair") ||
    el.querySelector('[data-q]') ||
    el.matches('[data-attrid*="RelatedQuestions"]') ||
    el.matches('[data-attrid*="PeopleAlsoAsk"]')
  ) {
    return "people-also-ask";
  }

  return "ai-overview";
}

function findParentContainer(el: HTMLElement): HTMLElement {
  let current = el;
  let depth = 0;

  while (depth < REORGANIZER_MAX_PARENT_TRAVERSAL) {
    const parent = current.parentElement;
    if (!parent || parent === document.body || parent.id === "rso" || parent.id === "search") {
      break;
    }

    // Stop at meaningful container boundaries
    const isContainer =
      parent.getAttribute("data-async-context") !== null ||
      parent.getAttribute("data-attrid") !== null ||
      parent.classList.contains("hlcw0c") ||
      parent.classList.contains("ULSxyf") ||
      parent.classList.contains("MjjYud");

    if (isContainer) {
      current = parent;
      break;
    }

    // Stop if parent is a direct child of search results
    if (
      parent.parentElement?.id === "rso" ||
      parent.parentElement?.id === "search"
    ) {
      current = parent;
      break;
    }

    current = parent;
    depth++;
  }

  return current;
}

function deduplicateElements(
  strategyResults: Map<DetectionStrategyType, HTMLElement[]>,
): DetectedSection[] {
  const seen = new Set<HTMLElement>();
  const sectionMap = new Map<HTMLElement, DetectedSection>();

  for (const [strategy, elements] of strategyResults) {
    for (const el of elements) {
      const container = findParentContainer(el);

      if (seen.has(container)) {
        // Already tracked — add this strategy to its detectedBy
        const existing = sectionMap.get(container);
        if (existing && !existing.detectedBy.includes(strategy)) {
          existing.detectedBy.push(strategy);
          existing.confidence = existing.detectedBy.length / 4;
        }
        continue;
      }

      seen.add(container);
      const section: DetectedSection = {
        element: container,
        sectionType: classifySectionType(container),
        detectedBy: [strategy],
        confidence: 0.25,
        parentContainer: container,
      };
      sectionMap.set(container, section);
    }
  }

  return Array.from(sectionMap.values());
}

export function detectGoogleSearchSections(): DetectionResult_Reorg {
  const startTime = performance.now();

  const strategyResults = new Map<DetectionStrategyType, HTMLElement[]>();

  // Run all strategies (synchronous since they're DOM queries)
  try {
    strategyResults.set("attribute", detectByAttributes());
  } catch {
    strategyResults.set("attribute", []);
  }

  try {
    strategyResults.set("text", detectByTextMatching());
  } catch {
    strategyResults.set("text", []);
  }

  try {
    strategyResults.set("pattern", detectByPatternMatching());
  } catch {
    strategyResults.set("pattern", []);
  }

  try {
    strategyResults.set("structural", detectByStructuralAnalysis());
  } catch {
    strategyResults.set("structural", []);
  }

  const sections = deduplicateElements(strategyResults);
  const elapsedMs = performance.now() - startTime;

  if (elapsedMs > REORGANIZER_DETECTION_TIMEOUT_MS) {
    console.warn(
      `[xspace-reorganizer] Detection took ${elapsedMs.toFixed(1)}ms (budget: ${REORGANIZER_DETECTION_TIMEOUT_MS}ms)`,
    );
  }

  return {
    sections,
    strategyResults,
    elapsedMs,
  };
}
