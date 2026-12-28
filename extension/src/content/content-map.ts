import { CONTENT_MAP_NODE_BUDGET, PANEL_HOST_ID } from "../shared/constants";
import { colorChannelDistance, nonTransparentColor } from "../shared/color";
import type { Rect } from "../shared/types";

/**
 * A per-cycle inventory of everything visible near the viewport: text line boxes, controls,
 * media, and painted boxes. Point-sampled hit testing misses content thinner than a sample
 * step (a single text line, an icon, a divider); this map is what lets placement prove a box
 * really touches nothing.
 */

export type ContentKind = "text" | "control" | "media" | "painted";

export interface ContentBox extends Rect {
  kind: ContentKind;
}

export interface BoxStyleSample {
  rect: Rect;
  radius: number;
  borderWidth: number;
  borderStyle: string;
  borderColor: string;
  boxShadow: string;
  background: string | null;
  surface: string | null;
  paddingX: number;
  paddingY: number;
}

export interface TextStyleSample {
  fontFamily: string;
  fontSize: number;
  color: string;
  textAlign: string;
  weight: number;
}

export interface ContentMap {
  boxes: ContentBox[];
  boxStyles: BoxStyleSample[];
  textStyles: TextStyleSample[];
  /** False when the walk ran out of budget: nothing can then be proven clear. */
  complete: boolean;
  region: Rect;
  viewportWidth: number;
  viewportHeight: number;
  scrollX: number;
  scrollY: number;
  builtAt: number;
  buckets: Map<number, number[]>;
}

interface WalkFrame {
  element: Element;
  clip: Rect | null;
  faded: boolean;
  surface: string | null;
}

const REGION_MARGIN_PX = 96;
const BUCKET_SIZE_PX = 96;
const BUCKET_OFFSET = 1024;
const CACHE_TTL_MS = 400;
const MAX_TEXT_SAMPLE_WEIGHT = 400;

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "HEAD",
  "META",
  "LINK",
  "TITLE",
  "BASE",
]);

const MEDIA_TAGS = new Set([
  "IMG",
  "VIDEO",
  "CANVAS",
  "SVG",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "AUDIO",
  "PROGRESS",
  "METER",
]);

const CONTROL_TAGS = new Set([
  "A",
  "BUTTON",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "SUMMARY",
  "LABEL",
]);

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "menuitem",
  "slider",
  "textbox",
  "combobox",
  "searchbox",
]);

function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function overlapsMoreThan(a: Rect, b: Rect, tolerance: number): boolean {
  return (
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > tolerance &&
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > tolerance
  );
}

