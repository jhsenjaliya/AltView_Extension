import {
  FLEX_MIN_PANEL_HEIGHT,
  MIN_CONTENT_CLEARANCE_PX,
  SAFE_VIEWPORT_MARGIN,
  SURFACE_UNIFORMITY_MIN,
} from "../../shared/constants";
import type {
  PlacementDecision,
  PlacementFit,
  Rect,
} from "../../shared/types";
import { getContentMap } from "../content-map";
import { measureContentGap, panelRectIsClear } from "../detector";
import { analyzeSurface } from "../page-style";
import type {
  PlacementStrategy,
  PlacementStrategyContext,
} from "./strategy-types";

export interface ColumnCardGroup {
  x: number;
  width: number;
  bottomDocY: number;
  typicalHeight: number;
  borderRadius: number;
  cards: Rect[];
}

/**
 * Strategy for continuing vertical columns of cards on a webpage (e.g. Google Search right rail,
 * sidebars, documentation columns, product panels).
 *
 * When a page has existing cards in a vertical rail (such as 2 vertical rectangles on the right side of Google Search),
 * as the user moves or scrolls the page, this strategy identifies the column, continues it with an exact matching
 * rectangle below where whitespace is available, and locks it into document flow without jittering on micro-moves.
 */
export class ColumnContinuationStrategy implements PlacementStrategy {
  readonly id = "column-continuation";
  readonly name = "Vertical Column & Rail Continuation";

  canApply(context: PlacementStrategyContext): boolean {
    if (context.prefs.heroCompanionPlacementEnabled === false) {
      return false;
    }

    const doc = context.doc ?? (typeof document !== "undefined" ? document : null);
    if (!doc || !doc.body) {
      return false;
    }

    const group = this.findDominantColumn(doc);
    return group !== null;
  }

