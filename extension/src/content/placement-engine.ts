import {
  CANDIDATE_MIN_HEIGHT_FOR_COMPACT,
  COMPACT_HEIGHT,
  COMPACT_WIDTH,
  CONTENT_SIDE_BREATHING_SPACE_PX,
  FLEX_MIN_PANEL_HEIGHT,
  FLEX_MIN_PANEL_WIDTH,
  PANEL_INNER_MARGIN,
  PANEL_PADDING_MAX_PERCENT,
  PANEL_PADDING_MIN_PERCENT,
  PANEL_USAGE_MAX_PERCENT,
  PANEL_USAGE_MIN_PERCENT,
  MIN_CONTENT_CLEARANCE_PX,
  SAFE_VIEWPORT_MARGIN,
  STYLE_MATCH_MIN,
} from "../shared/constants";
import { panelRectIsClear } from "./detector";
import {
  evaluatePlacementFit,
  requiredClearancePx,
  styleMatchConfidence,
} from "./placement-fit";
import { defaultStrategyEngine } from "./placement-strategies/strategy-engine";
import type {
  DominantCardSize,
  PanelSidePreference,
  PlacementDecision,
  PlacementFit,
  Rect,
  UserPreferences,
  ViewportSnapshot,
  WhitespaceCandidate,
} from "../shared/types";

export interface CandidatePanelRect {
  panelX: number;
  panelY: number;
  panelWidth: number;
  panelHeight: number;
  /** Clearance from content this rect was verified against. */
  clearancePx: number;
  /** True when the rect takes the page's dominant card shape. */
  shapeMatched: boolean;
}

/** Candidate edges this close to the viewport edge border the viewport, not content. */
const VIEWPORT_EDGE_TOLERANCE_PX = 44;
/** Best-scoring options whose surface and style are checked before giving up. */
const MAX_FIT_EVALUATIONS = 8;

export interface PlacementSizingModel {
  usageWidthRatio: number;
  usageHeightRatio: number;
  paddingRatio: number;
}

function buildHidden(reason: PlacementDecision["reasonCode"]): PlacementDecision {
  return {
    mode: "hidden",
    selectedCandidateId: null,
    panelX: null,
    panelY: null,
    panelWidth: null,
    panelHeight: null,
    reasonCode: reason,
  };
}

function sidePriority(
  candidate: WhitespaceCandidate,
  preference: PanelSidePreference,
): number {
  if (candidate.edgeAffinity === preference) {
    return 2;
  }
  if (candidate.edgeAffinity === "center") {
    return 1;
  }
  return 0;
}

function rankCandidatesByPreference(
  candidates: WhitespaceCandidate[],
  preference: PanelSidePreference,
): WhitespaceCandidate[] {
  return [...candidates].sort((a, b) => {
    const sideDelta =
      sidePriority(b, preference) - sidePriority(a, preference);
    if (sideDelta !== 0) {
      return sideDelta;
    }
    return b.area - a.area || b.finalScore - a.finalScore;
  });
}

interface ScoredDecision {
  decision: PlacementDecision;
  score: number;
  clearancePx: number;
}

interface PanelChoice {
  decision: PlacementDecision | null;
  /** True when space existed but no option passed the surface/style fit checks. */
  lowConfidence: boolean;
}

const MAX_EXPANSION_POOL_PER_SIDE = 72;

function overlapWidthRatio(a: WhitespaceCandidate, b: WhitespaceCandidate): number {
  const left = Math.max(a.x, b.x);
  const right = Math.min(a.x + a.width, b.x + b.width);
  if (right <= left) {
    return 0;
  }
  return (right - left) / Math.max(1, Math.min(a.width, b.width));
}

function verticalGap(a: WhitespaceCandidate, b: WhitespaceCandidate): number {
  const aBottom = a.y + a.height;
  const bBottom = b.y + b.height;
  if (aBottom < b.y) {
    return b.y - aBottom;
  }
  if (bBottom < a.y) {
    return a.y - bBottom;
  }
  return 0;
}

