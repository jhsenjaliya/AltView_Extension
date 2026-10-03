import {
  FLEX_MIN_PANEL_HEIGHT,
  FLEX_MIN_PANEL_WIDTH,
  PANEL_PADDING_MAX_PERCENT,
  PANEL_PADDING_MIN_PERCENT,
  PANEL_USAGE_MAX_PERCENT,
  PANEL_USAGE_MIN_PERCENT,
  PANEL_HOST_ID,
  SAFE_VIEWPORT_MARGIN,
} from "../shared/constants";
import type {
  DetectionResult,
  DominantCardSize,
  FocalLandmark,
  Rect,
  UserPreferences,
  WhitespaceCandidate,
} from "../shared/types";
import {
  contentGap,
  getContentMap,
  invalidateContentMap,
  type ContentMap,
} from "./content-map";
import { derivePageStyle } from "./page-style";

interface HistogramItem {
  start: number;
  height: number;
}

interface GridConfig {
  cellSize: number;
  cols: number;
  rows: number;
  originX: number;
  originY: number;
}

const MAX_GRID_CELLS = 2800;
const MAX_STACK_ELEMENTS_PER_CELL = 6;
const MAX_SORTED_CANDIDATES = 460;
const MAX_FILTERED_CANDIDATES = 140;

const INTERACTIVE_TAGS = new Set([
  "A",
  "BUTTON",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "SUMMARY",
  "LABEL",
  "OPTION",
]);

const MEDIA_TAGS = new Set([
  "IMG",
  "VIDEO",
  "CANVAS",
  "SVG",
  "IFRAME",
  "OBJECT",
  "EMBED",
]);

function hasDirectTextContent(element: Element): boolean {
  const { childNodes } = element;
  for (let index = 0; index < childNodes.length; index += 1) {
    const node = childNodes[index];
    if (node.nodeType !== Node.TEXT_NODE) {
      continue;
    }
    if ((node.textContent ?? "").trim().length > 0) {
      return true;
    }
  }
  return false;
}

function hasVisiblePaint(computed: CSSStyleDeclaration): boolean {
  const background = computed.backgroundColor.trim();
  const hasBackground =
    background !== "rgba(0, 0, 0, 0)" && background !== "transparent";
  const hasBackgroundImage = computed.backgroundImage !== "none";
  const hasBorder =
    computed.borderStyle !== "none" &&
    (parseFloat(computed.borderTopWidth) > 0 ||
      parseFloat(computed.borderRightWidth) > 0 ||
      parseFloat(computed.borderBottomWidth) > 0 ||
      parseFloat(computed.borderLeftWidth) > 0);

  return hasBackground || hasBackgroundImage || hasBorder || computed.boxShadow !== "none";
}

function isPanelElement(element: Element): boolean {
  const html = element as HTMLElement;
  const id = html.id || "";
  return (
    id === PANEL_HOST_ID ||
    id.startsWith(`${PANEL_HOST_ID}-`) ||
    id === "myspace-assist-debug-host" ||
    html.hasAttribute("data-myspace-assistant") ||
    html.hasAttribute("data-myspace-assistant-debug") ||
    html.hasAttribute("data-myspace-managed") ||
    Boolean(html.closest(`[data-myspace-assistant]`)) ||
    Boolean(html.closest(`[data-myspace-assistant-debug]`)) ||
    Boolean(html.closest(`[data-myspace-managed]`)) ||
    Boolean(html.closest(`#${PANEL_HOST_ID}`)) ||
    Boolean(html.closest(`[id^="${PANEL_HOST_ID}-"]`)) ||
    Boolean(html.closest("#myspace-assist-debug-host"))
  );
}

