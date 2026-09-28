import {
  MIN_CONTENT_CLEARANCE_PX,
  STYLE_MATCH_MIN,
  SURFACE_UNIFORMITY_MIN,
} from "../shared/constants";
import type { PageStyleProfile, PlacementFit, Rect } from "../shared/types";
import { measureContentGap, panelRectIsClear } from "./detector";
import { analyzeSurface } from "./page-style";

/**
 * Real clearance a new box must keep from page content: the configured padding share of the
 * whitespace region's smaller side, never less than MIN_CONTENT_CLEARANCE_PX.
 */
export function requiredClearancePx(region: Rect, paddingRatio: number): number {
  return Math.max(
    MIN_CONTENT_CLEARANCE_PX,
    Math.round(Math.min(region.width, region.height) * Math.max(0, paddingRatio)),
  );
}

/** How strongly the page shows a look (card style or typography) the box can copy. */
export function styleMatchConfidence(pageStyle: PageStyleProfile | null): number {
  if (!pageStyle) {
    return 0;
  }
  return Math.max(pageStyle.cardConfidence, pageStyle.typographyConfidence);
}

/**
 * Decides whether a box at `rect` fully avoids content, keeps its clearance, sits on one
 * uniform surface, and can take on the page's look. `pageStyle === undefined` means the caller
 * has no style evidence to offer (for example a synthetic snapshot), so style is not gated.
 */
export function evaluatePlacementFit(
  rect: Rect,
  clearancePx: number,
  pageStyle: PageStyleProfile | null | undefined,
): PlacementFit {
  const blocked = (
    reason: PlacementFit["reason"],
    clearance = 0,
  ): PlacementFit => ({
    ok: false,
    confidence: 0,
    clearancePx: clearance,
    requiredClearancePx: clearancePx,
    surfaceUniformity: 0,
    surfaceColor: null,
    styleMatch: 0,
    reason,
  });

  const { verified, gapPx } = measureContentGap(rect, clearancePx * 2);
  if (!verified) {
    return blocked("unverified");
  }
  if (gapPx < 0 || !panelRectIsClear(rect)) {
    return blocked("overlap");
  }
  if (gapPx < clearancePx) {
    return blocked("clearance", gapPx);
  }

  const surface = analyzeSurface(rect);
  const styleMatch = pageStyle === undefined ? 1 : styleMatchConfidence(pageStyle);
  const clearanceScore = Math.min(1, gapPx / Math.max(1, clearancePx));
  const fit: PlacementFit = {
    ok: true,
    confidence: Math.min(clearanceScore, surface.uniformity, styleMatch),
    clearancePx: gapPx,
    requiredClearancePx: clearancePx,
    surfaceUniformity: surface.uniformity,
    surfaceColor: surface.color,
    styleMatch,
    reason: "ok",
  };

  if (surface.uniformity < SURFACE_UNIFORMITY_MIN) {
    return { ...fit, ok: false, reason: "surface" };
  }
  if (styleMatch < STYLE_MATCH_MIN) {
    return { ...fit, ok: false, reason: "style" };
  }
  return fit;
}