function intersectRects(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

function toRect(domRect: DOMRect | DOMRectReadOnly): Rect {
  return { x: domRect.left, y: domRect.top, width: domRect.width, height: domRect.height };
}

function isInjectedHost(element: Element): boolean {
  const id = element.id ?? "";
  return (
    id === PANEL_HOST_ID ||
    id.startsWith(`${PANEL_HOST_ID}-`) ||
    element.hasAttribute("data-myspace-assistant") ||
    element.hasAttribute("data-myspace-assistant-debug")
  );
}

function isInteractive(element: Element, tag: string): boolean {
  if (CONTROL_TAGS.has(tag)) {
    return true;
  }
  const role = (element.getAttribute("role") ?? "").toLowerCase();
  if (INTERACTIVE_ROLES.has(role)) {
    return true;
  }
  return element.hasAttribute("contenteditable") && element.getAttribute("contenteditable") !== "false";
}

function px(value: string | null | undefined): number {
  const parsed = Number.parseFloat(value ?? "");
  return Number.isFinite(parsed) ? parsed : 0;
}

function hasVisibleBorder(style: CSSStyleDeclaration): boolean {
  return (
    style.borderTopStyle !== "none" &&
    style.borderTopStyle !== "hidden" &&
    px(style.borderTopWidth) > 0 &&
    nonTransparentColor(style.borderTopColor) !== null
  ) || (
    style.borderLeftStyle !== "none" &&
    style.borderLeftStyle !== "hidden" &&
    px(style.borderLeftWidth) > 0 &&
    nonTransparentColor(style.borderLeftColor) !== null
  ) || (
    style.borderBottomStyle !== "none" &&
    style.borderBottomStyle !== "hidden" &&
    px(style.borderBottomWidth) > 0 &&
    nonTransparentColor(style.borderBottomColor) !== null
  ) || (
    style.borderRightStyle !== "none" &&
    style.borderRightStyle !== "hidden" &&
    px(style.borderRightWidth) > 0 &&
    nonTransparentColor(style.borderRightColor) !== null
  );
}

function hasShadow(style: CSSStyleDeclaration): boolean {
  const shadow = (style.boxShadow ?? "").trim();
  return shadow !== "" && shadow !== "none";
}

function hasBackgroundImage(style: CSSStyleDeclaration): boolean {
  const image = (style.backgroundImage ?? "").trim();
  return image !== "" && image !== "none";
}

/** Paint that is actually distinguishable from the surface the element sits on. */
function hasDistinctPaint(style: CSSStyleDeclaration, surface: string | null): boolean {
  const background = nonTransparentColor(style.backgroundColor);
  const distinctBackground =
    background !== null && (surface === null || colorChannelDistance(background, surface) > 2);
  return distinctBackground || hasBackgroundImage(style) || hasVisibleBorder(style) || hasShadow(style);
}

function clipsOverflow(style: CSSStyleDeclaration): boolean {
  return [style.overflow, style.overflowX, style.overflowY].some(
    (value) => Boolean(value) && value.split(" ").some((part) => part !== "visible"),
  );
}

function openShadowRoot(element: Element): ShadowRoot | null {
  const extensionDom = (globalThis as {
    chrome?: { dom?: { openOrClosedShadowRoot?: (host: HTMLElement) => ShadowRoot | null } };
  }).chrome?.dom;
  if (typeof extensionDom?.openOrClosedShadowRoot === "function" && element instanceof HTMLElement) {
    try {
      return extensionDom.openOrClosedShadowRoot(element) ?? null;
    } catch {
      return element.shadowRoot;
    }
  }
  return element.shadowRoot;
}

function pageCanvasColor(doc: Document): string | null {
  const view = doc.defaultView;
  if (!view) {
    return null;
  }
  const body = doc.body ? nonTransparentColor(view.getComputedStyle(doc.body).backgroundColor) : null;
  return body ?? nonTransparentColor(view.getComputedStyle(doc.documentElement).backgroundColor);
}

function bucketKey(column: number, row: number): number {
  return (row + BUCKET_OFFSET) * (BUCKET_OFFSET * 4) + (column + BUCKET_OFFSET);
}

function indexBoxes(boxes: ContentBox[]): Map<number, number[]> {
  const buckets = new Map<number, number[]>();
  boxes.forEach((box, index) => {
    const startColumn = Math.floor(box.x / BUCKET_SIZE_PX);
    const endColumn = Math.floor((box.x + box.width) / BUCKET_SIZE_PX);
    const startRow = Math.floor(box.y / BUCKET_SIZE_PX);
    const endRow = Math.floor((box.y + box.height) / BUCKET_SIZE_PX);
    for (let row = startRow; row <= endRow; row += 1) {
      for (let column = startColumn; column <= endColumn; column += 1) {
        const key = bucketKey(column, row);
        const bucket = buckets.get(key);
        if (bucket) {
          bucket.push(index);
        } else {
          buckets.set(key, [index]);
        }
      }
    }
  });
  return buckets;
}

export function buildContentMap(
  doc: Document = document,
  nodeBudget = CONTENT_MAP_NODE_BUDGET,
  options?: {
    exclude: Element;
    region: Rect;
    regions?: Rect[];
    boxesOnly?: boolean;
    ignorePaint?: (node: Element, style: CSSStyleDeclaration) => boolean;
    includeScrollableContents?: boolean;
    /** Skip fixed/sticky overlays that already overlap this rect (e.g. a fixed header above a scrolled block). */
    ignoreViewportOverlaysOverlapping?: Rect;
  },
): ContentMap {
  const view = doc.defaultView ?? window;
  const viewportWidth = view.innerWidth;
  const viewportHeight = view.innerHeight;
  const region: Rect = options?.region ?? {
    x: -REGION_MARGIN_PX,
    y: -REGION_MARGIN_PX,
    width: viewportWidth + REGION_MARGIN_PX * 2,
    height: viewportHeight + REGION_MARGIN_PX * 2,
  };
  const targetRegions = options?.regions;
  const boxesOnly = options?.boxesOnly === true;
  const viewportRect: Rect = { x: 0, y: 0, width: viewportWidth, height: viewportHeight };
  const boxes: ContentBox[] = [];
  const boxStyles: BoxStyleSample[] = [];
  const textStyles: TextStyleSample[] = [];
  let complete = true;

  const intersectsTarget = (rect: Rect): boolean =>
    targetRegions ? targetRegions.some((target) => rectsIntersect(rect, target)) : rectsIntersect(rect, region);

  const record = (rect: Rect, kind: ContentKind, clip: Rect | null): void => {
    const visible = clip ? intersectRects(rect, clip) : rect;
    if (visible.width < 1 || visible.height < 1 || Math.max(visible.width, visible.height) < 4) {
      return;
    }
    if (!intersectsTarget(visible)) {
      return;
    }
    boxes.push({ ...visible, kind });
  };

  const range = typeof doc.createRange === "function" ? doc.createRange() : null;
  const canMeasureText = Boolean(range && typeof range.getClientRects === "function");
  const pageSurface = pageCanvasColor(doc);
  const isPageSurface = (rect: Rect): boolean =>
    rect.width >= viewportWidth * 0.9 && rect.height >= viewportHeight * 0.65;

  const stack: WalkFrame[] = [];
  const topLevel = doc.documentElement ? Array.from(doc.documentElement.children) : [];
  for (let index = topLevel.length - 1; index >= 0; index -= 1) {
    stack.push({ element: topLevel[index], clip: null, faded: false, surface: pageSurface });
  }

  let budget = nodeBudget;

  while (stack.length > 0) {
    const frame = stack.pop() as WalkFrame;
    const { element } = frame;
    budget -= 1;
    if (budget < 0) {
      complete = false;
      break;
    }

    const tag = element.tagName.toUpperCase();
    if (SKIP_TAGS.has(tag) || isInjectedHost(element) || element === options?.exclude ||
        element.id === "altview-layout-editor") {
      continue;
    }

    const rect = toRect(element.getBoundingClientRect());
    const sized = rect.width > 0 && rect.height > 0;
    const onSelectedPath = options?.includeScrollableContents && element.contains(options.exclude);
    const inTarget = !sized || intersectsTarget(rect);
    // Off-screen subtrees are skipped; grid hit testing backstops positioned descendants.
    if (sized && !inTarget && !onSelectedPath) {
      continue;
    }

    const style = view.getComputedStyle(element);
    if (style.display === "none" || style.contentVisibility === "hidden") {
      continue;
    }

    const faded = frame.faded || (Boolean(style.opacity) && px(style.opacity) === 0);
    const hiddenByVisibility = style.visibility === "hidden" || style.visibility === "collapse";
    const visible = !faded && !hiddenByVisibility;
    const positioned = style.position === "absolute" || style.position === "fixed";
    const viewportOverlay = style.position === "fixed" || style.position === "sticky";
    if (
      viewportOverlay &&
      sized &&
      options?.ignoreViewportOverlaysOverlapping &&
      !element.contains(options.exclude) &&
      overlapsMoreThan(rect, options.ignoreViewportOverlaysOverlapping, 2)
    ) {
      continue;
    }
    // Absolutely positioned boxes may escape an ancestor's overflow clip, so keep them unclipped.
    const clip = positioned ? null : frame.clip;
    const isRoot = tag === "BODY" || tag === "HTML";
    const interactive = isInteractive(element, tag);

    if (sized && !isRoot) {
      if (MEDIA_TAGS.has(tag)) {
        if (visible) {
          record(rect, "media", clip);
        }
      } else if (interactive) {
        // A transparent control still takes clicks, so a box over it would block the page.
        if (!hiddenByVisibility && (!faded || style.pointerEvents !== "none")) {
          record(rect, "control", clip);
        }
      } else if (visible && hasDistinctPaint(style, frame.surface) && !isPageSurface(rect) &&
          (!options || (!element.contains(options.exclude) && !options.ignorePaint?.(element, style)))) {
        record(rect, "painted", clip);
        if (
          !boxesOnly &&
          rect.width >= 96 &&
          rect.height >= 48 &&
          rect.width <= viewportWidth * 0.85 &&
          rect.height <= viewportHeight * 0.9 &&
          rectsIntersect(rect, viewportRect)
        ) {
          boxStyles.push({
            rect,
            radius: px(style.borderTopLeftRadius),
            borderWidth: hasVisibleBorder(style) ? px(style.borderTopWidth) : 0,
            borderStyle: style.borderTopStyle || "solid",
            borderColor: style.borderTopColor || "",
            boxShadow: hasShadow(style) ? style.boxShadow : "none",
            background: nonTransparentColor(style.backgroundColor),
            surface: frame.surface,
            paddingX: px(style.paddingLeft),
            paddingY: px(style.paddingTop),
          });
        }
      }
    }

    if (visible && canMeasureText && range && inTarget) {
      let textLength = 0;
      const { childNodes } = element;
      for (let index = 0; index < childNodes.length; index += 1) {
        const node = childNodes[index];
        if (node.nodeType !== Node.TEXT_NODE) {
          continue;
        }
        const text = (node.textContent ?? "").trim();
        if (!text) {
          continue;
        }
        budget -= 1;
        textLength += text.length;
        range.selectNodeContents(node);
        const lineRects = range.getClientRects();
        for (let lineIndex = 0; lineIndex < lineRects.length; lineIndex += 1) {
          record(toRect(lineRects[lineIndex]), "text", clip);
        }
      }
      if (!boxesOnly && textLength > 0 && sized && rectsIntersect(rect, viewportRect)) {
        textStyles.push({
          fontFamily: style.fontFamily,
          fontSize: px(style.fontSize),
          color: style.color,
          textAlign: style.textAlign,
          weight: Math.min(MAX_TEXT_SAMPLE_WEIGHT, textLength),
        });
      }
    }

    if (MEDIA_TAGS.has(tag)) {
      continue;
    }

    let childClip = clip;
    if (sized && clipsOverflow(style)) {
      const scrollable = onSelectedPath && ["auto", "scroll"].includes(style.overflowY);
      // Layout editing also needs to see siblings farther down the same scrollable pane.
      const bottom = Math.max(rect.y + rect.height, region.y + region.height);
      const bounds = scrollable ? { ...rect, height: bottom - rect.y } : rect;
      childClip = childClip ? intersectRects(childClip, bounds) : bounds;
      if (childClip.width <= 0 || childClip.height <= 0) {
        continue;
      }
    }
    const childSurface = nonTransparentColor(style.backgroundColor) ?? frame.surface;
    const shadowRoot = openShadowRoot(element);
    if (shadowRoot) {
      const shadowChildren = shadowRoot.children;
      for (let index = shadowChildren.length - 1; index >= 0; index -= 1) {
        stack.push({ element: shadowChildren[index], clip: childClip, faded, surface: childSurface });
      }
    } else if (
      tag.includes("-") &&
      element.children.length === 0 &&
      sized &&
      visible &&
      !isPageSurface(rect)
    ) {
      // A custom element whose rendering we cannot inspect is treated as opaque content.
      record(rect, "painted", clip);
    }
    const { children } = element;
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({ element: children[index], clip: childClip, faded, surface: childSurface });
    }
  }

  return {
    boxes,
    boxStyles,
    textStyles,
    complete,
    region,
    viewportWidth,
    viewportHeight,
    scrollX: view.scrollX,
    scrollY: view.scrollY,
    builtAt: Date.now(),
    buckets: indexBoxes(boxes),
  };
}