function isVisuallyOccupied(element: Element | null): boolean {
  if (!element) {
    return false;
  }

  if (isPanelElement(element)) {
    return false;
  }

  const html = element as HTMLElement;
  const tag = html.tagName.toUpperCase();

  if (tag === "HTML" || tag === "BODY") {
    return false;
  }

  const computed = window.getComputedStyle(html);
  if (
    computed.display === "none" ||
    computed.visibility === "hidden" ||
    Number(computed.opacity) === 0
  ) {
    return false;
  }

  if (INTERACTIVE_TAGS.has(tag) || MEDIA_TAGS.has(tag)) {
    return true;
  }

  if ((html.getAttribute("role") ?? "").toLowerCase() === "button") {
    return true;
  }

  if (hasDirectTextContent(html)) {
    return true;
  }

  const rect = html.getBoundingClientRect();
  if (rect.width < 6 || rect.height < 6) {
    return false;
  }

  const largeTransparentContainer =
    rect.width >= window.innerWidth * 0.9 &&
    rect.height >= window.innerHeight * 0.65 &&
    !hasVisiblePaint(computed);

  if (largeTransparentContainer) {
    return false;
  }

  return hasVisiblePaint(computed);
}

function isContentObstruction(element: Element | null): boolean {
  if (!element) {
    return false;
  }

  if (isPanelElement(element)) {
    return false;
  }

  const html = element as HTMLElement;
  const tag = html.tagName.toUpperCase();

  if (tag === "HTML" || tag === "BODY") {
    return false;
  }

  const computed = window.getComputedStyle(html);
  if (
    computed.display === "none" ||
    computed.visibility === "hidden" ||
    Number(computed.opacity) === 0
  ) {
    return false;
  }

  if (INTERACTIVE_TAGS.has(tag) || MEDIA_TAGS.has(tag)) {
    return true;
  }

  if ((html.getAttribute("role") ?? "").toLowerCase() === "button") {
    return true;
  }

  return hasDirectTextContent(html);
}

function computeGrid(viewportWidth: number, viewportHeight: number): GridConfig {
  let cellSize =
    viewportWidth >= 2100
      ? 24
      : viewportWidth >= 1600
        ? 22
        : viewportWidth >= 1200
          ? 20
          : 16;

  const usableWidth = Math.max(120, viewportWidth - SAFE_VIEWPORT_MARGIN * 2);
  const usableHeight = Math.max(120, viewportHeight - SAFE_VIEWPORT_MARGIN * 2);

  let cols = Math.max(6, Math.floor(usableWidth / cellSize));
  let rows = Math.max(6, Math.floor(usableHeight / cellSize));

  while (cols * rows > MAX_GRID_CELLS && cellSize < 42) {
    cellSize += 2;
    cols = Math.max(6, Math.floor(usableWidth / cellSize));
    rows = Math.max(6, Math.floor(usableHeight / cellSize));
  }

  return {
    cellSize,
    cols,
    rows,
    originX: SAFE_VIEWPORT_MARGIN,
    originY: SAFE_VIEWPORT_MARGIN,
  };
}

function buildOccupancyGrid(
  viewportWidth: number,
  viewportHeight: number,
): { grid: boolean[][]; config: GridConfig; whitespaceRatio: number } {
  const config = computeGrid(viewportWidth, viewportHeight);
  const grid: boolean[][] = Array.from({ length: config.rows }, () =>
    Array.from({ length: config.cols }, () => false),
  );
  let occupiedCells = 0;
  const occupancyCache = new WeakMap<Element, boolean>();
  const doc = document as Document & {
    elementsFromPoint?: (px: number, py: number) => Element[];
    elementFromPoint?: (px: number, py: number) => Element | null;
  };
  const getElements = doc.elementsFromPoint;

  for (let row = 0; row < config.rows; row += 1) {
    for (let col = 0; col < config.cols; col += 1) {
      const x = Math.min(
        viewportWidth - 1,
        config.originX + col * config.cellSize + Math.floor(config.cellSize / 2),
      );
      const y = Math.min(
        viewportHeight - 1,
        config.originY + row * config.cellSize + Math.floor(config.cellSize / 2),
      );

      let elements: Element[] = [];
      if (typeof getElements === "function") {
        elements = getElements.call(document, x, y);
      } else {
        const fallback = document.elementFromPoint(x, y);
        elements = fallback ? [fallback] : [];
      }

      let occupied = false;
      const scanDepth = Math.min(elements.length, MAX_STACK_ELEMENTS_PER_CELL);
      for (let index = 0; index < scanDepth; index += 1) {
        const candidate = elements[index];
        let occupiedCandidate: boolean;
        if (occupancyCache.has(candidate)) {
          occupiedCandidate = occupancyCache.get(candidate) ?? false;
        } else {
          occupiedCandidate = isVisuallyOccupied(candidate);
          occupancyCache.set(candidate, occupiedCandidate);
        }

        if (occupiedCandidate) {
          occupied = true;
          break;
        }
      }

      grid[row][col] = occupied;
      if (occupied) {
        occupiedCells += 1;
      }
    }
  }

  const totalCells = Math.max(1, config.rows * config.cols);
  const whitespaceRatio = Math.max(0, Math.min(1, (totalCells - occupiedCells) / totalCells));

  return { grid, config, whitespaceRatio };
}