function isMergeCompatible(base: WhitespaceCandidate, other: WhitespaceCandidate): boolean {
  if (base.id === other.id) {
    return true;
  }
  if (base.edgeAffinity !== other.edgeAffinity) {
    return false;
  }
  const widthSimilarity = Math.min(base.width, other.width) / Math.max(1, Math.max(base.width, other.width));
  if (widthSimilarity < 0.62) {
    return false;
  }
  if (overlapWidthRatio(base, other) < 0.6) {
    return false;
  }
  return verticalGap(base, other) <= 72;
}

function expandCandidate(
  base: WhitespaceCandidate,
  candidates: WhitespaceCandidate[],
): WhitespaceCandidate {
  let left = base.x;
  let top = base.y;
  let right = base.x + base.width;
  let bottom = base.y + base.height;
  let overlapRisk = base.overlapRiskScore;
  let stability = base.stabilityScore;
  let finalScore = base.finalScore;

  for (const candidate of candidates) {
    if (!isMergeCompatible(base, candidate)) {
      continue;
    }
    left = Math.min(left, candidate.x);
    top = Math.min(top, candidate.y);
    right = Math.max(right, candidate.x + candidate.width);
    bottom = Math.max(bottom, candidate.y + candidate.height);
    overlapRisk = Math.max(overlapRisk, candidate.overlapRiskScore);
    stability = Math.min(stability, candidate.stabilityScore);
    finalScore = Math.max(finalScore, candidate.finalScore);
  }

  return {
    ...base,
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
    area: Math.max(0, (right - left) * (bottom - top)),
    overlapRiskScore: overlapRisk,
    stabilityScore: stability,
    finalScore,
  };
}

function chooseBestPanelDecision(
  snapshot: ViewportSnapshot,
  candidates: WhitespaceCandidate[],
  expansionCandidates: WhitespaceCandidate[],
  prefs: UserPreferences,
  minPanelWidth: number,
  minPanelHeight: number,
  sizingModel: PlacementSizingModel,
): PanelChoice {
  const ranked = rankCandidatesByPreference(candidates, prefs.panelSidePreference);
  const expansionCache = new Map<string, WhitespaceCandidate>();
  const poolByAffinity: Record<WhitespaceCandidate["edgeAffinity"], WhitespaceCandidate[]> = {
    left: [],
    center: [],
    right: [],
  };

  for (const candidate of rankCandidatesByPreference(expansionCandidates, prefs.panelSidePreference)) {
    const pool = poolByAffinity[candidate.edgeAffinity];
    if (pool.length < MAX_EXPANSION_POOL_PER_SIDE) {
      pool.push(candidate);
    }
  }

  const options: ScoredDecision[] = [];

  for (const candidate of ranked) {
    let expandedCandidate = expansionCache.get(candidate.id);
    if (!expandedCandidate) {
      expandedCandidate = expandCandidate(
        candidate,
        poolByAffinity[candidate.edgeAffinity],
      );
      expansionCache.set(candidate.id, expandedCandidate);
    }

    const rect = createPanelRectForCandidate(
      expandedCandidate,
      snapshot,
      minPanelWidth,
      minPanelHeight,
      sizingModel,
      snapshot.dominantCard,
    );
    if (!rect) {
      continue;
    }

    const panelArea = rect.panelWidth * rect.panelHeight;
    const dominantBonus = rect.shapeMatched ? 50_000_000 : 0;
    const overlapPenalty = expandedCandidate.overlapRiskScore * panelArea * 2.4;
    const stabilityBonus = expandedCandidate.stabilityScore * panelArea * 0.3;
    const confidenceBonus = expandedCandidate.finalScore * 50_000;
    const sideScore = sidePriority(candidate, prefs.panelSidePreference) * 1_000_000_000;
    const score =
      sideScore +
      dominantBonus +
      panelArea +
      stabilityBonus +
      confidenceBonus -
      overlapPenalty;

    options.push({
      decision: {
        mode: "panel",
        selectedCandidateId: candidate.id,
        panelX: rect.panelX,
        panelY: rect.panelY,
        panelWidth: rect.panelWidth,
        panelHeight: rect.panelHeight,
        reasonCode: "SUCCESS",
      },
      score,
      clearancePx: rect.clearancePx,
    });
  }

  options.sort((a, b) => b.score - a.score);
  for (const option of options.slice(0, MAX_FIT_EVALUATIONS)) {
    const fit = evaluatePlacementFit(
      decisionRect(option.decision),
      option.clearancePx,
      snapshot.pageStyle,
    );
    if (fit.ok) {
      return { decision: { ...option.decision, fit }, lowConfidence: false };
    }
  }

  return { decision: null, lowConfidence: options.length > 0 };
}

