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
  SAFE_VIEWPORT_MARGIN,
} from "../shared/constants";
import { panelRectIsClear } from "./detector";
import type {
  DominantCardSize,
  PanelSidePreference,
  PlacementDecision,
  UserPreferences,
  ViewportSnapshot,
  WhitespaceCandidate,
} from "../shared/types";

export interface CandidatePanelRect {
  panelX: number;
  panelY: number;
  panelWidth: number;
  panelHeight: number;
}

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
): PlacementDecision | null {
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

  let best: ScoredDecision | null = null;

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
    const isDominantMatch = Boolean(
      snapshot.dominantCard &&
        rect.panelWidth === snapshot.dominantCard.width &&
        rect.panelHeight === snapshot.dominantCard.height,
    );
    const dominantBonus = isDominantMatch ? 50_000_000 : 0;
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

    const decision: PlacementDecision = {
      mode: "panel",
      selectedCandidateId: candidate.id,
      panelX: rect.panelX,
      panelY: rect.panelY,
      panelWidth: rect.panelWidth,
      panelHeight: rect.panelHeight,
      reasonCode: "SUCCESS",
    };

    if (!best || score > best.score) {
      best = { decision, score };
    }
  }

  return best?.decision ?? null;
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
  const topPadding =
    candidate.edgeAffinity === "center"
      ? basePaddingY
      : Math.max(4, Math.floor(basePaddingY * 0.3));
  const bottomPadding =
    candidate.edgeAffinity === "center"
      ? basePaddingY
      : Math.max(6, Math.floor(basePaddingY * 0.45));
  const leftPadding =
    candidate.edgeAffinity === "right"
      ? Math.max(contentSideGapPx, basePaddingX)
      : candidate.edgeAffinity === "center"
        ? basePaddingX
        : Math.max(4, Math.floor(basePaddingX * 0.35));
  const rightPadding =
    candidate.edgeAffinity === "left"
      ? Math.max(contentSideGapPx, basePaddingX)
      : candidate.edgeAffinity === "center"
        ? basePaddingX
        : Math.max(4, Math.floor(basePaddingX * 0.35));
  const usableWidth = Math.max(0, availableWidth - leftPadding - rightPadding);
  const usableHeight = Math.max(0, availableHeight - topPadding - bottomPadding);

  if (usableWidth <= 0 || usableHeight <= 0) {
    return null;
  }

  if (usableWidth < minPanelWidth || usableHeight < minPanelHeight) {
    return null;
  }

  const baseX = candidate.x + PANEL_INNER_MARGIN;
  const baseY = candidate.y + PANEL_INNER_MARGIN;

  // Prefer dominant card size if detected on the page and it fits cleanly
  const cardToFit = dominantCard ?? snapshot.dominantCard;
  const dominantFits = Boolean(
    cardToFit &&
      (usableWidth >= cardToFit.width ||
        availableWidth >= cardToFit.width + 16) &&
      (usableHeight >= cardToFit.height ||
        availableHeight >= cardToFit.height + 16),
  );
  if (cardToFit && dominantFits) {
    const targetWidth = cardToFit.width;
    const targetHeight = cardToFit.height;

    let dominantX = baseX + leftPadding;
    if (candidate.edgeAffinity === "right") {
      dominantX = baseX + Math.max(8, availableWidth - Math.max(8, rightPadding) - targetWidth);
    } else if (candidate.edgeAffinity === "left") {
      dominantX = baseX + Math.max(8, leftPadding);
    } else if (candidate.edgeAffinity === "center") {
      dominantX = baseX + Math.floor((availableWidth - targetWidth) / 2);
    }

    const dominantY = baseY + topPadding;
    const dominantRect = {
      panelX: Math.max(
        SAFE_VIEWPORT_MARGIN,
        Math.min(dominantX, snapshot.viewportWidth - targetWidth - SAFE_VIEWPORT_MARGIN),
      ),
      panelY: Math.max(
        SAFE_VIEWPORT_MARGIN,
        Math.min(dominantY, snapshot.viewportHeight - targetHeight - SAFE_VIEWPORT_MARGIN),
      ),
      panelWidth: targetWidth,
      panelHeight: targetHeight,
    };

    if (
      panelRectIsClear({
        x: dominantRect.panelX,
        y: dominantRect.panelY,
        width: dominantRect.panelWidth,
        height: dominantRect.panelHeight,
      })
    ) {
      return dominantRect;
    }
  }

  // Config uses one occupancy percentage of the chosen whitespace candidate.
  // Padding reserves clearance around surrounding content and does not directly
  // redefine the occupancy target.
  const widthRatioFloor = Math.min(1, minPanelWidth / Math.max(1, usableWidth));
  const heightRatioFloor = Math.min(1, minPanelHeight / Math.max(1, usableHeight));
  const occupancyRatio = clamp(
    sizingModel.usageWidthRatio * sizingModel.usageHeightRatio,
    Math.pow(PANEL_USAGE_MIN_PERCENT / 100, 2),
    PANEL_USAGE_MAX_PERCENT / 100,
  );
  const candidateAspect = usableHeight / Math.max(1, usableWidth);
  const maxUsableArea = usableWidth * usableHeight;
  const requestedArea = Math.floor(availableWidth * availableHeight * occupancyRatio);
  const targetArea = Math.max(
    minPanelWidth * minPanelHeight,
    Math.min(requestedArea, maxUsableArea),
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

    if (panelWidth <= 0 || panelHeight <= 0) {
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

      const rect = {
        panelX: Math.max(
          SAFE_VIEWPORT_MARGIN,
          Math.min(panelX, snapshot.viewportWidth - panelWidth - SAFE_VIEWPORT_MARGIN),
        ),
        panelY: Math.max(
          SAFE_VIEWPORT_MARGIN,
          Math.min(panelY, snapshot.viewportHeight - panelHeight - SAFE_VIEWPORT_MARGIN),
        ),
        panelWidth,
        panelHeight,
      };

      if (
        rect.panelWidth < minPanelWidth ||
        rect.panelHeight < minPanelHeight
      ) {
        continue;
      }

      if (
        rect.panelWidth > attemptMaxWidth ||
        rect.panelHeight > attemptMaxHeight
      ) {
        continue;
      }

      if (
        panelRectIsClear({
          x: rect.panelX,
          y: rect.panelY,
          width: rect.panelWidth,
          height: rect.panelHeight,
        })
      ) {
        return rect;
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
    const decision = chooseBestPanelDecision(
      snapshot,
      strictPanelCandidate,
      candidates,
      prefs,
      FLEX_MIN_PANEL_WIDTH,
      FLEX_MIN_PANEL_HEIGHT,
      sizingModel,
    );
    if (decision) {
      return decision;
    }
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
    const decision = chooseBestPanelDecision(
      snapshot,
      flexiblePanelCandidate,
      candidates,
      prefs,
      FLEX_MIN_PANEL_WIDTH,
      flexibleMinHeight,
      sizingModel,
    );
    if (decision) {
      return decision;
    }
  }

  const rankedForCompact = rankCandidatesByPreference(
    candidates.filter(
      (candidate) =>
        candidate.width >= COMPACT_WIDTH &&
        candidate.height >= CANDIDATE_MIN_HEIGHT_FOR_COMPACT,
    ),
    prefs.panelSidePreference,
  );

  for (const compactCandidate of rankedForCompact) {
    const compactX =
      prefs.panelSidePreference === "left"
        ? compactCandidate.x + PANEL_INNER_MARGIN
        : compactCandidate.x +
          Math.max(0, compactCandidate.width - COMPACT_WIDTH - PANEL_INNER_MARGIN);
    const compactY =
      compactCandidate.y +
      Math.max(0, compactCandidate.height - COMPACT_HEIGHT - PANEL_INNER_MARGIN);

    if (
      !panelRectIsClear({
        x: compactX,
        y: compactY,
        width: COMPACT_WIDTH,
        height: COMPACT_HEIGHT,
      })
    ) {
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
    };
  }

  return buildHidden("NO_SPACE");
}