/**
 * Marks every grid cell that any recorded content box touches. Cell-center hit testing alone
 * misses content thinner than a cell (a text line, an icon, a divider) and lets candidate edges
 * reach up to half a cell into content.
 */
function rasterizeContent(
  grid: boolean[][],
  config: GridConfig,
  map: ContentMap,
): number {
  let occupiedCells = 0;
  for (const row of grid) {
    for (const cell of row) {
      if (cell) {
        occupiedCells += 1;
      }
    }
  }

  for (const box of map.boxes) {
    const startCol = Math.max(0, Math.floor((box.x - config.originX) / config.cellSize));
    const endCol = Math.min(
      config.cols - 1,
      Math.ceil((box.x + box.width - config.originX) / config.cellSize) - 1,
    );
    const startRow = Math.max(0, Math.floor((box.y - config.originY) / config.cellSize));
    const endRow = Math.min(
      config.rows - 1,
      Math.ceil((box.y + box.height - config.originY) / config.cellSize) - 1,
    );
    for (let row = startRow; row <= endRow; row += 1) {
      for (let col = startCol; col <= endCol; col += 1) {
        if (!grid[row][col]) {
          grid[row][col] = true;
          occupiedCells += 1;
        }
      }
    }
  }

  return occupiedCells;
}

function rectId(rect: Rect): string {
  return `${Math.round(rect.x)}-${Math.round(rect.y)}-${Math.round(rect.width)}-${Math.round(rect.height)}`;
}

function edgeAffinity(
  x: number,
  width: number,
  viewportWidth: number,
): WhitespaceCandidate["edgeAffinity"] {
  const right = x + width;
  if (x >= viewportWidth * 0.55) {
    return "right";
  }
  if (right <= viewportWidth * 0.45) {
    return "left";
  }
  return "center";
}

function scoreRect(rect: Rect, viewportWidth: number, viewportHeight: number): Omit<WhitespaceCandidate, "id"> {
  const area = rect.width * rect.height;
  const viewportArea = viewportWidth * viewportHeight;
  const areaScore = Math.min(1, area / viewportArea);
  const widthScore = Math.min(1, rect.width / viewportWidth);
  const heightScore = Math.min(1, rect.height / viewportHeight);

  const affinity = edgeAffinity(rect.x, rect.width, viewportWidth);
  const edgeBonus = affinity === "right" ? 0.14 : affinity === "left" ? 0.12 : 0.08;

  return {
    ...rect,
    area,
    edgeAffinity: affinity,
    overlapRiskScore: 0.08,
    stabilityScore: 0.72,
    finalScore: areaScore * 0.58 + widthScore * 0.2 + heightScore * 0.2 + edgeBonus,
  };
}