let cachedMap: ContentMap | null = null;
let generation = 0;
let cachedGeneration = -1;

/** Forces the next `getContentMap()` to re-walk the page (called once per detection cycle). */
export function invalidateContentMap(): void {
  generation += 1;
}

export function getContentMap(): ContentMap {
  const now = Date.now();
  if (
    cachedMap &&
    cachedGeneration === generation &&
    now - cachedMap.builtAt < CACHE_TTL_MS &&
    cachedMap.scrollX === window.scrollX &&
    cachedMap.scrollY === window.scrollY &&
    cachedMap.viewportWidth === window.innerWidth &&
    cachedMap.viewportHeight === window.innerHeight
  ) {
    return cachedMap;
  }
  cachedMap = buildContentMap(document);
  cachedGeneration = generation;
  return cachedMap;
}

/**
 * Smallest gap in px between `rect` and any recorded content, searching up to `searchPx`
 * away. Returns -1 when the rect overlaps content, and `searchPx` when nothing is that close.
 */
export function contentGap(map: ContentMap, rect: Rect, searchPx: number): number {
  const search = Math.max(0, searchPx);
  const startColumn = Math.floor((rect.x - search) / BUCKET_SIZE_PX);
  const endColumn = Math.floor((rect.x + rect.width + search) / BUCKET_SIZE_PX);
  const startRow = Math.floor((rect.y - search) / BUCKET_SIZE_PX);
  const endRow = Math.floor((rect.y + rect.height + search) / BUCKET_SIZE_PX);
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const seen = new Set<number>();
  let nearest = search;

  for (let row = startRow; row <= endRow; row += 1) {
    for (let column = startColumn; column <= endColumn; column += 1) {
      const bucket = map.buckets.get(bucketKey(column, row));
      if (!bucket) {
        continue;
      }
      for (const index of bucket) {
        if (seen.has(index)) {
          continue;
        }
        seen.add(index);
        const box = map.boxes[index];
        const boxRight = box.x + box.width;
        const boxBottom = box.y + box.height;
        const dx = Math.max(0, box.x - right, rect.x - boxRight);
        const dy = Math.max(0, box.y - bottom, rect.y - boxBottom);
        if (dx === 0 && dy === 0) {
          const overlaps = box.x < right && boxRight > rect.x && box.y < bottom && boxBottom > rect.y;
          if (overlaps) {
            return -1;
          }
        }
        const gap = Math.hypot(dx, dy);
        if (gap < nearest) {
          nearest = gap;
        }
      }
    }
  }

  return nearest;
}
