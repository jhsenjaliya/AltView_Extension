import {
  FLEX_MIN_PANEL_WIDTH,
  MIN_CONTENT_CLEARANCE_PX,
  SAFE_VIEWPORT_MARGIN,
} from "../../shared/constants";
import type {
  PlacementDecision,
  Rect,
} from "../../shared/types";
import type {
  PlacementStrategy,
  PlacementStrategyContext,
} from "./strategy-types";
import { buildVerifiedStrategyDecision } from "./strategy-utils";

export interface HeroObstacle {
  rect: Rect;
  side: "left" | "right" | "top" | "bottom";
}

/**
 * Strategy that matches and echoes a prominent focal landmark on the page (e.g. YouTube Shorts,
 * Instagram Reels, video players, or centered reader columns).
 *
 * It evaluates both flanks, picks strictly ONE side according to user preference and available space
 * (so the interface does not feel crowded or sandwiched), sizes the box with matching height and
 * top alignment, and enforces an absolute zero-overlap guarantee.
 */
export class HeroCompanionStrategy implements PlacementStrategy {
  readonly id = "hero-companion";
  readonly name = "Hero & Focal Media Companion";

  canApply(context: PlacementStrategyContext): boolean {
    // 1. Must be enabled in preferences (allows turning this off easily)
    if (context.prefs.heroCompanionPlacementEnabled === false) {
      return false;
    }

    // 2. Requires an identifiable focal landmark in the viewport
    const focalLandmark = context.snapshot.focalLandmark;
    if (!focalLandmark || !focalLandmark.rect) {
      return false;
    }

    // 3. Focal element must have substantial presence (e.g. height >= 240px and width >= 180px)
    const { width, height } = focalLandmark.rect;
    if (width < 180 || height < 240) {
      return false;
    }

    return true;
  }

  solve(context: PlacementStrategyContext): PlacementDecision | null {
    const { snapshot, prefs } = context;
    const hero = snapshot.focalLandmark;
    if (!hero) {
      return null;
    }

    const doc = context.doc ?? (typeof document !== "undefined" ? document : null);
    const viewportWidth = snapshot.viewportWidth;
    const viewportHeight = snapshot.viewportHeight;

    // Detect obstacles (action bars, comments panels, navigation rails, headers)
    const obstacles = this.detectObstacles(doc, hero.rect);

    // Calculate available widths on Left and Right flanks
    const GUTTER = Math.max(MIN_CONTENT_CLEARANCE_PX, 20);

    // Right flank bounds
    let rightObstacleX = hero.rect.x + hero.rect.width;
    for (const obs of obstacles) {
      if (obs.side === "right" && obs.rect.x + obs.rect.width > rightObstacleX) {
        rightObstacleX = Math.max(rightObstacleX, obs.rect.x + obs.rect.width);
      }
    }
    const rightAvailableWidth =
      viewportWidth - rightObstacleX - SAFE_VIEWPORT_MARGIN - GUTTER;

    // Left flank bounds
    let leftObstacleX = 0;
    for (const obs of obstacles) {
      if (obs.side === "left" && obs.rect.x + obs.rect.width > leftObstacleX) {
        leftObstacleX = Math.max(leftObstacleX, obs.rect.x + obs.rect.width);
      }
    }
    const leftAvailableWidth =
      hero.rect.x - leftObstacleX - SAFE_VIEWPORT_MARGIN - GUTTER;

    // Minimum acceptable panel width
    const minWidth = Math.max(FLEX_MIN_PANEL_WIDTH, 200);

    // SINGLE-SIDE SELECTION RULE:
    // Determine priority side based on user preference ("right" | "left"), falling back to opposite side.
    // Notice: We strictly pick ONE side among the available ones so the page is not too crowded.
    const sidePriority: Array<"right" | "left"> =
      prefs.panelSidePreference === "left"
        ? ["left", "right"]
        : ["right", "left"];

    let selectedSide: "right" | "left" | null = null;
    for (const side of sidePriority) {
      const avail = side === "right" ? rightAvailableWidth : leftAvailableWidth;
      if (avail >= minWidth) {
        selectedSide = side;
        break;
      }
    }

    if (!selectedSide) {
      return null;
    }

    // Geometry Calculation: Iso-height shape echoing
    const maxUsableHeight = viewportHeight - SAFE_VIEWPORT_MARGIN * 2;
    const targetHeight = Math.min(hero.rect.height, maxUsableHeight);

    // Match top baseline with hero, clamped within safe viewport margins
    const targetY = Math.max(
      SAFE_VIEWPORT_MARGIN,
      Math.min(hero.rect.y, viewportHeight - targetHeight - SAFE_VIEWPORT_MARGIN),
    );

    const availableWidth =
      selectedSide === "right" ? rightAvailableWidth : leftAvailableWidth;

    // Comfortable companion panel width (echoing hero aspect ratio or comfortable reading width, clamped)
    const idealProportionalWidth = Math.round(targetHeight * 0.48);
    const targetWidth = Math.max(
      minWidth,
      Math.min(idealProportionalWidth, availableWidth, 420),
    );

    let targetX: number;
    if (selectedSide === "right") {
      targetX = rightObstacleX + GUTTER;
    } else {
      targetX = hero.rect.x - GUTTER - targetWidth;
    }

    const candidateRect: Rect = {
      x: Math.round(targetX),
      y: Math.round(targetY),
      width: Math.round(targetWidth),
      height: Math.round(targetHeight),
    };

    // ABSOLUTE ZERO-OVERLAP GUARANTEE:
    const clearancePx = GUTTER;
    const allObstacles = [hero.rect, ...obstacles.map((obs) => obs.rect)];
    const primary = buildVerifiedStrategyDecision({
      strategyId: this.id,
      rect: candidateRect,
      obstacles: allObstacles,
      clearancePx,
      viewportWidth,
      viewportHeight,
      doc,
    });
    if (primary) {
      return primary;
    }

    // If preferred side failed clearance (e.g. hidden dynamic overlay), try opposite side if available
    const altSide = selectedSide === "right" ? "left" : "right";
    const altAvail = altSide === "right" ? rightAvailableWidth : leftAvailableWidth;

    if (altAvail >= minWidth) {
      const altWidth = Math.max(minWidth, Math.min(idealProportionalWidth, altAvail, 420));
      const altX =
        altSide === "right"
          ? rightObstacleX + GUTTER
          : hero.rect.x - GUTTER - altWidth;

      const altRect: Rect = {
        x: Math.round(altX),
        y: Math.round(targetY),
        width: Math.round(altWidth),
        height: Math.round(targetHeight),
      };

      return buildVerifiedStrategyDecision({
        strategyId: this.id,
        rect: altRect,
        obstacles: allObstacles,
        clearancePx,
        viewportWidth,
        viewportHeight,
        doc,
      });
    }

    return null;
  }

