import { isRendered } from "./google-search-safety";

/**
 * Google result sections that may leave the results column for the side column, recognized by
 * their English heading. Google's own side panel (a person, place or company profile) is
 * priority 1 and is never moved: our sections are stacked below it.
 *
 * Verified live (2026-11-14) on nike air max, how to tie a tie, plumber near me, taylor swift,
 * home insurance quotes, sourdough bread recipe and python tutorial video: every section is a
 * `.MjjYud` module, usually wrapped in a `.ULSxyf`, inside #rso, #botstuff or #bres.
 */
export type SideSectionKind =
  | "videos"
  | "products"
  | "top-stories"
  | "questions"
  | "images"
  | "discussions"
  | "carousel"
  | "related";

export interface SideSectionRule {
  kind: SideSectionKind;
  priority: number;
  heading: RegExp;
}

export const SIDE_SECTION_RULES: readonly SideSectionRule[] = [
  { kind: "videos", priority: 2, heading: /^(?:videos|short videos)$/i },
  {
    kind: "products",
    priority: 3,
    heading: /^(?:popular products|more products|products)$/i,
  },
  { kind: "top-stories", priority: 4, heading: /^(?:top stories|latest news|in the news|also in the news|news)$/i },
  { kind: "questions", priority: 5, heading: /^people also ask$/i },
  { kind: "images", priority: 6, heading: /^images$/i },
  {
    kind: "discussions",
    priority: 7,
    heading: /^(?:what people are saying|discussions and forums|latest posts from\b.*)$/i,
  },
  {
    kind: "carousel",
    priority: 8,
    heading: /^(?:songs|albums|movies|tv shows|books|podcasts|episodes|cast|tracks)$/i,
  },
  {
    kind: "related",
    priority: 9,
    heading: /^(?:people also search for|related searches|find related products\s*(?:&|and)\s*services)$/i,
  },
];

// A query that asks for the section itself makes it the main answer, so it stays with results.
const VIDEO_INTENT = /\b(?:videos?|youtube)\b/i;
const IMAGE_INTENT = /\b(?:images?|pictures?|photos?|pics|wallpapers?)\b/i;
const NEWS_INTENT = /\bnews\b/i;

// Content that must never leave the results column, so a block containing it is not a section.
// Fields inside a section (e.g. a follow-up box) are fine: a focused one blocks the move instead.
const NEVER_MOVED =
  '.g, .tF2Cxc, [data-snc], #Odp5De, #ai-overview-block, .ai-overview-container, .hdzaWe, [data-attrid="AIOverview"], [data-component="uni-ai-generated-summary"], #tads, #tvcap';

const SECTION_SCOPES = ["rso", "botstuff", "bres"];

export interface SideSection {
  block: HTMLElement;
  rule: SideSectionRule;
}

export function ruleForHeading(text: string): SideSectionRule | null {
  const label = text.replace(/\s+/g, " ").trim();
  return SIDE_SECTION_RULES.find((rule) => rule.heading.test(label)) ?? null;
}

function queryOf(doc: Document): string {
  try {
    return new URL(doc.location.href).searchParams.get("q") || "";
  } catch {
    return "";
  }
}

/** Whether the query itself asks for this kind of section, which keeps it with the results. */
export function isMainAnswer(doc: Document, kind: SideSectionKind): boolean {
  const query = queryOf(doc);
  if (kind === "videos") return VIDEO_INTENT.test(query);
  if (kind === "images") return IMAGE_INTENT.test(query);
  if (kind === "top-stories") return NEWS_INTENT.test(query);
  return false;
}

function headingText(heading: HTMLElement): string {
  if (!heading.querySelector("style, script, template")) {
    return heading.textContent || "";
  }
  const clone = heading.cloneNode(true) as HTMLElement;
  for (const ignored of clone.querySelectorAll("style, script, template")) ignored.remove();
  return clone.textContent || "";
}

/** Whether a block holds no section title of another kind (item titles inside it do not count). */
function holdsOnly(block: HTMLElement, rule: SideSectionRule): boolean {
  return !Array.from(block.querySelectorAll<HTMLElement>('h2, [role="heading"][aria-level="2"]')).some((heading) => {
    if (!isRendered(heading)) return false;
    const other = ruleForHeading(headingText(heading));
    return Boolean(other && other.kind !== rule.kind);
  });
}

/** Wrapper chrome that is not a module: no heading, no link, no media, and no text beyond a label. */
function isInertChrome(element: HTMLElement): boolean {
  if (element.querySelector('h1, h2, h3, h4, [role="heading"], a[href], img, g-img, video, iframe')) return false;
  if (element.matches('a[href], img, g-img, video, iframe')) return false;
  return (element.textContent || "").trim().length <= 40;
}