  solve(context: PlacementStrategyContext): PlacementDecision | null {
    const doc = context.doc ?? (typeof document !== "undefined" ? document : null);
    if (!doc || !doc.body) {
      return null;
    }

    const group = this.findDominantColumn(doc);
    if (!group) {
      return null;
    }

    const viewportWidth = context.snapshot.viewportWidth;
    const viewportHeight = context.snapshot.viewportHeight;
    const scrollY = typeof window !== "undefined" ? window.scrollY : 0;
    const GUTTER = 16;

    // The continuation starts below the bottom-most card in the column
    const continuationDocY = group.bottomDocY + GUTTER;
    const continuationVpY = continuationDocY - scrollY;

    // Available vertical space in current viewport below the column cards
    let targetVpY: number;
    let availableHeight: number;

    if (continuationVpY >= SAFE_VIEWPORT_MARGIN) {
      targetVpY = continuationVpY;
      availableHeight = viewportHeight - targetVpY - SAFE_VIEWPORT_MARGIN;
    } else {
      // Scrolled past the top of the whitespace: align with safe top margin in current viewport
      targetVpY = SAFE_VIEWPORT_MARGIN;
      availableHeight = viewportHeight - SAFE_VIEWPORT_MARGIN * 2;
    }

    // Must have enough height for a comfortable panel
    const minHeight = Math.max(FLEX_MIN_PANEL_HEIGHT, 160);
    if (availableHeight < minHeight) {
      return null;
    }

    // Target height echoes the cards in that column (or comfortable height), clamped to available space
    const targetHeight = Math.max(
      minHeight,
      Math.min(group.typicalHeight, availableHeight, 600),
    );

    // Exact matching rectangle: exact same X and exact same Width as the cards in the column!
    const candidateRect: Rect = {
      x: Math.round(group.x),
      y: Math.round(targetVpY),
      width: Math.round(group.width),
      height: Math.round(targetHeight),
    };

    // Absolute zero-overlap verification
    const clearancePx = MIN_CONTENT_CLEARANCE_PX;
    if (
      !this.verifyZeroOverlap(
        candidateRect,
        group.cards,
        clearancePx,
        viewportWidth,
        viewportHeight,
        doc,
      )
    ) {
      return null;
    }

    const surface = analyzeSurface(candidateRect, doc);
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
      panelX: candidateRect.x,
      panelY: candidateRect.y,
      panelWidth: candidateRect.width,
      panelHeight: candidateRect.height,
      reasonCode: "SUCCESS",
      strategyId: this.id,
      shapeMatched: true,
      fit,
    };
  }

  /**
   * Scans the document for vertical columns of cards (e.g. Google Search right rail #rhs,
   * knowledge panels, sidebar cards).
   */
  public findDominantColumn(doc: Document): ColumnCardGroup | null {
    const cardSelectors = [
      "#rhs > div",
      "#rhs .g",
      "#rhs .kp-wholepage",
      "#rhs [data-ved]",
      ".rhsvw",
      ".kp-wholepage",
      ".g-blk",
      "[data-async-context*='query'] #rhs > div",
      "[role='complementary'] .card",
      "[role='complementary'] > div",
      ".card",
      "[class*='-card']",
      "[class*='_card']",
    ];

    const scrollY = typeof window !== "undefined" ? window.scrollY : 0;
    const rawCards: Array<Rect & { docY: number; radius: number }> = [];
    // Several selectors match the same card (#rhs > div, #rhs .g, ...); count each element once.
    const seen = new Set<Element>();

    for (const selector of cardSelectors) {
      try {
        const elements = Array.from(doc.querySelectorAll(selector));
        for (const el of elements) {
          if (seen.has(el)) continue;
          seen.add(el);
          const html = el as HTMLElement;
          if (
            html.id === "myspace-assist-host" ||
            html.id.startsWith("myspace-assist-host-") ||
            html.hasAttribute("data-myspace-assistant") ||
            html.hasAttribute("data-myspace-managed")
          ) {
            continue;
          }

          if (typeof html.getBoundingClientRect !== "function") continue;
          const rect = html.getBoundingClientRect();

          // Must be substantial card: width between 200px and 600px, height >= 100px
          if (rect.width < 200 || rect.width > 650 || rect.height < 100) {
            continue;
          }

          const computed = window.getComputedStyle(html);
          if (
            computed.display === "none" ||
            computed.visibility === "hidden" ||
            Number.parseFloat(computed.opacity || "1") === 0
          ) {
            continue;
          }

          const docY = Math.round(rect.top + scrollY);
          const radius = Number.parseFloat(computed.borderRadius) || 8;

          rawCards.push({
            // Viewport x, like y: the candidate rect and overlap checks are viewport rects.
            x: Math.round(rect.left),
            y: Math.round(rect.top),
            docY,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            radius,
          });
        }
      } catch {
        // Continue to next selector
      }
    }

    if (rawCards.length === 0) {
      return null;
    }

    // Cluster cards by X coordinate (column grouping)
    interface ColumnCluster {
      x: number;
      width: number;
      cards: Array<Rect & { docY: number; radius: number }>;
    }
    const clusters: ColumnCluster[] = [];

    for (const card of rawCards) {
      let matchedCluster = clusters.find(
        (c) =>
          Math.abs(c.x - card.x) <= 28 &&
          Math.abs(c.width - card.width) <= 36,
      );

      if (matchedCluster) {
        matchedCluster.cards.push(card);
      } else {
        clusters.push({
          x: card.x,
          width: card.width,
          cards: [card],
        });
      }
    }

    // Filter clusters: prefer columns on the right side with 1 or more vertical cards
    clusters.sort((a, b) => b.cards.length - a.cards.length);
    const dominantCluster = clusters[0];

    if (!dominantCluster || dominantCluster.cards.length === 0) {
      return null;
    }

    // Find the bottom-most boundary in document coordinates
    let maxBottomDocY = 0;
    let totalHeight = 0;
    let totalRadius = 0;

    for (const c of dominantCluster.cards) {
      const bottom = c.docY + c.height;
      if (bottom > maxBottomDocY) {
        maxBottomDocY = bottom;
      }
      totalHeight += c.height;
      totalRadius += c.radius;
    }

    const typicalHeight = Math.round(totalHeight / dominantCluster.cards.length);
    const avgRadius = Math.round(totalRadius / dominantCluster.cards.length);

    return {
      x: dominantCluster.x,
      width: dominantCluster.width,
      bottomDocY: maxBottomDocY,
      typicalHeight,
      borderRadius: avgRadius,
      cards: dominantCluster.cards,
    };
  }

  private verifyZeroOverlap(
    rect: Rect,
    columnCards: Rect[],
    clearancePx: number,
    viewportWidth: number,
    viewportHeight: number,
    doc: Document,
  ): boolean {
    // 1. Safe Viewport Boundary
    if (
      rect.x < SAFE_VIEWPORT_MARGIN ||
      rect.y < SAFE_VIEWPORT_MARGIN ||
      rect.x + rect.width > viewportWidth - SAFE_VIEWPORT_MARGIN ||
      rect.y + rect.height > viewportHeight - SAFE_VIEWPORT_MARGIN
    ) {
      return false;
    }

    // 2. Do not overlap existing column cards in current viewport
    for (const card of columnCards) {
      if (
        rect.x < card.x + card.width + clearancePx &&
        rect.x + rect.width + clearancePx > card.x &&
        rect.y < card.y + card.height + clearancePx &&
        rect.y + rect.height + clearancePx > card.y
      ) {
        return false;
      }
    }

    // 3. AABB Collision against ContentMap
    const contentMap = getContentMap();
    if (contentMap && contentMap.boxes && contentMap.boxes.length > 0) {
      for (const box of contentMap.boxes) {
        if (
          rect.x < box.x + box.width + MIN_CONTENT_CLEARANCE_PX &&
          rect.x + rect.width + MIN_CONTENT_CLEARANCE_PX > box.x &&
          rect.y < box.y + box.height + MIN_CONTENT_CLEARANCE_PX &&
          rect.y + rect.height + MIN_CONTENT_CLEARANCE_PX > box.y
        ) {
          return false;
        }
      }
    }

    // 4. Content Gap Verification
    const gapReading = measureContentGap(rect, clearancePx);
    if (!gapReading.verified || gapReading.gapPx < 0 || gapReading.gapPx < clearancePx) {
      return false;
    }

    // 5. Multi-point hit-testing
    if (!panelRectIsClear(rect, clearancePx)) {
      return false;
    }

    // 6. Surface Uniformity
    const surface = analyzeSurface(rect, doc);
    if (surface.uniformity < SURFACE_UNIFORMITY_MIN) {
      return false;
    }

    return true;
  }
}
