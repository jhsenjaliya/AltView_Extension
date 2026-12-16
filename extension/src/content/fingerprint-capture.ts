import {
  MAX_FINGERPRINT_CLASSES, MAX_FINGERPRINT_LABEL, MAX_OUTLINE_NODES, MAX_SHAPE_COUNT,
  type ElementFingerprint, type PageBaseline,
} from "../shared/fingerprint";
import { editAnchors, type LayoutEdit } from "../shared/layout-authoring";
import { pageMatch } from "../shared/page-kind";
import { EDITOR_HOST, HEADINGS, resolveAnchorDetailed, stableId } from "./layout-dom";

// Everything captured here must pass `readFingerprint` and `readBaseline`, which reject a whole record
// when one token is over this length, so over-long values are skipped or cut rather than stored.
const MAX_TOKEN = 80;
const MAX_INDEX = 10_000;
const MAX_TOP = 1_000_000;
const MAX_VIEWPORT = 20_000;
const LANDMARKS = "main, nav, aside, header, footer, [role]";
const OUTLINE = "main, nav, aside, header, footer, [role=main], [role=navigation], [role=complementary], " +
  "[role=banner], [role=contentinfo], [role=region], [role=search], h1, h2, h3, h4, [role=heading]";
const OWNED = "[data-altview-created], #" + EDITOR_HOST;
const IMPLICIT_ROLES: Record<string, string> = {
  main: "main", nav: "navigation", aside: "complementary", header: "banner", footer: "contentinfo",
  article: "article", section: "region", form: "form", ul: "list", ol: "list", li: "listitem",
};

function token(value: string | null | undefined): string | null {
  return value && value.length <= MAX_TOKEN ? value : null;
}

function tagOf(node: Element): string {
  return node.localName.slice(0, MAX_TOKEN);
}

function explicitRole(node: Element): string | null {
  return token(node.getAttribute("role")?.trim());
}

function roleOf(node: Element): string | null {
  return explicitRole(node) ?? IMPLICIT_ROLES[node.localName] ?? null;
}

function idOf(node: Element): string | null {
  return token(stableId(node));
}

const HIDDEN_TEXT = 'script, style, template, textarea, noscript, [hidden], [aria-hidden="true"]';

/** The first label-length run of text a visitor could read: never script, style, template or form-field contents. */
function visibleText(root: Element): string {
  if (root.matches(HIDDEN_TEXT)) return "";
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => node.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT :
      (node as Element).matches(HIDDEN_TEXT) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP,
  });
  let text = "";
  for (let node = walker.nextNode(); node && text.trim().length < MAX_FINGERPRINT_LABEL; node = walker.nextNode()) {
    text = (text + node.nodeValue).replace(/\s+/g, " ");
  }
  return text.trim().slice(0, MAX_FINGERPRINT_LABEL);
}

/** Heading text, then `aria-label`, then the first visible text, with whitespace collapsed and cut to the label limit. */
function labelOf(node: Element): string {
  const heading = node.matches(HEADINGS) ? node : node.querySelector(HEADINGS);
  return (heading && visibleText(heading)) || node.getAttribute("aria-label")?.replace(/\s+/g, " ").trim()
    .slice(0, MAX_FINGERPRINT_LABEL) || visibleText(node);
}

/** Descendants matching `selector`, counted only up to MAX_SHAPE_COUNT: the walk stops there rather than listing every match. */
function count(node: Element, selector: string): number {
  const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (item) => (item as Element).matches(selector) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
  });
  let found = 0;
  while (found < MAX_SHAPE_COUNT && walker.nextNode()) found++;
  return found;
}

function fraction(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, Math.round(value * 1000) / 1000)) : 0;
}

function heightBucket(height: number): "s" | "m" | "l" | "xl" {
  return height < 100 ? "s" : height < 400 ? "m" : height < 1200 ? "l" : "xl";
}

/**
 * Describes an element so a broken anchor can be found again. `withGeometry` adds `shape` and `box`,
 * which read layout; it is for save and repair only, never for per-load detection.
 */
export function captureFingerprint(node: HTMLElement, withGeometry: boolean): ElementFingerprint {
  const landmark = node.parentElement?.closest(LANDMARKS) ?? null;
  const parent = node.parentElement;
  const sameTag = parent ? Array.from(parent.children).filter((child) => child.localName === node.localName) : [node];
  const fingerprint: ElementFingerprint = {
    tag: tagOf(node),
    role: roleOf(node),
    landmark: landmark ? { tag: tagOf(landmark), role: explicitRole(landmark), id: idOf(landmark) } : null,
    label: labelOf(node),
    stableId: idOf(node),
    classes: Array.from(node.classList).filter((name) => name.length <= MAX_TOKEN).slice(0, MAX_FINGERPRINT_CLASSES),
    parent: { tag: parent ? tagOf(parent) : "html", id: parent ? idOf(parent) : null },
    siblings: { count: Math.min(sameTag.length, MAX_INDEX), index: Math.min(Math.max(sameTag.indexOf(node), 0), MAX_INDEX) },
  };
  if (!withGeometry) return fingerprint;
  fingerprint.shape = {
    links: count(node, "a[href]"), images: count(node, "img"), headings: count(node, HEADINGS), items: count(node, "li, [role=listitem]"),
  };
  const rect = node.getBoundingClientRect();
  const width = node.ownerDocument.defaultView?.innerWidth ?? 0;
  const scroll = node.ownerDocument.defaultView?.scrollY ?? 0;
  const top = Math.round(rect.top + scroll);
  fingerprint.box = {
    left: width > 0 ? fraction(rect.left / width) : 0,
    width: width > 0 ? fraction(rect.width / width) : 0,
    top: Number.isFinite(top) ? Math.min(MAX_TOP, Math.max(0, top)) : 0,
    height: heightBucket(rect.height),
  };
  return fingerprint;
}

/** The page's kind and its landmark and heading outline, for telling "the page changed" from "one element moved". */
export function capturePageBaseline(doc: Document): PageBaseline {
  const outline: PageBaseline["outline"] = [];
  for (const node of doc.querySelectorAll(OUTLINE)) {
    if (outline.length >= MAX_OUTLINE_NODES) break;
    if (node.closest(OWNED)) continue;
    outline.push({ tag: tagOf(node), role: roleOf(node), label: labelOf(node) });
  }
  const width = Math.round(doc.defaultView?.innerWidth ?? 0);
  return {
    kind: pageMatch(doc.location?.href ?? "", doc)?.kind ?? "other",
    viewportWidth: Math.min(MAX_VIEWPORT, Math.max(1, width)),
    outline,
  };
}

/**
 * Fingerprints for every anchor the edits depend on, keyed by anchor signature, plus the page baseline.
 * Null when any anchor does not resolve to exactly one element, or when reading the page throws, since a fingerprint of the wrong
 * element would be worse than none.
 */
export function captureLayoutFingerprints(
  edits: LayoutEdit[],
): { fingerprints: Record<string, ElementFingerprint>; baseline: PageBaseline } | null {
  try {
    const fingerprints: Record<string, ElementFingerprint> = {};
    for (const edit of edits) {
      for (const anchor of editAnchors(edit)) {
        if (fingerprints[anchor.signature]) continue;
        const { element, count: matches } = resolveAnchorDetailed(anchor);
        if (!element || matches !== 1) return null;
        fingerprints[anchor.signature] = captureFingerprint(element, true);
      }
    }
    return { fingerprints, baseline: capturePageBaseline(document) };
  } catch {
    // A save must never fail because the page could not be described; the view just goes without a fingerprint.
    return null;
  }
}