/** Related searches must link to at least two distinct searches on this search engine. */
function linksToSearches(doc: Document, block: HTMLElement): boolean {
  const queries = new Set(Array.from(block.querySelectorAll<HTMLAnchorElement>("a[href]")).flatMap((link) => {
    try {
      const url = new URL(link.getAttribute("href") || "", doc.baseURI);
      const ownHost = url.origin === doc.location.origin || /(^|\.)google\.[a-z.]+$/.test(url.hostname);
      const query = url.searchParams.get("q")?.trim();
      return /^https?:$/.test(url.protocol) && ownHost && url.pathname === "/search" && query ? [query] : [];
    } catch {
      return [];
    }
  }));
  return queries.size >= 2;
}

// Elements that show something without text of their own, including the replaced elements an ad slot
// is made of (an ad is often just an iframe).
const CONTENT_ELEMENTS = new Set([
  "A", "BUTTON", "IMG", "SVG", "VIDEO", "INPUT", "G-IMG", "IFRAME", "CANVAS", "OBJECT", "EMBED", "AUDIO",
]);

/**
 * Whether anything in the block is shown. A rendered wrapper can hold only hidden content: a
 * content blocker can hide a section's body with a rule on what it contains (People also ask
 * under uBlock Origin Lite, live 2026-11-14), which leaves an empty, zero-height block.
 */
export function hasRenderedContent(block: HTMLElement): boolean {
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  if (!win) return true;
  const walker = doc.createTreeWalker(block, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      const style = win.getComputedStyle(node as Element);
      if (style.display === "none" || style.contentVisibility === "hidden") return NodeFilter.FILTER_REJECT;
      if (style.visibility === "hidden" || style.visibility === "collapse") return NodeFilter.FILTER_SKIP;
      if (CONTENT_ELEMENTS.has(node.nodeName.toUpperCase())) return NodeFilter.FILTER_ACCEPT;
      const ownText = Array.from(node.childNodes).some((child) => child.nodeType === 3 && child.textContent?.trim());
      return ownText ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  return walker.nextNode() !== null;
}

/**
 * Read-only: every recognized section currently on the page, in page order. A block is the
 * widest wrapper inside its results container that holds this one section and nothing that
 * must stay with the results.
 */
export function findSideSections(doc: Document, options: { skip?: (block: HTMLElement) => boolean } = {}): SideSection[] {
  const found: SideSection[] = [];
  const scopes = SECTION_SCOPES.map((id) => doc.getElementById(id)).filter((scope): scope is HTMLElement => Boolean(scope));
  const innermostScope = (node: HTMLElement): HTMLElement | null => {
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (scopes.includes(parent)) return parent;
    }
    return null;
  };
  for (const scope of scopes) {
    for (const heading of scope.querySelectorAll<HTMLElement>('h2, h3, [role="heading"]')) {
      if (innermostScope(heading) !== scope) continue;
      const rule = ruleForHeading(headingText(heading));
      // Google hides some section titles visually and keeps them for screen readers (People also
      // ask, live 2026-11-14), so only the section itself must be rendered.
      if (!rule || heading.closest(NEVER_MOVED)) continue;
      if (isMainAnswer(doc, rule.kind)) continue;
      let block = heading.closest<HTMLElement>(".MjjYud, .ULSxyf");
      if (!block || !scope.contains(block)) {
        // Without Google's module wrapper, the section is the container's direct child.
        block = heading;
        while (block.parentElement && block.parentElement !== scope) block = block.parentElement;
      }
      if (block === scope || block.parentElement === null) continue;
      let sectionBlock: HTMLElement = block;
      // Climb through wrappers that hold only this section.
      while (sectionBlock.parentElement && sectionBlock.parentElement !== scope) {
        const parent: HTMLElement = sectionBlock.parentElement;
        if (parent.matches(NEVER_MOVED) || parent.querySelector(NEVER_MOVED) || !holdsOnly(parent, rule)) {
          break;
        }
        const visibleSiblings = (Array.from(parent.children) as HTMLElement[]).filter(
          (child) => !child.matches("script, style, template") && isRendered(child),
        );
        // Google's own module wrapper may also hold inert chrome (spacers, a feedback control), but
        // never climb into one that carries another module: that module would move with this one.
        const othersInert = visibleSiblings.every((child) => child === sectionBlock || isInertChrome(child));
        if (visibleSiblings.length === 1 || (parent.matches(".MjjYud, .ULSxyf") && othersInert)) {
          sectionBlock = parent;
          continue;
        }
        break;
      }
      if (sectionBlock.matches(NEVER_MOVED) || sectionBlock.querySelector(NEVER_MOVED) || !holdsOnly(sectionBlock, rule)) continue;
      const isRelatedProducts = /^find related products\s*(?:&|and)\s*services$/i.test(headingText(heading).replace(/\s+/g, " ").trim());
      if (!isRendered(sectionBlock) || !hasRenderedContent(sectionBlock) ||
        (rule.kind === "related" && !isRelatedProducts && !linksToSearches(doc, sectionBlock))) continue;
      if (options.skip?.(sectionBlock)) continue;
      const candidate = sectionBlock;
      if (found.some((section) => section.block === candidate || section.block.contains(candidate) || candidate.contains(section.block))) {
        continue;
      }
      found.push({ block: candidate, rule });
    }
  }
  return found;
}
