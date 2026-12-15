/**
 * Where the results and the rail go on Google's page grid (#rcnt).
 *
 * Google has shipped two shapes of this grid. The older one has about twenty narrow tracks, with
 * the results on `2 / span 12` and the rail on `14 / -1`. The current one has five explicit tracks
 * (margin, results, gutter, rail, margin) and the results on `2 / -2`. Writing the older line
 * numbers onto the newer grid makes the browser create implicit one-pixel tracks, which squeezes
 * the rail to a sliver at the viewport edge.
 *
 * So the lines are derived from the tracks the page actually resolved, and the older numbers are
 * kept only as the answer for a grid that really has that many tracks. A grid that fits neither
 * produces no plan, and the caller declines the layout rather than guessing line numbers.
 */

export interface ColumnPlan {
  /** `grid-column` for the results pane. */
  results: string;
  /** `grid-column` for the rail (AI Overview or side column). */
  rail: string;
  /** Width the rail area spans, or null when the template is unresolved and cannot be measured. */
  railPx: number | null;
  source: "legacy" | "derived";
}

export const LEGACY_COLUMN_PLAN: ColumnPlan = {
  results: "2 / span 12", rail: "14 / -1", railPx: null, source: "legacy",
};

/** A grid with at least this many explicit tracks is the older fine-grained page grid. */
export const LEGACY_MIN_TRACKS = 14;
/** The width the results column needs before it is worth giving a pane of its own. */
export const RESULTS_MIN_PX = 652;
/** Tracks narrower than this between the panes are gutters: the rail starts after them. */
export const GUTTER_MAX_PX = 120;

function sum(tracks: number[], from: number, to: number, gap: number): number {
  let total = 0;
  for (let index = from; index <= to; index += 1) total += tracks[index - 1]! + (index > from ? gap : 0);
  return total;
}

/**
 * @param tracks pixel widths of the resolved grid-template-columns, or null when unresolved
 * @param resultsStart the 1-based line the results natively start on, when known
 * @param gap column gap in pixels
 */
export function planColumns(tracks: number[] | null, resultsStart: number | null, gap = 0): ColumnPlan | null {
  // Unresolved (subgrid, hidden grid): nothing to measure, so keep the established placement.
  if (!tracks) return LEGACY_COLUMN_PLAN;
  if (tracks.length >= LEGACY_MIN_TRACKS) return { ...LEGACY_COLUMN_PLAN, railPx: sum(tracks, 14, tracks.length, gap) };
  if (tracks.length < 3) return null;

  const count = tracks.length;
  const start = resultsStart && resultsStart >= 1 && resultsStart < count ? resultsStart : 2;
  // The results take as many tracks as they need to reach a readable width.
  let end = start;
  while (end < count && sum(tracks, start, end, gap) < RESULTS_MIN_PX) end += 1;
  if (sum(tracks, start, end, gap) < RESULTS_MIN_PX) return null;
  // The rail starts at the first real column after the results, skipping gutter tracks.
  let railStart = end + 1;
  while (railStart < count && tracks[railStart - 1]! < GUTTER_MAX_PX) railStart += 1;
  if (railStart > count) return null;
  return {
    results: start === end ? `${start}` : `${start} / ${end + 1}`,
    rail: `${railStart} / -1`,
    railPx: sum(tracks, railStart, count, gap),
    source: "derived",
  };
}

/** The line a track-list-less native value such as "2", "2 / -2" or "auto" starts on. */
export function nativeStartLine(gridColumnStart: string): number | null {
  const match = /^(\d+)$/.exec(gridColumnStart.trim());
  return match ? Number(match[1]) : null;
}
