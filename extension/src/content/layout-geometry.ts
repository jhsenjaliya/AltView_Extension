import { MAX_GEOMETRY_DELTA, type GeometryDelta } from "../shared/layout-authoring";
import type { Rect } from "../shared/types";
import { TransactionLedger } from "./adapters/transaction-ledger";
import { buildContentMap, type ContentMap } from "./content-map";
import { isLayoutSpacer, reclaimAdjacentSpace } from "./layout-spacing";

const EDGE_TOLERANCE = 2;
const MIN_WIDTH = 64;
const MIN_HEIGHT = 32;

export interface ElementGeometry {
  node: HTMLElement;
  rect: Rect;
  translateX: number;
  translateY: number;
  clip: Rect;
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
      top = Math.max(top, bounds.top + ancestor.clientTop);
      bottom = Math.min(bottom, bounds.top + ancestor.clientTop + ancestor.clientHeight);
    }
  }
  return {
    node, rect, translateX: offset[0], translateY: offset[1], clip: { x: left, y: top, width: right - left, height: bottom - top },
    documentWidth: doc.documentElement.scrollWidth,
    horizontalOverflow: node.scrollWidth - node.clientWidth,
    verticalOverflow: node.scrollHeight - node.clientHeight,
  };
}

export function adjustedRect(base: ElementGeometry, delta: GeometryDelta): Rect {
  return {
    x: base.rect.x + delta.x,
    y: base.rect.y + delta.y,
    width: base.rect.width + delta.width,
    height: base.rect.height + delta.height,
  };
}

export function fitsGeometry(base: ElementGeometry, rect: Rect): boolean {
  const { clip, rect: before } = base;
  return rect.width >= MIN_WIDTH && rect.height >= MIN_HEIGHT &&
    rect.x >= Math.min(clip.x, before.x) - EDGE_TOLERANCE &&
    rect.y >= Math.min(clip.y, before.y) - EDGE_TOLERANCE &&
    rect.x + rect.width <= Math.max(clip.x + clip.width, before.x + before.width) + EDGE_TOLERANCE &&
    rect.y + rect.height <= Math.max(clip.y + clip.height, before.y + before.height) + EDGE_TOLERANCE;
}

export function measureOccupiedSpace(base: ElementGeometry, region: Rect): ContentMap {
  return buildContentMap(base.node.ownerDocument, undefined, {
    exclude: base.node, region, ignorePaint: isLayoutSpacer,
  });
}

export function measureDragSpace(base: ElementGeometry): ContentMap {
  const { rect } = base;
  const pad = MAX_GEOMETRY_DELTA + EDGE_TOLERANCE;
  return measureOccupiedSpace(base, {
    x: rect.x - pad, y: rect.y - pad,
    width: rect.width + 2 * pad, height: rect.height + 2 * pad,
  });
}

export function hasClearSpace(base: ElementGeometry, after: Rect, map: ContentMap): boolean {
  if (!map.complete) return false;
  const before = base.rect;
  return !map.boxes.some((box) => {
    const left = Math.max(box.x, after.x);
    const right = Math.min(box.x + box.width, after.x + after.width);
    const top = Math.max(box.y, after.y);
    const bottom = Math.min(box.y + box.height, after.y + after.height);
    if (right - left <= EDGE_TOLERANCE || bottom - top <= EDGE_TOLERANCE) return false;
    // Native content can already intersect the selected element. Only reject new coverage.
    return left < before.x - EDGE_TOLERANCE || top < before.y - EDGE_TOLERANCE ||
      right > before.x + before.width + EDGE_TOLERANCE || bottom > before.y + before.height + EDGE_TOLERANCE;
  });
}

