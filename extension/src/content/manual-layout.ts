import { MIN_VISIBLE_EDGE_PX, LAYOUT_SHRINK_TOLERANCE } from "../shared/constants";
import type { PagePanelLayout, DomainRememberedLayout } from "../shared/types";

export interface LayoutCompatibilityResult {
  compatible: boolean;
  adjustedWidth?: number;
  adjustedHeight?: number;
}

export type LayoutGeometry = Pick<PagePanelLayout | DomainRememberedLayout,
  "width" | "height" | "panelXPercent" | "panelYPercent" | "horizontalAnchor" | "verticalAnchor"
>;

/**
 * Resolves a saved layout to absolute viewport coordinates.
 */
export function resolveLayoutRect(
  layout: LayoutGeometry,
  viewportWidth: number,
  viewportHeight: number,
): { x: number; y: number; width: number; height: number } {
  // Convert percentage position to pixels
  let x: number;
  let y: number;

  if (layout.horizontalAnchor === "right") {
    x = (layout.panelXPercent / 100) * viewportWidth - layout.width;
  } else {
    x = (layout.panelXPercent / 100) * viewportWidth;
  }

  if (layout.verticalAnchor === "bottom") {
    y = (layout.panelYPercent / 100) * viewportHeight - layout.height;
  } else {
    y = (layout.panelYPercent / 100) * viewportHeight;
  }

  return { x, y, width: layout.width, height: layout.height };
}

/**
 * Check if a saved layout is compatible with the current viewport.
 * Compatible means: fits viewport (50px visible), passes clear-rect, shrinkage <= 20%.
 */
export function checkLayoutCompatibility(
  layout: LayoutGeometry,
  viewportWidth: number,
  viewportHeight: number,
  panelRectIsClear: (rect: { x: number; y: number; width: number; height: number }) => boolean,
  skipClearCheck = false,
): LayoutCompatibilityResult {
  let { width, height } = layout;
  const maxWidth = viewportWidth - MIN_VISIBLE_EDGE_PX;
  const maxHeight = viewportHeight - MIN_VISIBLE_EDGE_PX;

  // Check if shrinkage needed exceeds tolerance (20% per axis)
  const widthShrinkNeeded = width > maxWidth ? (width - maxWidth) / width : 0;
  const heightShrinkNeeded = height > maxHeight ? (height - maxHeight) / height : 0;

  if (widthShrinkNeeded > LAYOUT_SHRINK_TOLERANCE || heightShrinkNeeded > LAYOUT_SHRINK_TOLERANCE) {
    return { compatible: false };
  }

  // Apply shrinkage if needed
  if (width > maxWidth) width = maxWidth;
  if (height > maxHeight) height = maxHeight;

  // Resolve to viewport coordinates with potentially adjusted dimensions
  const rect = resolveLayoutRect(
    { ...layout, width, height },
    viewportWidth,
    viewportHeight,
  );

  // Clamp to ensure at least 50px visible
  rect.x = Math.max(-width + MIN_VISIBLE_EDGE_PX, Math.min(viewportWidth - MIN_VISIBLE_EDGE_PX, rect.x));
  rect.y = Math.max(-height + MIN_VISIBLE_EDGE_PX, Math.min(viewportHeight - MIN_VISIBLE_EDGE_PX, rect.y));

  // Check if the rectangle is clear of content (skip for user-placed page layouts)
  if (!skipClearCheck && !panelRectIsClear(rect)) {
    return { compatible: false };
  }

  return {
    compatible: true,
    adjustedWidth: width !== layout.width ? width : undefined,
    adjustedHeight: height !== layout.height ? height : undefined,
  };
}