function decisionRect(decision: PlacementDecision): Rect {
  return {
    x: decision.panelX ?? 0,
    y: decision.panelY ?? 0,
    width: decision.panelWidth ?? 0,
    height: decision.panelHeight ?? 0,
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

export function deriveSizingModel(prefs: UserPreferences): PlacementSizingModel {
  const paddingPercent = clamp(
    prefs.whitespacePaddingPercent,
    PANEL_PADDING_MIN_PERCENT,
    PANEL_PADDING_MAX_PERCENT,
  );
  const paddingRatio = paddingPercent / 100;

  const usagePercent = clamp(
    Math.round(prefs.panelOccupancyPercent),
    PANEL_USAGE_MIN_PERCENT,
    PANEL_USAGE_MAX_PERCENT,
  );
  const occupancyRatio = usagePercent / 100;
  const baseDimensionRatio = Math.sqrt(occupancyRatio);

  return {
    usageWidthRatio: baseDimensionRatio,
    usageHeightRatio: baseDimensionRatio,
    paddingRatio,
  };
}

interface ShapeSize {
  width: number;
  height: number;
}

/**
 * Scales a page card shape down (never up) so it fits the usable space and the occupancy
 * budget while keeping the card's aspect ratio. Null when it would drop below the minimums.
 */
function fitShapeToBudget(
  shape: ShapeSize,
  usableWidth: number,
  usableHeight: number,
  budgetArea: number,
  minPanelWidth: number,
  minPanelHeight: number,
): ShapeSize | null {
  const area = Math.max(1, shape.width * shape.height);
  const scale = Math.min(
    1,
    Math.sqrt(budgetArea / area),
    usableWidth / Math.max(1, shape.width),
    usableHeight / Math.max(1, shape.height),
  );
  const width = Math.floor(shape.width * scale);
  const height = Math.floor(shape.height * scale);
  if (width < minPanelWidth || height < minPanelHeight) {
    return null;
  }
  return { width, height };
}

interface GridPosition {
  x: number;
  y: number;
  gutterPx: number;
}

/**
 * Positions that continue the page's card grid: the next column after the nearest cards,
 * separated by the page's own gutter, with the top edge on an existing card row.
 */
function cardGridPositions(
  candidate: Rect,
  shape: ShapeSize,
  members: Rect[] | undefined,
  edgeAffinity: WhitespaceCandidate["edgeAffinity"],
): GridPosition[] {
  if (!members || members.length < 2) {
    return [];
  }

  let gutterX = Number.POSITIVE_INFINITY;
  let gutterY = Number.POSITIVE_INFINITY;
  for (const a of members) {
    for (const b of members) {
      if (a === b) {
        continue;
      }
      const verticalOverlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      const horizontalGap = b.x - (a.x + a.width);
      if (verticalOverlap > Math.min(a.height, b.height) * 0.5 && horizontalGap > 0) {
        gutterX = Math.min(gutterX, horizontalGap);
      }
      const horizontalOverlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const verticalGap = b.y - (a.y + a.height);
      if (horizontalOverlap > Math.min(a.width, b.width) * 0.5 && verticalGap > 0) {
        gutterY = Math.min(gutterY, verticalGap);
      }
    }
  }

  const gutter = Number.isFinite(gutterX) ? gutterX : gutterY;
  if (!Number.isFinite(gutter)) {
    return [];
  }

  const xs: number[] = [];
  if (edgeAffinity !== "left") {
    const nearestRight = Math.max(
      ...members
        .map((member) => member.x + member.width)
        .filter((right) => right <= candidate.x + 1),
    );
    if (Number.isFinite(nearestRight)) {
      xs.push(nearestRight + gutter);
    }
  }
  if (edgeAffinity !== "right") {
    const nearestLeft = Math.min(
      ...members
        .map((member) => member.x)
        .filter((left) => left >= candidate.x + candidate.width - 1),
    );
    if (Number.isFinite(nearestLeft)) {
      xs.push(nearestLeft - gutter - shape.width);
    }
  }

  const rowTops = [...new Set(members.map((member) => Math.round(member.y)))]
    .filter((top) => top >= candidate.y && top + shape.height <= candidate.y + candidate.height)
    .sort((a, b) => a - b)
    .slice(0, 3);

  const positions: GridPosition[] = [];
  for (const x of xs) {
    for (const y of rowTops) {
      positions.push({ x, y, gutterPx: gutter });
    }
  }
  return positions;
}

export function createPanelRectForCandidate(
  candidate: WhitespaceCandidate,
  snapshot: ViewportSnapshot,
  minPanelWidth: number,
  minPanelHeight: number,
  sizingModel: PlacementSizingModel,
  dominantCard?: DominantCardSize | null,
): CandidatePanelRect | null {
  const availableWidth = Math.max(0, candidate.width - PANEL_INNER_MARGIN * 2);
  const availableHeight = Math.max(0, candidate.height - PANEL_INNER_MARGIN * 2);
  const basePaddingX = Math.max(
    0,
    Math.floor(availableWidth * sizingModel.paddingRatio),
  );
  const basePaddingY = Math.max(
    0,
    Math.floor(availableHeight * sizingModel.paddingRatio),
  );
  const clearancePx = requiredClearancePx(candidate, sizingModel.paddingRatio);
  // Edges that border content (not the viewport) must hold the full clearance.
  const contentEdgeInset = Math.max(0, clearancePx - PANEL_INNER_MARGIN);
  const touchesTop = candidate.y <= SAFE_VIEWPORT_MARGIN + VIEWPORT_EDGE_TOLERANCE_PX;
  const touchesBottom =
    candidate.y + candidate.height >=
    snapshot.viewportHeight - SAFE_VIEWPORT_MARGIN - VIEWPORT_EDGE_TOLERANCE_PX;
  const touchesLeft = candidate.x <= SAFE_VIEWPORT_MARGIN + VIEWPORT_EDGE_TOLERANCE_PX;
  const touchesRight =
    candidate.x + candidate.width >=
    snapshot.viewportWidth - SAFE_VIEWPORT_MARGIN - VIEWPORT_EDGE_TOLERANCE_PX;
  const contentSideGapPx =
    candidate.edgeAffinity === "center"
      ? 0
      : Math.min(
          Math.max(
            CONTENT_SIDE_BREATHING_SPACE_PX,
            Math.floor(availableWidth * 0.14),
            Math.floor(candidate.overlapRiskScore * 64),
          ),
          Math.max(CONTENT_SIDE_BREATHING_SPACE_PX, Math.floor(availableWidth * 0.34)),
        );
  const withEdgeInset = (padding: number, touchesViewport: boolean): number =>
    touchesViewport ? padding : Math.max(padding, contentEdgeInset);
  const topPadding = withEdgeInset(
    candidate.edgeAffinity === "center"
      ? basePaddingY
      : Math.max(4, Math.floor(basePaddingY * 0.3)),
    touchesTop,
  );
  const bottomPadding = withEdgeInset(
    candidate.edgeAffinity === "center"
      ? basePaddingY
      : Math.max(6, Math.floor(basePaddingY * 0.45)),
    touchesBottom,
  );
  const leftPadding = withEdgeInset(
    candidate.edgeAffinity === "right"
      ? Math.max(contentSideGapPx, basePaddingX)
      : candidate.edgeAffinity === "center"
        ? basePaddingX
        : Math.max(4, Math.floor(basePaddingX * 0.35)),
    touchesLeft,
  );
  const rightPadding = withEdgeInset(
    candidate.edgeAffinity === "left"
      ? Math.max(contentSideGapPx, basePaddingX)
      : candidate.edgeAffinity === "center"
        ? basePaddingX
        : Math.max(4, Math.floor(basePaddingX * 0.35)),
    touchesRight,
  );
  const usableWidth = Math.max(0, availableWidth - leftPadding - rightPadding);
  const usableHeight = Math.max(0, availableHeight - topPadding - bottomPadding);

  if (usableWidth <= 0 || usableHeight <= 0) {
    return null;
  }

  if (usableWidth < minPanelWidth || usableHeight < minPanelHeight) {
    return null;
  }

  // The configured occupancy is a ceiling on how much of this whitespace the box may take.
  const occupancyRatio = clamp(
    sizingModel.usageWidthRatio * sizingModel.usageHeightRatio,
    PANEL_USAGE_MIN_PERCENT / 100,
    PANEL_USAGE_MAX_PERCENT / 100,
  );
  const budgetArea = Math.floor(availableWidth * availableHeight * occupancyRatio);
  if (minPanelWidth * minPanelHeight > budgetArea) {
    return null;
  }

  const baseX = candidate.x + PANEL_INNER_MARGIN;
  const baseY = candidate.y + PANEL_INNER_MARGIN;
  const availableRect: Rect = {
    x: baseX,
    y: baseY,
    width: availableWidth,
    height: availableHeight,
  };
  const withinAvailable = (x: number, y: number, width: number, height: number): boolean =>
    x >= availableRect.x - 0.5 &&
    y >= availableRect.y - 0.5 &&
    x + width <= availableRect.x + availableRect.width + 0.5 &&
    y + height <= availableRect.y + availableRect.height + 0.5;
  const clampToViewport = (x: number, y: number, width: number, height: number) => ({
    panelX: Math.max(
      SAFE_VIEWPORT_MARGIN,
      Math.min(x, snapshot.viewportWidth - width - SAFE_VIEWPORT_MARGIN),
    ),
    panelY: Math.max(
      SAFE_VIEWPORT_MARGIN,
      Math.min(y, snapshot.viewportHeight - height - SAFE_VIEWPORT_MARGIN),
    ),
    panelWidth: width,
    panelHeight: height,
  });

  // Prefer the page's dominant card shape, scaled into the space and budget if needed.
  const cardToFit = dominantCard ?? snapshot.dominantCard;
  const cardShape = cardToFit
    ? fitShapeToBudget(
        cardToFit,
        usableWidth,
        usableHeight,
        budgetArea,
        minPanelWidth,
        minPanelHeight,
      )
    : null;
  if (cardToFit && cardShape) {
    const { width: targetWidth, height: targetHeight } = cardShape;

    for (const position of cardGridPositions(
      candidate,
      cardShape,
      cardToFit.members,
      candidate.edgeAffinity,
    )) {
      if (!withinAvailable(position.x, position.y, targetWidth, targetHeight)) {
        continue;
      }
      // Joining the card grid keeps the page's own gutter when that is tighter than padding.
      const gridClearance = Math.max(
        MIN_CONTENT_CLEARANCE_PX,
        Math.min(clearancePx, position.gutterPx),
      );
      const gridRect = clampToViewport(position.x, position.y, targetWidth, targetHeight);
      if (
        panelRectIsClear(
          {
            x: gridRect.panelX,
            y: gridRect.panelY,
            width: gridRect.panelWidth,
            height: gridRect.panelHeight,
          },
          gridClearance,
        )
      ) {
        return { ...gridRect, clearancePx: gridClearance, shapeMatched: true };
      }
    }

    let dominantX = baseX + leftPadding;
    if (candidate.edgeAffinity === "right") {
      dominantX = baseX + availableWidth - rightPadding - targetWidth;
    } else if (candidate.edgeAffinity === "center") {
      dominantX = baseX + leftPadding + Math.floor((usableWidth - targetWidth) / 2);
    }

    const dominantRect = clampToViewport(
      dominantX,
      baseY + topPadding,
      targetWidth,
      targetHeight,
    );
    if (
      panelRectIsClear(
        {
          x: dominantRect.panelX,
          y: dominantRect.panelY,
          width: dominantRect.panelWidth,
          height: dominantRect.panelHeight,
        },
        clearancePx,
      )
    ) {
      return { ...dominantRect, clearancePx, shapeMatched: true };
    }
  }

  // Padding reserves clearance around surrounding content and does not directly
  // redefine the occupancy target.
  const candidateAspect = usableHeight / Math.max(1, usableWidth);
  const maxUsableArea = usableWidth * usableHeight;
  const targetArea = Math.max(
    minPanelWidth * minPanelHeight,
    Math.min(budgetArea, maxUsableArea),
  );

  const isSideRail = candidate.edgeAffinity !== "center" && candidateAspect >= 1.55;
  let desiredAspect = candidateAspect;
  if (isSideRail) {
    desiredAspect = clamp(candidateAspect * 0.96, 1.8, 8.5);
  } else if (candidateAspect <= 0.75) {
    desiredAspect = clamp(candidateAspect * 1.08, 0.34, 0.78);
  } else {
    desiredAspect = clamp(candidateAspect, 0.8, 1.35);
  }


  const anchorBiases =
    isSideRail
      ? [0.02, 0.08, 0.18, 0.34]
      : [0.5, 0.2, 0.8];

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const shrinkFactor = 1 - attempt * 0.08;
    const attemptMaxWidth = Math.max(
      0,
      usableWidth - (candidate.edgeAffinity === "center" ? 0 : attempt * 8),
    );
    const attemptMaxHeight = Math.max(0, usableHeight - attempt * 6);

    if (attemptMaxWidth < minPanelWidth || attemptMaxHeight < minPanelHeight) {
      continue;
    }

    const attemptArea = Math.max(
      minPanelWidth * minPanelHeight,
      Math.floor(targetArea * shrinkFactor),
    );
    let panelHeight = Math.max(
      minPanelHeight,
      Math.floor(Math.sqrt(attemptArea * desiredAspect)),
    );
    let panelWidth = Math.max(
      minPanelWidth,
      Math.floor(attemptArea / Math.max(panelHeight, 1)),
    );

    if (panelWidth > attemptMaxWidth) {
      panelWidth = attemptMaxWidth;
      panelHeight = Math.max(
        minPanelHeight,
        Math.floor(panelWidth * desiredAspect),
      );
    }

    if (panelHeight > attemptMaxHeight) {
      panelHeight = attemptMaxHeight;
      panelWidth = Math.max(
        minPanelWidth,
        Math.floor(panelHeight / Math.max(desiredAspect, 0.01)),
      );
    }

    if (isSideRail) {
      const preferredTallHeight = Math.min(
        attemptMaxHeight,
        Math.max(
          panelHeight,
          Math.floor(attemptMaxHeight * clamp(0.9 + (candidateAspect - 1.55) * 0.035, 0.9, 0.98)),
        ),
      );
      const widthForTallHeight = Math.max(
        minPanelWidth,
        Math.floor(attemptArea / Math.max(preferredTallHeight, 1)),
      );
      const heightForMinWidth = Math.min(
        attemptMaxHeight,
        Math.max(minPanelHeight, Math.floor(attemptArea / minPanelWidth)),
      );

      if (
        preferredTallHeight >= minPanelHeight &&
        widthForTallHeight <= attemptMaxWidth
      ) {
        panelHeight = preferredTallHeight;
        panelWidth = widthForTallHeight;
      } else if (
        minPanelWidth <= attemptMaxWidth &&
        heightForMinWidth >= minPanelHeight
      ) {
        panelWidth = minPanelWidth;
        panelHeight = heightForMinWidth;
      }
    }

    // Minimum-size floors can push the box past the occupancy ceiling; trim it back.
    if (panelWidth * panelHeight > budgetArea) {
      panelHeight = Math.floor(budgetArea / Math.max(1, panelWidth));
      if (panelHeight < minPanelHeight) {
        panelHeight = minPanelHeight;
        panelWidth = Math.floor(budgetArea / minPanelHeight);
      }
    }

    if (
      panelWidth <= 0 ||
      panelHeight <= 0 ||
      panelWidth < minPanelWidth ||
      panelHeight < minPanelHeight
    ) {
      continue;
    }

    let panelX = baseX + leftPadding;

    if (candidate.edgeAffinity === "right") {
      panelX = baseX + Math.max(leftPadding, availableWidth - rightPadding - panelWidth);
    } else if (candidate.edgeAffinity === "left") {
      panelX = baseX + leftPadding;
    } else if (candidate.edgeAffinity === "center") {
      panelX = baseX + leftPadding + Math.floor((attemptMaxWidth - panelWidth) / 2);
    }

    for (const anchorBias of anchorBiases) {
      const panelY =
        baseY + topPadding + Math.floor((attemptMaxHeight - panelHeight) * anchorBias);

      const rect = clampToViewport(panelX, panelY, panelWidth, panelHeight);

      if (
        rect.panelWidth > attemptMaxWidth ||
        rect.panelHeight > attemptMaxHeight
      ) {
        continue;
      }

      if (
        panelRectIsClear(
          {
            x: rect.panelX,
            y: rect.panelY,
            width: rect.panelWidth,
            height: rect.panelHeight,
          },
          clearancePx,
        )
      ) {
        return { ...rect, clearancePx, shapeMatched: false };
      }
    }
  }

  return null;
}

export function decidePlacement(
  snapshot: ViewportSnapshot,
  candidates: WhitespaceCandidate[],
  prefs: UserPreferences,
): PlacementDecision {
  if (!prefs.enabled) {
    return buildHidden("PERMISSION_DISABLED");
  }

  const sizingModel = deriveSizingModel(prefs);

  // Pluggable placement strategies (e.g. HeroCompanionStrategy for YouTube Shorts/Reels/focal media)
  const strategyDecision = defaultStrategyEngine.evaluateStrategies({
    snapshot,
    candidates,
    prefs,
    sizingModel,
  });
  if (strategyDecision && strategyDecision.mode !== "hidden") {
    return strategyDecision;
  }

  // With no card style or typography to copy, any box would look foreign on this page.
  if (
    snapshot.pageStyle !== undefined &&
    candidates.length > 0 &&
    styleMatchConfidence(snapshot.pageStyle) < STYLE_MATCH_MIN
  ) {
    return buildHidden("LOW_CONFIDENCE");
  }

  let lowConfidence = false;
  const effectiveWidthRatio = Math.max(
    0.2,
    sizingModel.usageWidthRatio,
  );
  const effectiveHeightRatio = Math.max(
    0.2,
    sizingModel.usageHeightRatio,
  );
  const strictCandidateMinWidth = Math.ceil(
    FLEX_MIN_PANEL_WIDTH / effectiveWidthRatio +
      PANEL_INNER_MARGIN * 2,
  );
  const strictCandidateMinHeight = Math.ceil(
    FLEX_MIN_PANEL_HEIGHT / effectiveHeightRatio +
      PANEL_INNER_MARGIN * 2,
  );

  const strictPanelCandidate = rankCandidatesByPreference(
    candidates.filter(
      (candidate) =>
        candidate.width >= strictCandidateMinWidth &&
        candidate.height >= strictCandidateMinHeight,
    ),
    prefs.panelSidePreference,
  );

  if (strictPanelCandidate.length > 0) {
    const choice = chooseBestPanelDecision(
      snapshot,
      strictPanelCandidate,
      candidates,
      prefs,
      FLEX_MIN_PANEL_WIDTH,
      FLEX_MIN_PANEL_HEIGHT,
      sizingModel,
    );
    if (choice.decision) {
      return choice.decision;
    }
    lowConfidence ||= choice.lowConfidence;
  }

  const flexibleCandidateMinPanelWidth = Math.max(
    130,
    Math.floor(FLEX_MIN_PANEL_WIDTH * 0.75),
  );
  const flexibleMinHeight = Math.max(110, Math.floor(FLEX_MIN_PANEL_HEIGHT * 0.72));
  const flexibleCandidateMinWidth = Math.ceil(
    flexibleCandidateMinPanelWidth / effectiveWidthRatio +
      PANEL_INNER_MARGIN * 2,
  );
  const flexibleCandidateMinHeight = Math.ceil(
    flexibleMinHeight / effectiveHeightRatio +
      PANEL_INNER_MARGIN * 2,
  );
  const flexibleMergeSlack = 0.9;

  // Flexible fallback: avoid tiny compact badge when medium whitespace is available.
  const flexiblePanelCandidate = rankCandidatesByPreference(
    candidates.filter(
      (candidate) =>
        candidate.width >= Math.floor(flexibleCandidateMinWidth * flexibleMergeSlack) &&
        candidate.height >= Math.floor(flexibleCandidateMinHeight * flexibleMergeSlack),
    ),
    prefs.panelSidePreference,
  );

  if (flexiblePanelCandidate.length > 0) {
    const choice = chooseBestPanelDecision(
      snapshot,
      flexiblePanelCandidate,
      candidates,
      prefs,
      FLEX_MIN_PANEL_WIDTH,
      flexibleMinHeight,
      sizingModel,
    );
    if (choice.decision) {
      return choice.decision;
    }
    lowConfidence ||= choice.lowConfidence;
  }

  const rankedForCompact = rankCandidatesByPreference(
    candidates.filter(
      (candidate) =>
        candidate.width >= COMPACT_WIDTH &&
        candidate.height >= CANDIDATE_MIN_HEIGHT_FOR_COMPACT,
    ),
    prefs.panelSidePreference,
  );

  let fitEvaluations = 0;
  for (const compactCandidate of rankedForCompact) {
    const clearancePx = requiredClearancePx(compactCandidate, sizingModel.paddingRatio);
    const inset = Math.max(PANEL_INNER_MARGIN, clearancePx);
    const compactX =
      prefs.panelSidePreference === "left"
        ? compactCandidate.x + inset
        : compactCandidate.x +
          Math.max(0, compactCandidate.width - COMPACT_WIDTH - inset);
    const compactY =
      compactCandidate.y +
      Math.max(0, compactCandidate.height - COMPACT_HEIGHT - inset);
    const compactRect: Rect = {
      x: compactX,
      y: compactY,
      width: COMPACT_WIDTH,
      height: COMPACT_HEIGHT,
    };

    if (!panelRectIsClear(compactRect, clearancePx)) {
      continue;
    }

    if (fitEvaluations >= MAX_FIT_EVALUATIONS) {
      break;
    }
    fitEvaluations += 1;
    const fit: PlacementFit = evaluatePlacementFit(compactRect, clearancePx, snapshot.pageStyle);
    if (!fit.ok) {
      lowConfidence = true;
      continue;
    }

    return {
      mode: "compact",
      selectedCandidateId: compactCandidate.id,
      panelX: compactX,
      panelY: compactY,
      panelWidth: COMPACT_WIDTH,
      panelHeight: COMPACT_HEIGHT,
      reasonCode: "NO_SPACE",
      fit,
    };
  }

  return buildHidden(lowConfidence ? "LOW_CONFIDENCE" : "NO_SPACE");
}