export function writeGeometry(ledger: TransactionLedger, base: ElementGeometry, delta: GeometryDelta): void {
  const { node, rect } = base;
  if (delta.x || delta.y) {
    ledger.setStyle(node, "translate", `${base.translateX + delta.x}px ${base.translateY + delta.y}px`, "important");
  }
  if (!delta.width && !delta.height) return;
  ledger.setStyle(node, "box-sizing", "border-box", "important");
  if (delta.width) {
    ledger.setStyle(node, "width", `${rect.width + delta.width}px`, "important");
    ledger.setStyle(node, "max-width", "none", "important");
    ledger.setStyle(node, "min-width", "0px", "important");
  }
  if (delta.height) {
    ledger.setStyle(node, "height", `${rect.height + delta.height}px`, "important");
    ledger.setStyle(node, "max-height", "none", "important");
    ledger.setStyle(node, "min-height", "0px", "important");
  }
}

export function matchesGeometry(base: ElementGeometry, wanted: Rect, actual: Rect, delta: GeometryDelta): boolean {
  const node = base.node;
  return Math.abs(actual.x - wanted.x) <= EDGE_TOLERANCE && Math.abs(actual.y - wanted.y) <= EDGE_TOLERANCE &&
    Math.abs(actual.width - wanted.width) <= EDGE_TOLERANCE &&
    ((delta.width && !delta.height) || Math.abs(actual.height - wanted.height) <= EDGE_TOLERANCE) &&
    node.ownerDocument.documentElement.scrollWidth <= base.documentWidth + EDGE_TOLERANCE &&
    node.scrollWidth - node.clientWidth <= Math.max(base.horizontalOverflow, 0) + EDGE_TOLERANCE &&
    node.scrollHeight - node.clientHeight <= Math.max(base.verticalOverflow, 0) + EDGE_TOLERANCE;
}

function makeRoom(
  ledger: TransactionLedger, base: ElementGeometry, wanted: Rect, delta: GeometryDelta,
): ElementGeometry | null {
  const beyondRightClip = wanted.x + wanted.width >
    Math.max(base.clip.x + base.clip.width, base.rect.x + base.rect.width) + EDGE_TOLERANCE;
  const horizontal = delta.width > 0 || delta.x > 0 && beyondRightClip;
  const vertical = delta.height > 0;
  if (!horizontal && !vertical) return fitsGeometry(base, wanted) ? base : null;
  reclaimAdjacentSpace(ledger, base.node, wanted, { width: horizontal, height: vertical, outerGutter: beyondRightClip });
  const newGeometry = inspectGeometry(base.node);
  if (!newGeometry) return null;
  if (!delta.width && Math.abs(newGeometry.rect.width - base.rect.width) > EDGE_TOLERANCE) {
    // Stretching a parent can also stretch its child; a position edit keeps the child's width.
    writeGeometry(ledger, newGeometry, { x: 0, y: 0, width: base.rect.width - newGeometry.rect.width, height: 0 });
  }
  const bounds = { ...base, clip: newGeometry.clip };
  return fitsGeometry(bounds, wanted) ? bounds : null;
}

export function applyGeometry(ledger: TransactionLedger, node: HTMLElement, delta: GeometryDelta): boolean {
  const base = inspectGeometry(node);
  if (!base) return false;
  const wanted = adjustedRect(base, delta);
  const bounds = makeRoom(ledger, base, wanted, delta);
  if (!bounds) return false;
  writeGeometry(ledger, base, delta);
  const actual = rectOf(node);
  return fitsGeometry(bounds, actual) && matchesGeometry(base, wanted, actual, delta) &&
    hasClearSpace(base, actual, measureOccupiedSpace(base, actual));
}

export function previewGeometry(
  ledger: TransactionLedger, base: ElementGeometry, delta: GeometryDelta, map: ContentMap,
): boolean {
  if (!base.node.isConnected) return false;
  const wanted = adjustedRect(base, delta);
  const isResize = Boolean(delta.width || delta.height);
  if (!isResize && !hasClearSpace(base, wanted, map)) return false;
  const bounds = makeRoom(ledger, base, wanted, delta);
  if (!bounds) return false;
  writeGeometry(ledger, base, delta);
  const actual = rectOf(base.node);
  if (!fitsGeometry(bounds, actual) || !matchesGeometry(base, wanted, actual, delta)) return false;
  // Resizing can push following siblings away from their old positions.
  return hasClearSpace(base, actual, map) ||
    (isResize && hasClearSpace(base, actual, measureOccupiedSpace(base, actual)));
}
