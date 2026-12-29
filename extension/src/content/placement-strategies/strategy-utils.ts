import {
  MIN_CONTENT_CLEARANCE_PX,
  SAFE_VIEWPORT_MARGIN,
  SURFACE_UNIFORMITY_MIN,
} from "../../shared/constants";
import type { PlacementDecision, PlacementFit, Rect } from "../../shared/types";
import { getContentMap } from "../content-map";
import { measureContentGap, panelRectIsClear } from "../detector";
import { analyzeSurface } from "../page-style";

export function rectanglesOverlap(a: Rect, b: Rect, margin = 0): boolean {
  return (
    a.x < b.x + b.width + margin &&
    a.x + a.width + margin > b.x &&
    a.y < b.y + b.height + margin &&
    a.y + a.height + margin > b.y
  );
}

/**
 * Verifies boundaries, obstacle clearance, ContentMap boxes, multi-point hit testing, and
 * surface uniformity, returning a PlacementDecision when all checks pass.
 */
export function buildVerifiedStrategyDecision(options: {
  strategyId: string;
  rect: Rect;
  obstacles: Rect[];
  clearancePx: number;
  viewportWidth: number;
  viewportHeight: number;
  doc?: Document | null;
}): PlacementDecision | null {
  const { strategyId, rect, obstacles, clearancePx, viewportWidth, viewportHeight, doc } = options;

  if (
    rect.x < SAFE_VIEWPORT_MARGIN ||
    rect.y < SAFE_VIEWPORT_MARGIN ||
    rect.x + rect.width > viewportWidth - SAFE_VIEWPORT_MARGIN ||
    rect.y + rect.height > viewportHeight - SAFE_VIEWPORT_MARGIN
  ) {
    return null;
  }

  for (const obstacle of obstacles) {
    if (rectanglesOverlap(rect, obstacle, clearancePx)) {
      return null;
    }
  }

  const contentMap = getContentMap();
  if (contentMap?.boxes?.length) {
    for (const box of contentMap.boxes) {
      if (rectanglesOverlap(rect, box, MIN_CONTENT_CLEARANCE_PX)) {
        return null;
      }
    }
  }

  const gapReading = measureContentGap(rect, clearancePx);
  if (!gapReading.verified || gapReading.gapPx < 0 || gapReading.gapPx < clearancePx) {
    return null;
  }

  if (!panelRectIsClear(rect, clearancePx)) {
    return null;
  }

  const surface = doc ? analyzeSurface(rect, doc) : analyzeSurface(rect);
  if (surface.uniformity < SURFACE_UNIFORMITY_MIN) {
    return null;
  }

  const fit: PlacementFit = {
    ok: true,
    confidence: Math.min(1, surface.uniformity),
    clearancePx,
    requiredClearancePx: clearancePx,
    surfaceUniformity: surface.uniformity,
    surfaceColor: surface.color,
    styleMatch: 1,
    reason: "ok",
  };

  return {
    mode: "panel",
    selectedCandidateId: null,
    panelX: rect.x,
    panelY: rect.y,
    panelWidth: rect.width,
    panelHeight: rect.height,
    reasonCode: "SUCCESS",
    strategyId,
    shapeMatched: true,
    fit,
  };
}