function computeEdgeContactRisk(
  rect: Rect,
  edgeAffinity: WhitespaceCandidate["edgeAffinity"],
  occupiedGrid: boolean[][],
  config: GridConfig,
): number {
  const startCol = Math.max(
    0,
    Math.floor((rect.x - config.originX) / config.cellSize),
  );
  const endCol = Math.min(
    config.cols - 1,
    Math.ceil((rect.x + rect.width - config.originX) / config.cellSize) - 1,
  );
  const startRow = Math.max(
    0,
    Math.floor((rect.y - config.originY) / config.cellSize),
  );
  const endRow = Math.min(
    config.rows - 1,
    Math.ceil((rect.y + rect.height - config.originY) / config.cellSize) - 1,
  );

  let occupiedWeight = 0;
  let totalWeight = 0;
  const topBottomWeight = 0.55;
  const leftEdgeWeight =
    edgeAffinity === "right" ? 0.35 : edgeAffinity === "left" ? 0.15 : 0.45;
  const rightEdgeWeight =
    edgeAffinity === "left" ? 0.35 : edgeAffinity === "right" ? 0.15 : 0.45;

  for (let col = startCol; col <= endCol; col += 1) {
    const topNeighbor = startRow - 1;
    if (topNeighbor >= 0) {
      totalWeight += topBottomWeight;
      if (occupiedGrid[topNeighbor]?.[col]) {
        occupiedWeight += topBottomWeight;
      }
    }

    const bottomNeighbor = endRow + 1;
    if (bottomNeighbor < config.rows) {
      totalWeight += topBottomWeight;
      if (occupiedGrid[bottomNeighbor]?.[col]) {
        occupiedWeight += topBottomWeight;
      }
    }
  }

  for (let row = startRow; row <= endRow; row += 1) {
    const leftNeighbor = startCol - 1;
    if (leftNeighbor >= 0) {
      totalWeight += leftEdgeWeight;
      if (occupiedGrid[row]?.[leftNeighbor]) {
        occupiedWeight += leftEdgeWeight;
      }
    }

    const rightNeighbor = endCol + 1;
    if (rightNeighbor < config.cols) {
      totalWeight += rightEdgeWeight;
      if (occupiedGrid[row]?.[rightNeighbor]) {
        occupiedWeight += rightEdgeWeight;
      }
    }
  }

  if (totalWeight === 0) {
    return 0.08;
  }

  return Math.min(1, occupiedWeight / totalWeight);
}

function enrichCandidateRisk(
  candidates: WhitespaceCandidate[],
  occupiedGrid: boolean[][],
  config: GridConfig,
): WhitespaceCandidate[] {
  return candidates.map((candidate) => {
    const edgeRisk = computeEdgeContactRisk(
      candidate,
      candidate.edgeAffinity,
      occupiedGrid,
      config,
    );
    const overlapRiskScore = Math.max(0.08, edgeRisk);
    const finalScore = Math.max(
      0,
      candidate.finalScore - overlapRiskScore * 0.22,
    );

    return {
      ...candidate,
      overlapRiskScore,
      finalScore,
    };
  });
}