  private detectObstacles(doc: Document | null, heroRect: Rect): HeroObstacle[] {
    const obstacles: HeroObstacle[] = [];
    if (!doc) {
      return obstacles;
    }

    // Common selectors for UI overlays flanking hero media (YouTube Shorts, video players, etc.)
    const obstacleSelectors = [
      "#actions.ytd-reel-player-header",
      "ytd-reel-player-header-renderer",
      "#actions",
      ".ytd-reel-video-renderer #actions",
      "ytd-engagement-panel-section-list-renderer[visibility='ENGAGEMENT_PANEL_VISIBILITY_EXPANDED']",
      "#comments",
      "#guide",
      "ytd-mini-guide-renderer",
      "#masthead",
      "[role='navigation']",
      "[role='banner']",
      "[class*='action-bar']",
      "[class*='actions-container']",
    ];

    for (const selector of obstacleSelectors) {
      try {
        const elements = Array.from(doc.querySelectorAll(selector));
        for (const el of elements) {
          const html = el as HTMLElement;
          if (typeof html.getBoundingClientRect !== "function") continue;
          const rect = html.getBoundingClientRect();

          // Must be visible
          if (rect.width <= 0 || rect.height <= 0) continue;
          const computed = window.getComputedStyle(html);
          if (
            computed.display === "none" ||
            computed.visibility === "hidden" ||
            Number.parseFloat(computed.opacity || "1") === 0
          ) {
            continue;
          }

          const r: Rect = {
            x: Math.round(rect.left),
            y: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          };

          // Determine relative side to the hero element
          if (r.x >= heroRect.x + heroRect.width - 10) {
            obstacles.push({ rect: r, side: "right" });
          } else if (r.x + r.width <= heroRect.x + 10) {
            obstacles.push({ rect: r, side: "left" });
          } else if (r.y + r.height <= heroRect.y + 10) {
            obstacles.push({ rect: r, side: "top" });
          } else if (r.y >= heroRect.y + heroRect.height - 10) {
            obstacles.push({ rect: r, side: "bottom" });
          }
        }
      } catch {
        // Ignore selector errors
      }
    }

    return obstacles;
  }
}
