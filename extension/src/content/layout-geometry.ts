import type { GeometryDelta } from "../shared/layout-authoring";
import type { Rect } from "../shared/types";
import { TransactionLedger } from "./adapters/transaction-ledger";
import { buildContentMap } from "./content-map";
import { isLayoutSpacer, reclaimAdjacentSpace, type LayoutEdge } from "./layout-spacing";

const EDGE_TOLERANCE = 2;
const MIN_WIDTH = 64;
const MIN_HEIGHT = 32;

export interface ElementGeometry {
  node: HTMLElement;
  rect: Rect;
  translateX: number;
  translateY: number;
  clip: Rect;
  visible: Rect;
  documentWidth: number;
  horizontalOverflow: number;
  verticalOverflow: number;
}

function rectOf(node: HTMLElement): Rect {
  const { left, top, width, height } = node.getBoundingClientRect();
  return { x: left, y: top, width, height };
}

function translation(value: string): [number, number] | null {
  if (!value || value === "none") return [0, 0];
  const match = /^(-?[0-9.]+)px(?: (-?[0-9.]+)px)?$/.exec(value);
  if (!match) return null;
  const x = Number(match[1]);
  const y = Number(match[2] ?? 0);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

export function inspectGeometry(node: HTMLElement): ElementGeometry | null {
  if (!node.isConnected || !node.parentElement || !node.getClientRects().length) return null;
  const doc = node.ownerDocument;
  const view = doc.defaultView;
  if (!view) return null;
  const style = view.getComputedStyle(node);
  const offset = translation(style.translate);
  if (!offset || style.transform !== "none" || style.scale !== "none" || style.rotate !== "none" ||
      ["fixed", "absolute"].includes(style.position) || ["inline", "contents", "none"].includes(style.display) ||
      style.visibility !== "visible") return null;
  const rect = rectOf(node);
  if (rect.width < MIN_WIDTH || rect.height < MIN_HEIGHT) return null;

  let left = 0;
  let right = doc.documentElement.clientWidth;
  let top = -view.scrollY;
  let bottom = Infinity;
  let visibleTop = 0;
  let visibleBottom = view.innerHeight;
  for (let ancestor: HTMLElement | null = node.parentElement; ancestor && ancestor !== doc.body && ancestor !== doc.documentElement;
    ancestor = ancestor.parentElement) {
    const parentStyle = view.getComputedStyle(ancestor);
    if (parentStyle.transform !== "none" || parentStyle.scale !== "none" || parentStyle.rotate !== "none") return null;
    const paintClip = /\b(paint|strict|content)\b/.test(parentStyle.contain);
    if (parentStyle.overflowX === "visible" && parentStyle.overflowY === "visible" && !paintClip) continue;
    const bounds = ancestor.getBoundingClientRect();
    if (parentStyle.overflowX !== "visible" || paintClip) {
      left = Math.max(left, bounds.left + ancestor.clientLeft);
      right = Math.min(right, bounds.left + ancestor.clientLeft + ancestor.clientWidth);
    }
    if (parentStyle.overflowY !== "visible" || paintClip) {
      const edge = bounds.top + ancestor.clientTop;
      const end = edge + ancestor.clientHeight;
      visibleTop = Math.max(visibleTop, edge);
      visibleBottom = Math.min(visibleBottom, end);
      if (["auto", "scroll"].includes(parentStyle.overflowY)) {
        // A scrollable rail can grow its contents beyond the currently visible bottom.
        top = Math.max(top, edge - ancestor.scrollTop);
      } else {
        top = Math.max(top, edge);
        bottom = Math.min(bottom, end);
      }
    }
  }
  const x = Math.max(rect.x, left);
  const y = Math.max(rect.y, visibleTop);
  return {
    node, rect, translateX: offset[0], translateY: offset[1], clip: { x: left, y: top, width: right - left, height: bottom - top },
    visible: { x, y, width: Math.max(0, Math.min(right, rect.x + rect.width) - x),
      height: Math.max(0, Math.min(visibleBottom, rect.y + rect.height) - y) },
    documentWidth: doc.documentElement.scrollWidth,
    horizontalOverflow: node.scrollWidth - node.clientWidth,
    verticalOverflow: node.scrollHeight - node.clientHeight,
  };
}

function adjustedRect(base: ElementGeometry, delta: GeometryDelta): Rect {
  return {
    x: base.rect.x + delta.x,
    y: base.rect.y + delta.y,
    width: base.rect.width + delta.width,
    height: base.rect.height + delta.height,
  };
}

function fitsGeometry(base: ElementGeometry, rect: Rect): boolean {
  const { clip, rect: before } = base;
  return rect.width >= MIN_WIDTH && rect.height >= MIN_HEIGHT &&
    rect.x >= Math.min(clip.x, before.x) - EDGE_TOLERANCE &&
    rect.y >= Math.min(clip.y, before.y) - EDGE_TOLERANCE &&
    rect.x + rect.width <= Math.max(clip.x + clip.width, before.x + before.width) + EDGE_TOLERANCE &&
    rect.y + rect.height <= Math.max(clip.y + clip.height, before.y + before.height) + EDGE_TOLERANCE;
}

const CLEAR_SPACE_NODE_BUDGET = 25000;

// Measure only newly covered strips using a single content-map walk scoped to those strips.
// A large feed or a tall sidebar (especially with shadow DOM) is expensive to walk repeatedly.
function hasClearSpace(node: HTMLElement, before: Rect, after: Rect): boolean {
  const right = after.x + after.width;
  const bottom = after.y + after.height;
  const overlapLeft = Math.max(before.x, after.x);
  const overlapRight = Math.min(before.x + before.width, right);
  const strips: Rect[] = overlapRight <= overlapLeft ? [after] : [
    { ...after, width: overlapLeft - after.x },
    { ...after, x: overlapRight, width: right - overlapRight },
    { x: overlapLeft, y: after.y, width: overlapRight - overlapLeft, height: Math.min(bottom, before.y) - after.y },
    { x: overlapLeft, y: Math.max(after.y, before.y + before.height),
      width: overlapRight - overlapLeft, height: bottom - Math.max(after.y, before.y + before.height) },
  ];
  const active = strips.filter((region) => region.width > EDGE_TOLERANCE && region.height > EDGE_TOLERANCE);
  if (!active.length) return true;
  const unionLeft = Math.min(...active.map((region) => region.x));
  const unionTop = Math.min(...active.map((region) => region.y));
  const unionRight = Math.max(...active.map((region) => region.x + region.width));
  const unionBottom = Math.max(...active.map((region) => region.y + region.height));
  const map = buildContentMap(node.ownerDocument, CLEAR_SPACE_NODE_BUDGET, {
    exclude: node,
    region: { x: unionLeft, y: unionTop, width: unionRight - unionLeft, height: unionBottom - unionTop },
    regions: active,
    boxesOnly: true,
    ignorePaint: isLayoutSpacer,
    includeScrollableContents: true,
    ignoreViewportOverlaysOverlapping: before,
  });
  if (!map.complete) return false;
  return active.every((region) => !map.boxes.some((box) =>
    Math.min(box.x + box.width, region.x + region.width) - Math.max(box.x, region.x) > EDGE_TOLERANCE &&
    Math.min(box.y + box.height, region.y + region.height) - Math.max(box.y, region.y) > EDGE_TOLERANCE));
}

function edgePosition(rect: Rect, edge: LayoutEdge): number {
  switch (edge) {
    case "left": return rect.x;
    case "right": return rect.x + rect.width;
    case "top": return rect.y;
    case "bottom": return rect.y + rect.height;
  }
}

function makeRoom(ledger: TransactionLedger, base: ElementGeometry, wanted: Rect, delta: GeometryDelta): Rect | null {
  const edges = ["left", "right", "top", "bottom"] as const;
  for (const edge of edges) {
    const direction = edge === "left" || edge === "top" ? -1 : 1;
    const requested = edgePosition(wanted, edge);
    const original = edgePosition(base.rect, edge);
    if ((requested - original) * direction <= EDGE_TOLERANCE) continue;

    const pastClip = (requested - edgePosition(base.clip, edge)) * direction > EDGE_TOLERANCE;
    const growing = (edge === "left" || edge === "right" ? delta.width : delta.height) > 0;
    if (growing || pastClip) reclaimAdjacentSpace(ledger, base.node, edge, requested, pastClip);
  }
  const geometry = inspectGeometry(base.node);
  if (!geometry || !fitsGeometry({ ...base, clip: geometry.clip }, wanted)) return null;
  return geometry.clip;
}

function writeSize(ledger: TransactionLedger, node: HTMLElement, dimension: "width" | "height", size: number): void {
  ledger.setStyle(node, "box-sizing", "border-box", "important");
  ledger.setStyle(node, dimension, `${size}px`, "important");
  ledger.setStyle(node, "min-" + dimension, "0px", "important");
  ledger.setStyle(node, "max-" + dimension, "none", "important");
}

function writeGeometry(ledger: TransactionLedger, base: ElementGeometry, wanted: Rect, delta: GeometryDelta): void {
  const { node } = base;
  const geometry = rectOf(node);
  const preserveHeight = delta.height !== 0 || delta.width === 0;
  if (delta.width || Math.abs(wanted.width - geometry.width) > EDGE_TOLERANCE) {
    writeSize(ledger, node, "width", wanted.width);
  }
  if (delta.height || (preserveHeight && Math.abs(wanted.height - rectOf(node).height) > EDGE_TOLERANCE)) {
    writeSize(ledger, node, "height", wanted.height);
    if (delta.height < 0 && node.scrollHeight - node.clientHeight > base.verticalOverflow + EDGE_TOLERANCE &&
        getComputedStyle(node).overflowY === "visible") {
      ledger.setStyle(node, "overflow-y", "auto", "important");
    }
  }
  // Borrowing from a leading track or resizing a centered box may move the
  // element in normal flow. Apply only the offset still needed after reflow.
  const actual = rectOf(node);
  const x = wanted.x - actual.x;
  const y = wanted.y - actual.y;
  if (Math.abs(x) > 0.1 || Math.abs(y) > 0.1) {
    ledger.setStyle(node, "translate", `${base.translateX + x}px ${base.translateY + y}px`, "important");
  }
}

export function previewGeometry(ledger: TransactionLedger, base: ElementGeometry, delta: GeometryDelta): boolean {
  if (!base.node.isConnected) return false;
  const wanted = adjustedRect(base, delta);
  if (wanted.width < MIN_WIDTH || wanted.height < MIN_HEIGHT) return false;
  const clip = makeRoom(ledger, base, wanted, delta);
  if (!clip) return false;
  writeGeometry(ledger, base, wanted, delta);
  const { node } = base;
  const actual = rectOf(node);
  const scrollY = ["auto", "scroll"].includes(getComputedStyle(node).overflowY);
  return fitsGeometry({ ...base, clip }, actual) &&
    Math.abs(actual.x - wanted.x) <= EDGE_TOLERANCE && Math.abs(actual.y - wanted.y) <= EDGE_TOLERANCE &&
    Math.abs(actual.width - wanted.width) <= EDGE_TOLERANCE &&
    ((delta.width && !delta.height) || Math.abs(actual.height - wanted.height) <= EDGE_TOLERANCE) &&
    node.ownerDocument.documentElement.scrollWidth <= base.documentWidth + EDGE_TOLERANCE &&
    node.scrollWidth - node.clientWidth <= Math.max(base.horizontalOverflow, 0) + EDGE_TOLERANCE &&
    (scrollY || node.scrollHeight - node.clientHeight <= Math.max(base.verticalOverflow, 0) + EDGE_TOLERANCE) &&
    hasClearSpace(node, base.rect, actual);
}

export function applyGeometry(ledger: TransactionLedger, node: HTMLElement, delta: GeometryDelta): boolean {
  const base = inspectGeometry(node);
  return !!base && previewGeometry(ledger, base, delta);
}