function extractRectanglesFromGrid(
  occupiedGrid: boolean[][],
  config: GridConfig,
  viewportWidth: number,
  viewportHeight: number,
): WhitespaceCandidate[] {
  const heights = Array.from({ length: config.cols }, () => 0);
  const minCellWidth = 2;
  const minCellHeight = 2;
  const candidates: WhitespaceCandidate[] = [];

  for (let row = 0; row < config.rows; row += 1) {
    for (let col = 0; col < config.cols; col += 1) {
      heights[col] = occupiedGrid[row][col] ? 0 : heights[col] + 1;
    }

    const stack: HistogramItem[] = [];

    for (let col = 0; col <= config.cols; col += 1) {
      const currentHeight = col < config.cols ? heights[col] : 0;
      let start = col;

      while (stack.length > 0 && stack[stack.length - 1].height > currentHeight) {
        const item = stack.pop();
        if (!item) {
          break;
        }

        start = item.start;
        const widthCells = col - item.start;
        const heightCells = item.height;

        if (widthCells < minCellWidth || heightCells < minCellHeight) {
          continue;
        }

        const rect: Rect = {
          x: config.originX + item.start * config.cellSize,
          y: config.originY + (row - heightCells + 1) * config.cellSize,
          width: widthCells * config.cellSize,
          height: heightCells * config.cellSize,
        };

        const clamped: Rect = {
          x: Math.max(SAFE_VIEWPORT_MARGIN, rect.x),
          y: Math.max(SAFE_VIEWPORT_MARGIN, rect.y),
          width: Math.min(
            rect.width,
            viewportWidth - SAFE_VIEWPORT_MARGIN - Math.max(SAFE_VIEWPORT_MARGIN, rect.x),
          ),
          height: Math.min(
            rect.height,
            viewportHeight - SAFE_VIEWPORT_MARGIN - Math.max(SAFE_VIEWPORT_MARGIN, rect.y),
          ),
        };

        if (clamped.width < config.cellSize * minCellWidth || clamped.height < config.cellSize * minCellHeight) {
          continue;
        }

        const scored = scoreRect(clamped, viewportWidth, viewportHeight);
        candidates.push({
          ...scored,
          id: rectId(clamped),
        });
      }

      if (stack.length === 0 || stack[stack.length - 1].height < currentHeight) {
        stack.push({ start, height: currentHeight });
      }
    }
  }

  return candidates;
}

function dedupeAndSort(candidates: WhitespaceCandidate[]): WhitespaceCandidate[] {
  const byId = new Map<string, WhitespaceCandidate>();

  for (const candidate of candidates) {
    const existing = byId.get(candidate.id);
    if (!existing || candidate.area > existing.area) {
      byId.set(candidate.id, candidate);
    }
  }

  const sorted = Array.from(byId.values()).sort(
    (a, b) => b.area - a.area || b.finalScore - a.finalScore,
  );
  if (sorted.length > MAX_SORTED_CANDIDATES) {
    sorted.length = MAX_SORTED_CANDIDATES;
  }

  const filtered: WhitespaceCandidate[] = [];
  const keptByAffinity = {
    left: [] as WhitespaceCandidate[],
    right: [] as WhitespaceCandidate[],
    center: [] as WhitespaceCandidate[],
  };

  for (const candidate of sorted) {
    const affinityBucket = keptByAffinity[candidate.edgeAffinity];

    const fullyContained = affinityBucket.some((keep) => {
      const keepRight = keep.x + keep.width;
      const keepBottom = keep.y + keep.height;
      const candidateRight = candidate.x + candidate.width;
      const candidateBottom = candidate.y + candidate.height;

      return (
        candidate.x >= keep.x &&
        candidate.y >= keep.y &&
        candidateRight <= keepRight &&
        candidateBottom <= keepBottom &&
        keep.area >= candidate.area * 1.4
      );
    });

    if (!fullyContained) {
      filtered.push(candidate);
      affinityBucket.push(candidate);
    }

    if (filtered.length >= MAX_FILTERED_CANDIDATES) {
      break;
    }
  }

  return filtered;
}

export function detectDominantCardSize(
  doc: Document = document,
  viewportWidth = window.innerWidth,
  viewportHeight = window.innerHeight,
): DominantCardSize | null {
  if (!doc || !doc.body) {
    return null;
  }

  const cardSelector = [
    "article",
    "[role='article']",
    "[role='listitem']",
    "ytd-rich-item-renderer",
    "ytd-video-renderer",
    "ytd-compact-video-renderer",
    ".card",
    "[class*='-card']",
    "[class*='_card']",
    "[class*='card-']",
    "[data-testid*='post']",
    "[data-testid*='tweet']",
    "[data-testid*='cell']",
  ].join(", ");

  let elements: Element[] = [];
  try {
    elements = Array.from(doc.querySelectorAll(cardSelector));
  } catch {
    elements = [];
  }

  if (elements.length < 3) {
    const containers = doc.querySelectorAll(
      "main, [role='main'], #content, .grid, [class*='grid'], [class*='feed']",
    );
    for (const container of containers) {
      if (elements.length >= 60) break;
      for (const child of container.children) {
        if (child.tagName !== "SCRIPT" && child.tagName !== "STYLE") {
          elements.push(child);
        }
      }
    }
  }

  const minCardWidth = Math.floor(FLEX_MIN_PANEL_WIDTH * 0.9);
  const maxCardWidth = Math.floor(viewportWidth * 0.85);
  const minCardHeight = 100;
  const maxCardHeight = Math.floor(viewportHeight * 0.85);

  interface SizeBucket {
    totalWidth: number;
    totalHeight: number;
    count: number;
    members: Rect[];
  }
  const buckets = new Map<string, SizeBucket>();

  for (const element of elements) {
    if (isPanelElement(element)) {
      continue;
    }

    const html = element as HTMLElement;
    if (typeof html.getBoundingClientRect !== "function") {
      continue;
    }

    const rect = html.getBoundingClientRect();
    if (
      rect.width < minCardWidth ||
      rect.width > maxCardWidth ||
      rect.height < minCardHeight ||
      rect.height > maxCardHeight
    ) {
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

    const bucketW = Math.round(rect.width / 12) * 12;
    const bucketH = Math.round(rect.height / 12) * 12;
    const key = `${bucketW}x${bucketH}`;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { totalWidth: 0, totalHeight: 0, count: 0, members: [] };
      buckets.set(key, bucket);
    }
    bucket.totalWidth += rect.width;
    bucket.totalHeight += rect.height;
    bucket.count += 1;
    if (bucket.members.length < 48) {
      bucket.members.push({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
    }
  }

  let dominant: SizeBucket | null = null;
  for (const bucket of buckets.values()) {
    if (bucket.count >= 3) {
      if (!dominant || bucket.count > dominant.count) {
        dominant = bucket;
      }
    }
  }

  if (!dominant) {
    return null;
  }

  const width = Math.round(dominant.totalWidth / dominant.count);
  const height = Math.round(dominant.totalHeight / dominant.count);
  return {
    width,
    height,
    count: dominant.count,
    aspectRatio: height / Math.max(1, width),
    members: dominant.members,
  };
}

export function detectFocalLandmark(
  doc: Document = document,
  viewportWidth = window.innerWidth,
  viewportHeight = window.innerHeight,
): FocalLandmark | null {
  if (!doc || !doc.body) {
    return null;
  }

  const videoSelectors = [
    "ytd-reel-video-renderer[is-active] video",
    "#shorts-player video",
    ".reel-video-in-sequence video",
    "ytd-reel-video-renderer video",
    "ytd-shorts video",
    "div[data-e2e='recommend-list-item-container'] video",
    "article video",
    "video.video-stream",
    "video",
  ];

  for (const selector of videoSelectors) {
    try {
      const candidates = Array.from(doc.querySelectorAll(selector));
      for (const el of candidates) {
        if (isPanelElement(el)) continue;
        const html = el as HTMLElement;
        if (typeof html.getBoundingClientRect !== "function") continue;
        const rect = html.getBoundingClientRect();

        // Must be visible and prominent in viewport
        if (
          rect.width < 180 ||
          rect.height < 240 ||
          rect.bottom <= 0 ||
          rect.top >= viewportHeight ||
          rect.right <= 0 ||
          rect.left >= viewportWidth
        ) {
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

        let anchorRect = rect;
        let anchorRadius = Number.parseFloat(computed.borderRadius) || 0;
        const parentContainer = html.closest(
          "#player-container, ytd-reel-video-renderer, .player-container, [class*='player']",
        ) as HTMLElement | null;

        if (parentContainer && typeof parentContainer.getBoundingClientRect === "function") {
          const pRect = parentContainer.getBoundingClientRect();
          if (pRect.width >= rect.width && pRect.height >= rect.height && pRect.height <= viewportHeight * 1.1) {
            anchorRect = pRect;
            const pComputed = window.getComputedStyle(parentContainer);
            anchorRadius = Number.parseFloat(pComputed.borderRadius) || anchorRadius;
          }
        }

        return {
          rect: {
            x: Math.round(anchorRect.left),
            y: Math.round(anchorRect.top),
            width: Math.round(anchorRect.width),
            height: Math.round(anchorRect.height),
          },
          aspectRatio: anchorRect.width / Math.max(1, anchorRect.height),
          borderRadius: anchorRadius,
          type: "video",
          selector,
        };
      }
    } catch {
      // Ignore selector errors and try the next one
    }
  }

  return null;
}

export function detectWhitespaceCandidates(
  preferences: UserPreferences,
): DetectionResult {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  invalidateContentMap();
  const contentMap = getContentMap();
  const { grid, config } = buildOccupancyGrid(viewportWidth, viewportHeight);
  const occupiedCells = rasterizeContent(grid, config, contentMap);
  const totalCells = Math.max(1, config.rows * config.cols);
  const whitespaceRatio = Math.max(0, Math.min(1, (totalCells - occupiedCells) / totalCells));
  // Without a complete content inventory no region can be proven empty.
  const raw = contentMap.complete
    ? extractRectanglesFromGrid(grid, config, viewportWidth, viewportHeight)
    : [];

  const paddingPercent = Math.max(
    PANEL_PADDING_MIN_PERCENT,
    Math.min(PANEL_PADDING_MAX_PERCENT, preferences.whitespacePaddingPercent),
  );
  const occupancyRatio =
    Math.max(
      PANEL_USAGE_MIN_PERCENT,
      Math.min(
        PANEL_USAGE_MAX_PERCENT,
        Math.round(preferences.panelOccupancyPercent),
      ),
    ) / 100;
  const baseDimensionRatio = Math.sqrt(occupancyRatio);
  const effectiveWidthRatio = Math.max(
    0.2,
    baseDimensionRatio,
  );
  const effectiveHeightRatio = Math.max(
    0.2,
    baseDimensionRatio,
  );

  const minCandidateWidth = Math.ceil(
    FLEX_MIN_PANEL_WIDTH / effectiveWidthRatio + SAFE_VIEWPORT_MARGIN,
  );
  const minCandidateHeight = Math.ceil(
    FLEX_MIN_PANEL_HEIGHT / effectiveHeightRatio + SAFE_VIEWPORT_MARGIN,
  );
  const minWidth = Math.max(80, Math.floor(minCandidateWidth * 0.6));
  const minHeight = Math.max(80, Math.floor(minCandidateHeight * 0.6));

  const candidates = dedupeAndSort(
    enrichCandidateRisk(
      raw.filter(
        (candidate) => candidate.width >= minWidth && candidate.height >= minHeight,
      ),
      grid,
      config,
    ),
  );

  const dominantCard = detectDominantCardSize(document, viewportWidth, viewportHeight);
  const focalLandmark = detectFocalLandmark(document, viewportWidth, viewportHeight);
  const pageStyle = derivePageStyle(contentMap);

  return {
    snapshot: {
      timestamp: new Date().toISOString(),
      viewportWidth,
      viewportHeight,
      whitespaceRatio,
      candidateRects: candidates,
      dominantCard,
      focalLandmark,
      pageStyle,
    },
    candidates,
    dominantCard,
    focalLandmark,
  };
}

function clipToViewport(rect: Rect): Rect {
  const x = Math.max(0, rect.x);
  const y = Math.max(0, rect.y);
  const right = Math.min(window.innerWidth, rect.x + rect.width);
  const bottom = Math.min(window.innerHeight, rect.y + rect.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

export interface ContentGapReading {
  /** False when the page could not be fully inventoried, so no gap can be trusted. */
  verified: boolean;
  /** -1 when the rect overlaps content; otherwise the gap in px, capped at the search distance. */
  gapPx: number;
}

/** Measures how far the visible part of `rect` is from the nearest page content. */
export function measureContentGap(rect: Rect, searchPx: number): ContentGapReading {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { verified: true, gapPx: searchPx };
  }
  const visible = clipToViewport(rect);
  if (visible.width <= 0 || visible.height <= 0) {
    return { verified: true, gapPx: searchPx };
  }
  const map = getContentMap();
  if (!map.complete) {
    return { verified: false, gapPx: -1 };
  }
  return { verified: true, gapPx: contentGap(map, visible, searchPx) };
}

/**
 * True when the visible part of `rect` overlaps no page content and keeps at least
 * `clearancePx` from it. Checked against the precise content map first, then confirmed by
 * hit testing, which also sees overlays the map may not reach.
 */
export function panelRectIsClear(rect: Rect, clearancePx = 0): boolean {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined"
  ) {
    return true;
  }

  const { verified, gapPx } = measureContentGap(rect, clearancePx);
  if (!verified || gapPx < 0 || gapPx < clearancePx) {
    return false;
  }

  const doc = document as Document & {
    elementsFromPoint?: (px: number, py: number) => Element[];
    elementFromPoint?: (px: number, py: number) => Element | null;
  };
  if (
    typeof doc.elementsFromPoint !== "function" &&
    typeof doc.elementFromPoint !== "function"
  ) {
    return true;
  }

  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  // If the rect is completely outside the visible viewport, it cannot collide with viewport elements
  if (
    rect.x + rect.width <= 0 ||
    rect.x >= viewportWidth ||
    rect.y + rect.height <= 0 ||
    rect.y >= viewportHeight
  ) {
    return true;
  }

  const insetX = Math.max(6, Math.min(18, Math.floor(rect.width * 0.08)));
  const insetY = Math.max(6, Math.min(18, Math.floor(rect.height * 0.08)));
  const sampleCols = rect.width >= 360 ? 5 : rect.width >= 220 ? 4 : 3;
  const sampleRows = rect.height >= 280 ? 5 : rect.height >= 180 ? 4 : 3;

  const rawSamplePoints: Array<{ px: number; py: number }> = [];

  for (let row = 0; row < sampleRows; row += 1) {
    for (let col = 0; col < sampleCols; col += 1) {
      rawSamplePoints.push({
        px: Math.round(
          rect.x +
            insetX +
            ((rect.width - insetX * 2) * (col + 0.5)) / sampleCols,
        ),
        py: Math.round(
          rect.y +
            insetY +
            ((rect.height - insetY * 2) * (row + 0.5)) / sampleRows,
        ),
      });
    }
  }

  rawSamplePoints.push(
    { px: Math.round(rect.x + insetX), py: Math.round(rect.y + insetY) },
    { px: Math.round(rect.x + rect.width - insetX), py: Math.round(rect.y + insetY) },
    { px: Math.round(rect.x + insetX), py: Math.round(rect.y + rect.height - insetY) },
    { px: Math.round(rect.x + rect.width - insetX), py: Math.round(rect.y + rect.height - insetY) },
  );

  for (const sample of rawSamplePoints) {
    // Only sample points that actually fall within the visible viewport bounds
    if (
      sample.px < 0 ||
      sample.px >= viewportWidth ||
      sample.py < 0 ||
      sample.py >= viewportHeight
    ) {
      continue;
    }

    const elements =
      typeof doc.elementsFromPoint === "function"
        ? doc.elementsFromPoint(sample.px, sample.py)
        : (() => {
            const fallback = doc.elementFromPoint?.(sample.px, sample.py);
            return fallback ? [fallback] : [];
          })();

    const scanDepth = Math.min(elements.length, MAX_STACK_ELEMENTS_PER_CELL);
    for (let index = 0; index < scanDepth; index += 1) {
      if (isContentObstruction(elements[index])) {
        return false;
      }
    }
  }

  return true;
}
