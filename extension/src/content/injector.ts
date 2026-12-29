import {
  CARD_STYLE_MIN_CONFIDENCE,
  FLEX_MIN_PANEL_HEIGHT,
  FLEX_MIN_PANEL_WIDTH,
  HELD_PLACEMENT_MIN_CLEARANCE_PX,
  PANEL_HOST_ID,
  PANEL_ROOT_CLASS,
  SAFE_VIEWPORT_MARGIN,
  STYLE_MATCH_MIN,
} from "../shared/constants";
import {
  contrastRatio,
  nonTransparentColor,
  parseRgbTriplet,
  relativeLuminance,
} from "../shared/color";
import { panelRectIsClear } from "./detector";
import { isSameSurface } from "./page-style";
import type {
  AssistContentCard,
  PageStyleProfile,
  PanelPlacement,
  PanelTheme,
  PlacementDecision,
  PlacementFit,
  WhitespaceCandidate,
} from "../shared/types";

const DEBUG_HOST_ID = "myspace-assist-debug-host";

interface PanelDomRefs {
  mode: PanelPlacement["mode"];
  title: HTMLElement | null;
  body: HTMLElement | null;
  source: HTMLElement | null;
  compactLabel: HTMLElement | null;
}

interface PanelHostEntry {
  panelId: string;
  host: HTMLDivElement;
  shadowRootNode: ShadowRoot;
  domRefs: PanelDomRefs | null;
  cachedSampleKey: string;
  cachedSampleColor: string;
}

/** The panel's geometry after a resize, in document coordinates like a placement's. */
export interface ManualResizePayload {
  panelId: string;
  panelX: number;
  panelY: number;
  panelWidth: number;
  panelHeight: number;
}

export interface ManualMovePayload {
  panelId: string;
  panelX: number;
  panelY: number;
}

interface ThemeTokens {
  background: string;
  border: string;
  shadow: string;
  titleColor: string;
  textColor: string;
}

/** Theme colors plus the shape and type the box copies from the page. */
interface PanelStyleTokens extends ThemeTokens {
  borderWidth: string;
  borderStyle: string;
  radius: string;
  padding: string;
  fontFamily: string;
  fontSize: string;
  titleSize: string;
  titleAlign: "start" | "center";
  bodyAlign: "start" | "center";
}

const DEFAULT_FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

function styles(): string {
  return `
    :host {
      all: initial;
    }

    [hidden] {
      display: none !important;
    }

    .${PANEL_ROOT_CLASS} {
      width: 100%;
      height: 100%;
      font-family: var(--myspace-panel-font, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      pointer-events: none;
    }

    .shell {
      width: 100%;
      height: 100%;
      box-sizing: border-box;
      border-radius: var(--myspace-panel-radius, 10px);
      border-width: var(--myspace-panel-border-width, 1px);
      border-style: var(--myspace-panel-border-style, solid);
      border-color: var(--myspace-panel-border, rgba(17, 24, 39, 0.08));
      background: var(--myspace-panel-bg, #f7f9fc);
      color: var(--myspace-panel-text, #1f2937);
      box-shadow: var(--myspace-panel-shadow, 0 2px 8px rgba(15, 23, 42, 0.05));
      font-family: inherit;
      pointer-events: auto;
      touch-action: none;
    }

    .shell.is-dragging {
      cursor: grabbing !important;
      user-select: none !important;
    }

    .panel {
      padding: var(--myspace-panel-padding, 12px);
      display: flex;
      flex-direction: column;
      gap: 8px;
      overflow: hidden;
      position: relative;
    }

    .title {
      font-size: var(--myspace-panel-title-size, 13px);
      font-weight: 700;
      color: var(--myspace-panel-title, #111827);
      text-align: var(--myspace-panel-title-align, center);
      padding-inline-start: var(--myspace-panel-title-inset, 22px);
      padding-inline-end: 22px;
    }

    .body {
      font-size: var(--myspace-panel-font-size, 13px);
      line-height: 1.4;
      color: var(--myspace-panel-text, #1f2937);
      text-align: var(--myspace-panel-body-align, start);
      opacity: 0.88;
    }

    .source {
      margin-top: auto;
      font-size: 11px;
      opacity: 0.75;
      text-align: var(--myspace-panel-title-align, center);
    }

    .compact {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      font-weight: 600;
      padding: 0 10px;
      cursor: pointer;
      white-space: nowrap;
    }

    .panel-close {
      position: absolute;
      top: 6px;
      right: 6px;
      width: 20px;
      height: 20px;
      padding: 0;
      margin: 0;
      border: 0;
      border-radius: 4px;
      background: transparent;
      color: var(--myspace-panel-text, #1f2937);
      opacity: 0.35;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: opacity 120ms ease, background-color 120ms ease;
      z-index: 10;
    }

    .panel:hover .panel-close,
    .panel:focus-within .panel-close {
      opacity: 0.75;
    }

    .panel-close:hover,
    .panel-close:focus {
      opacity: 1;
      background: rgba(0, 0, 0, 0.07);
      outline: none;
    }

    .panel-close svg {
      width: 10px;
      height: 10px;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      fill: none;
      pointer-events: none;
    }

    .panel-resize {
      position: absolute;
      width: 16px;
      height: 16px;
      border: 0;
      background: transparent;
      padding: 0;
      margin: 0;
      color: var(--myspace-panel-text, #1f2937);
      opacity: 0.3;
      transition: opacity 120ms ease;
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 10;
    }

    .panel-resize.resize-bottom {
      bottom: 2px;
      right: 2px;
      cursor: nwse-resize;
      border-radius: 0 0 8px 0;
    }

    .panel-resize.resize-top {
      top: 2px;
      right: 28px;
      cursor: ns-resize;
      border-radius: 4px;
    }

    .panel:hover .panel-resize,
    .panel:focus-within .panel-resize {
      opacity: 0.8;
    }

    .panel-resize:hover,
    .panel-resize:focus {
      opacity: 1;
      outline: none;
    }

    .panel-resize svg {
      width: 10px;
      height: 10px;
      pointer-events: none;
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation: none !important;
        transition: none !important;
        scroll-behavior: auto !important;
      }
    }
  `;
}

function debugCandidateMarkup(candidates: WhitespaceCandidate[]): string {
  return candidates
    .map((candidate, index) => {
      const hue = (index * 31) % 360;
      return `
        <div
          class="debug-candidate"
          style="
            left:${Math.round(candidate.x + window.scrollX)}px;
            top:${Math.round(candidate.y + window.scrollY)}px;
            width:${Math.round(candidate.width)}px;
            height:${Math.round(candidate.height)}px;
            border-color:hsl(${hue} 80% 45% / 0.9);
            background:hsl(${hue} 90% 65% / 0.12);
          "
        >
          <span class="debug-label">${Math.round(candidate.width)}x${Math.round(candidate.height)}</span>
        </div>
      `;
    })
    .join("\n");
}

function debugStyles(): string {
  return `
    :host {
      all: initial;
    }

    .debug-root {
      all: initial;
    }

    .debug-candidate {
      position: absolute;
      box-sizing: border-box;
      border: 2px dashed;
      border-radius: 6px;
      pointer-events: none;
      z-index: 2147482500;
    }

    .debug-label {
      position: absolute;
      top: 0;
      left: 0;
      transform: translateY(-100%);
      font-family: Menlo, Consolas, Monaco, monospace;
      font-size: 11px;
      line-height: 1;
      background: rgba(8, 21, 62, 0.85);
      color: #fff;
      padding: 3px 5px;
      border-radius: 4px;
      white-space: nowrap;
    }
  `;
}

function sanitizePanelId(panelId: string): string {
  const sanitized = panelId
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "");

  if (!sanitized) {
    return "panel";
  }

  return sanitized.slice(0, 64);
}

function isMySpaceInjectedNode(element: Element | null): boolean {
  if (!element) {
    return false;
  }

  return Boolean(
    element.closest("[data-myspace-assistant]") ||
      element.closest("[data-myspace-assistant-debug]"),
  );
}

function resolveAncestorBackgroundColor(
  element: Element,
  colorCache: WeakMap<Element, string | null>,
): string | null {
  let node: Element | null = element;
  while (node) {
    if (colorCache.has(node)) {
      const cached = colorCache.get(node) ?? null;
      if (cached) {
        return cached;
      }
      node = node.parentElement;
      continue;
    }

    const color = nonTransparentColor(getComputedStyle(node).backgroundColor);
    colorCache.set(node, color);
    if (color) {
      return color;
    }
    node = node.parentElement;
  }
  return null;
}

function isDarkColor(color: string): boolean {
  const luminance = relativeLuminance(color);
  if (luminance === null) {
    return false;
  }

  return luminance < 0.45;
}

function isNearWhite(color: string): boolean {
  const luminance = relativeLuminance(color);
  if (luminance === null) {
    return false;
  }
  return luminance > 0.9;
}

function chooseReadableTextColor(background: string, fallback: string): string {
  if (!parseRgbTriplet(background)) {
    return fallback;
  }

  return isDarkColor(background) ? "#f6f8fb" : "#1f2937";
}

function withAlpha(color: string, alpha: number): string {
  const rgb = parseRgbTriplet(color);
  if (!rgb) {
    return `rgba(31, 41, 55, ${alpha})`;
  }

  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function blendColors(base: string, overlay: string, overlayRatio: number): string {
  const baseRgb = parseRgbTriplet(base);
  const overlayRgb = parseRgbTriplet(overlay);
  if (!baseRgb || !overlayRgb) {
    return base;
  }

  const ratio = Math.max(0, Math.min(1, overlayRatio));
  const inverse = 1 - ratio;
  const r = Math.round(baseRgb[0] * inverse + overlayRgb[0] * ratio);
  const g = Math.round(baseRgb[1] * inverse + overlayRgb[1] * ratio);
  const b = Math.round(baseRgb[2] * inverse + overlayRgb[2] * ratio);

  return `rgb(${r}, ${g}, ${b})`;
}

function resolvedPageBackgroundColor(): string {
  const bodyColor = nonTransparentColor(getComputedStyle(document.body).backgroundColor);
  if (bodyColor) {
    return bodyColor;
  }

  const htmlColor = nonTransparentColor(
    getComputedStyle(document.documentElement).backgroundColor,
  );

  return htmlColor ?? "transparent";
}

function resolvedPageTextColor(): string {
  const bodyColor = nonTransparentColor(getComputedStyle(document.body).color);
  if (bodyColor) {
    return bodyColor;
  }

  return nonTransparentColor(getComputedStyle(document.documentElement).color) ?? "#1f2937";
}

function resolveThemeTokens(
  theme: PanelTheme,
  pageBackground: string,
  pageTextColor: string,
  matchedBackground: string,
): ThemeTokens {
  const matchedText = chooseReadableTextColor(matchedBackground, pageTextColor);

  if (theme === "matched") {
    return {
      background: matchedBackground,
      border: withAlpha(matchedText, 0.12),
      shadow: `0 2px 10px ${withAlpha(matchedText, 0.08)}`,
      titleColor: matchedText,
      textColor: withAlpha(matchedText, 0.94),
    };
  }

  if (theme === "integrated") {
    const integratedBackground = blendColors(matchedBackground, pageBackground, 0.1);
    const integratedText = chooseReadableTextColor(
      integratedBackground,
      pageTextColor,
    );
    return {
      background: integratedBackground,
      border: withAlpha(integratedText, 0.1),
      shadow: `0 2px 8px ${withAlpha(integratedText, 0.06)}`,
      titleColor: integratedText,
      textColor: withAlpha(integratedText, 0.94),
    };
  }

  if (theme === "mist") {
    const mistBackground = blendColors(matchedBackground, "#edf4ff", 0.2);
    const mistText = chooseReadableTextColor(mistBackground, pageTextColor);
    return {
      background: mistBackground,
      border: withAlpha(mistText, 0.12),
      shadow: `0 2px 8px ${withAlpha(mistText, 0.07)}`,
      titleColor: mistText,
      textColor: withAlpha(mistText, 0.94),
    };
  }

  if (theme === "warm") {
    const warmBackground = blendColors(matchedBackground, "#fbf8f2", 0.32);
    const warmText = chooseReadableTextColor(warmBackground, "#3f3428");
    return {
      background: warmBackground,
      border: withAlpha(warmText, 0.15),
      shadow: `0 2px 8px ${withAlpha(warmText, 0.08)}`,
      titleColor: warmText,
      textColor: withAlpha(warmText, 0.9),
    };
  }

  if (theme === "sage") {
    const sageBackground = blendColors(matchedBackground, "#f4f8f3", 0.3);
    const sageText = chooseReadableTextColor(sageBackground, "#26422c");
    return {
      background: sageBackground,
      border: withAlpha(sageText, 0.15),
      shadow: `0 2px 8px ${withAlpha(sageText, 0.08)}`,
      titleColor: sageText,
      textColor: withAlpha(sageText, 0.9),
    };
  }

  if (theme === "cloud") {
    const cloudBackground = blendColors(matchedBackground, "#f3f7fb", 0.25);
    const cloudText = chooseReadableTextColor(cloudBackground, "#24364d");
    return {
      background: cloudBackground,
      border: withAlpha(cloudText, 0.15),
      shadow: `0 2px 8px ${withAlpha(cloudText, 0.08)}`,
      titleColor: cloudText,
      textColor: withAlpha(cloudText, 0.9),
    };
  }

  const fallbackBackground = blendColors(matchedBackground, "#f7f9fc", 0.35);
  const fallbackText = chooseReadableTextColor(fallbackBackground, "#334a69");
  return {
    background: fallbackBackground,
    border: withAlpha(fallbackText, 0.12),
    shadow: `0 2px 8px ${withAlpha(fallbackText, 0.08)}`,
    titleColor: fallbackText,
    textColor: withAlpha(fallbackText, 0.9),
  };
}

function clampPx(value: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, Number.isFinite(value) ? value : min)));
}

function readableTextOn(background: string, preferred: string | undefined, fallback: string): string {
  if (preferred && (contrastRatio(preferred, background) ?? 0) >= 4.5) {
    return preferred;
  }
  return chooseReadableTextColor(background, fallback);
}

/**
 * Lets the box copy the page's own card look (corner radius, edge, shadow, inner spacing and,
 * on the cards' own surface, their fill) and its dominant typography, so it reads as one more
 * box of the page instead of a foreign widget.
 */
function adoptPageStyle(
  tokens: ThemeTokens,
  theme: PanelTheme,
  pageStyle: PageStyleProfile | null | undefined,
  surfaceBackground: string,
  pageTextColor: string,
): PanelStyleTokens {
  const styled: PanelStyleTokens = {
    ...tokens,
    borderWidth: "1px",
    borderStyle: "solid",
    radius: "10px",
    padding: "12px",
    fontFamily: DEFAULT_FONT_STACK,
    fontSize: "13px",
    titleSize: "13px",
    titleAlign: "center",
    bodyAlign: "start",
  };
  if (!pageStyle) {
    return styled;
  }

  const card =
    pageStyle.card && pageStyle.cardConfidence >= CARD_STYLE_MIN_CONFIDENCE
      ? pageStyle.card
      : null;
  if (card) {
    styled.radius = `${clampPx(card.radius, 0, 24)}px`;
    styled.padding = `${clampPx(card.paddingY, 8, 24)}px ${clampPx(card.paddingX, 8, 24)}px`;
    // On the cards' own surface the box takes their fill and reads as a sibling card.
    if (theme === "matched" && card.background && isSameSurface(card.surface, surfaceBackground)) {
      styled.background = card.background;
    }
    // Tinted comfort themes keep their own edge color; the page only lends its shape.
    const pageColors = theme === "matched" || theme === "integrated";
    if (card.borderWidth > 0) {
      styled.borderWidth = `${clampPx(card.borderWidth, 1, 3)}px`;
      styled.borderStyle = card.borderStyle;
      if (pageColors) {
        styled.border = card.borderColor;
      }
    } else if (card.boxShadow !== "none") {
      styled.borderWidth = "0px";
    } else if (
      pageColors &&
      card.background &&
      !isSameSurface(card.background, styled.background)
    ) {
      // Flat, borderless cards: outline the box in the cards' own fill color.
      styled.border = card.background;
    }
    styled.shadow = card.boxShadow;
  }

  const typography = pageStyle.typography;
  if (typography && pageStyle.typographyConfidence >= STYLE_MATCH_MIN) {
    const fontSize = clampPx(typography.fontSize, 12, 17);
    styled.fontFamily = typography.fontFamily;
    styled.fontSize = `${fontSize}px`;
    styled.titleSize = `${fontSize + 1}px`;
    styled.titleAlign = typography.textAlign;
    styled.bodyAlign = typography.textAlign;
  }

  const blendsWithPage = theme === "matched" || theme === "integrated";
  if (styled.background !== tokens.background || (typography && blendsWithPage)) {
    const text = readableTextOn(
      styled.background,
      blendsWithPage ? typography?.color : undefined,
      pageTextColor,
    );
    styled.titleColor = text;
    styled.textColor = withAlpha(text, 0.94);
  }

  return styled;
}

function sampleBackgroundColorAtPoint(
  viewportX: number,
  viewportY: number,
  colorCache: WeakMap<Element, string | null>,
): string | null {
  if (typeof document.elementsFromPoint !== "function") {
    return null;
  }

  const stack = document.elementsFromPoint(viewportX, viewportY);
  for (const element of stack) {
    if (isMySpaceInjectedNode(element)) {
      continue;
    }

    const color = resolveAncestorBackgroundColor(element, colorCache);
    if (color) {
      return color;
    }
  }

  return null;
}

function resolveMatchedPlacementBackground(
  placement: PanelPlacement,
  fallback: string,
  pageTextColor: string,
  colorCache: WeakMap<Element, string | null>,
): string {
  const viewportWidth =
    window.innerWidth || document.documentElement.clientWidth || document.body.clientWidth;
  const viewportHeight =
    window.innerHeight ||
    document.documentElement.clientHeight ||
    document.body.clientHeight;

  const offsets = [
    [0.5, 0.5],
    [0.24, 0.24],
    [0.76, 0.24],
    [0.24, 0.76],
    [0.76, 0.76],
  ] as const;

  const colorHits = new Map<string, number>();
  const panelLeft = placement.panelX - window.scrollX;
  const panelTop = placement.panelY - window.scrollY;
  const panelRight = panelLeft + placement.panelWidth;
  const panelBottom = panelTop + placement.panelHeight;

  function addSample(x: number, y: number, weight: number): void {
    const viewportX = Math.max(0, Math.min(viewportWidth - 1, Math.round(x)));
    const viewportY = Math.max(0, Math.min(viewportHeight - 1, Math.round(y)));

    const sampled = sampleBackgroundColorAtPoint(viewportX, viewportY, colorCache);
    if (!sampled) {
      return;
    }

    colorHits.set(sampled, (colorHits.get(sampled) ?? 0) + weight);
  }

  for (const [xRatio, yRatio] of offsets) {
    addSample(
      panelLeft + placement.panelWidth * xRatio,
      panelTop + placement.panelHeight * yRatio,
      2,
    );
  }

  const outsideProbeOffsets = [
    [-12, -12],
    [12, -12],
    [-12, 12],
    [12, 12],
  ] as const;

  for (const [dx, dy] of outsideProbeOffsets) {
    addSample(panelLeft + dx, panelTop + dy, 1);
    addSample(panelRight + dx, panelTop + dy, 1);
    addSample(panelLeft + dx, panelBottom + dy, 1);
    addSample(panelRight + dx, panelBottom + dy, 1);
  }

  if (colorHits.size === 0) {
    return fallback;
  }

  let winner = fallback;
  let winnerHits = 0;
  let bestNonWhite = "";
  let bestNonWhiteHits = 0;

  for (const [color, hits] of colorHits) {
    if (hits > winnerHits) {
      winner = color;
      winnerHits = hits;
    }

    if (!isNearWhite(color) && hits > bestNonWhiteHits) {
      bestNonWhite = color;
      bestNonWhiteHits = hits;
    }
  }

  if (isNearWhite(winner) && bestNonWhite && bestNonWhiteHits >= Math.max(2, winnerHits - 1)) {
    return bestNonWhite;
  }

  if (isNearWhite(winner) && isNearWhite(pageTextColor)) {
    return "rgb(14, 23, 36)";
  }

  return winner;
}

export class PanelInjector {
  private readonly panelHosts = new Map<string, PanelHostEntry>();

  private debugHost: HTMLDivElement | null = null;
  private debugShadowRootNode: ShadowRoot | null = null;
  private activeDragCleanup: (() => void) | null = null;
  private activeDragPanelId: string | null = null;

  constructor(
    private readonly onManualResize?: (payload: ManualResizePayload) => void,
    private readonly onClose?: (panelId: string) => void,
    private readonly onManualMove?: (payload: ManualMovePayload) => void,
  ) {}

  private attachResizeBehavior(
    entry: PanelHostEntry,
    handle: HTMLButtonElement,
    isTop = false,
  ): void {
    if (!this.onManualResize) {
      handle.hidden = true;
      return;
    }

    handle.hidden = false;
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.activeDragCleanup?.();

      const startX = event.clientX;
      const startY = event.clientY;
      const startWidth = Math.max(1, entry.host.offsetWidth);
      const startHeight = Math.max(1, entry.host.offsetHeight);
      const startLeft = entry.host.offsetLeft;
      const startTop = entry.host.offsetTop;

      let rAF = 0;
      let lastMoveEvent: PointerEvent | null = null;

      const update = () => {
        rAF = 0;
        if (!lastMoveEvent) {
          return;
        }
        const moveEvent = lastMoveEvent;
        const deltaX = moveEvent.clientX - startX;
        const deltaY = moveEvent.clientY - startY;

        const maxWidth = window.innerWidth - SAFE_VIEWPORT_MARGIN * 2;
        const maxHeight = window.innerHeight - SAFE_VIEWPORT_MARGIN * 2;

        const width = Math.max(
          FLEX_MIN_PANEL_WIDTH,
          Math.min(Math.round(startWidth + (isTop ? 0 : deltaX)), maxWidth),
        );
        const height = Math.max(
          FLEX_MIN_PANEL_HEIGHT,
          Math.min(
            Math.round(isTop ? startHeight - deltaY : startHeight + deltaY),
            maxHeight,
          ),
        );

        const maxRight = window.scrollX + window.innerWidth - SAFE_VIEWPORT_MARGIN;
        const minLeft = window.scrollX + SAFE_VIEWPORT_MARGIN;
        let nextLeft = startLeft;
        if (nextLeft + width > maxRight) {
          nextLeft = maxRight - width;
        }
        nextLeft = Math.max(minLeft, nextLeft);

        const minTop = window.scrollY + SAFE_VIEWPORT_MARGIN;
        const maxBottom = window.scrollY + window.innerHeight - SAFE_VIEWPORT_MARGIN;
        let nextTop = isTop ? startTop + (startHeight - height) : startTop;
        if (nextTop + height > maxBottom) {
          nextTop = maxBottom - height;
        }
        nextTop = Math.max(minTop, nextTop);

        if (
          !panelRectIsClear(
            {
              x: nextLeft - window.scrollX,
              y: nextTop - window.scrollY,
              width,
              height,
            },
            HELD_PLACEMENT_MIN_CLEARANCE_PX,
          )
        ) {
          return;
        }

        entry.host.style.left = `${Math.round(nextLeft)}px`;
        entry.host.style.top = `${Math.round(nextTop)}px`;
        entry.host.style.width = `${Math.round(width)}px`;
        entry.host.style.height = `${Math.round(height)}px`;
        handle.setAttribute("aria-valuenow", String(Math.round(height)));
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        lastMoveEvent = moveEvent;
        if (rAF === 0) {
          rAF = window.requestAnimationFrame(update);
        }
      };

      const cleanup = () => {
        if (rAF !== 0) {
          window.cancelAnimationFrame(rAF);
          rAF = 0;
        }
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        this.activeDragCleanup = null;
        this.activeDragPanelId = null;
      };

      const onPointerUp = () => {
        cleanup();
        const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = entry.host;
        // A click without a drag changes nothing and must not save a size override.
        if (offsetWidth === startWidth && offsetHeight === startHeight && offsetTop === startTop) {
          return;
        }
        this.onManualResize?.({
          panelId: entry.panelId,
          panelX: offsetLeft,
          panelY: offsetTop,
          panelWidth: offsetWidth,
          panelHeight: offsetHeight,
        });
      };

      this.activeDragCleanup = cleanup;
      this.activeDragPanelId = entry.panelId;
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp, { once: true });
      window.addEventListener("pointercancel", onPointerUp, { once: true });
    });

    handle.setAttribute("role", "slider");
    handle.setAttribute("aria-orientation", "vertical");
    handle.setAttribute("aria-valuemin", String(FLEX_MIN_PANEL_HEIGHT));
    handle.setAttribute(
      "aria-valuemax",
      String(Math.max(FLEX_MIN_PANEL_HEIGHT, window.innerHeight - SAFE_VIEWPORT_MARGIN * 2)),
    );
    handle.setAttribute(
      "aria-valuenow",
      String(Math.max(FLEX_MIN_PANEL_HEIGHT, entry.host.offsetHeight)),
    );
    handle.addEventListener("keydown", (event) => {
      const isWidthIncrease = event.key === "ArrowRight";
      const isWidthDecrease = event.key === "ArrowLeft";
      const isHeightIncrease = event.key === "ArrowDown";
      const isHeightDecrease = event.key === "ArrowUp";

      if (
        !isWidthIncrease &&
        !isWidthDecrease &&
        !isHeightIncrease &&
        !isHeightDecrease &&
        event.key !== "Home" &&
        event.key !== "End"
      ) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const currentWidth = Math.max(FLEX_MIN_PANEL_WIDTH, entry.host.offsetWidth);
      const currentHeight = Math.max(FLEX_MIN_PANEL_HEIGHT, entry.host.offsetHeight);
      const currentLeft = entry.host.offsetLeft;
      const currentTop = entry.host.offsetTop;

      const maxWidth = window.innerWidth - SAFE_VIEWPORT_MARGIN * 2;
      const maxHeight = window.innerHeight - SAFE_VIEWPORT_MARGIN * 2;
      handle.setAttribute("aria-valuemax", String(Math.round(maxHeight)));

      const step = event.shiftKey ? 5 : 1;

      let nextWidth = currentWidth;
      let nextHeight = currentHeight;

      if (event.key === "Home") {
        nextWidth = FLEX_MIN_PANEL_WIDTH;
        nextHeight = FLEX_MIN_PANEL_HEIGHT;
      } else if (event.key === "End") {
        nextHeight = maxHeight;
      } else {
        if (isWidthIncrease) nextWidth = Math.min(maxWidth, currentWidth + step);
        if (isWidthDecrease) nextWidth = Math.max(FLEX_MIN_PANEL_WIDTH, currentWidth - step);
        if (isHeightIncrease) nextHeight = Math.min(maxHeight, currentHeight + step);
        if (isHeightDecrease) nextHeight = Math.max(FLEX_MIN_PANEL_HEIGHT, currentHeight - step);
      }

      const maxRight = window.scrollX + window.innerWidth - SAFE_VIEWPORT_MARGIN;
      const minLeft = window.scrollX + SAFE_VIEWPORT_MARGIN;
      let nextLeft = currentLeft;
      if (nextLeft + nextWidth > maxRight) {
        nextLeft = maxRight - nextWidth;
      }
      nextLeft = Math.max(minLeft, nextLeft);

      const minTop = window.scrollY + SAFE_VIEWPORT_MARGIN;
      const maxBottom = window.scrollY + window.innerHeight - SAFE_VIEWPORT_MARGIN;
      let nextTop = currentTop;
      if (nextTop + nextHeight > maxBottom) {
        nextTop = maxBottom - nextHeight;
      }
      nextTop = Math.max(minTop, nextTop);

      if (
        !panelRectIsClear(
          {
            x: nextLeft - window.scrollX,
            y: nextTop - window.scrollY,
            width: nextWidth,
            height: nextHeight,
          },
          HELD_PLACEMENT_MIN_CLEARANCE_PX,
        )
      ) {
        return;
      }

      entry.host.style.left = `${Math.round(nextLeft)}px`;
      entry.host.style.top = `${Math.round(nextTop)}px`;
      entry.host.style.width = `${Math.round(nextWidth)}px`;
      entry.host.style.height = `${Math.round(nextHeight)}px`;
      handle.setAttribute("aria-valuenow", String(Math.round(nextHeight)));
      this.onManualResize?.({
        panelId: entry.panelId,
        panelX: Math.round(nextLeft),
        panelY: Math.round(nextTop),
        panelWidth: Math.round(nextWidth),
        panelHeight: Math.round(nextHeight),
      });
    });
  }

  private attachDragBehavior(
    entry: PanelHostEntry,
    section: HTMLElement,
  ): void {
    if (!this.onManualMove) {
      return;
    }

    const BORDER_GRAB_PX = 18;

    const isInteractive = (target: EventTarget | null): boolean => {
      if (!target || !(target instanceof Element)) {
        return false;
      }
      return Boolean(
        target.closest(
          ".panel-close, .panel-resize, a, button, input, textarea, select, [contenteditable='true']",
        ),
      );
    };

    const isInBorderZone = (
      clientX: number,
      clientY: number,
      target: EventTarget | null,
    ): boolean => {
      if (isInteractive(target)) {
        return false;
      }
      if (target === section) {
        return true;
      }
      const rect = section.getBoundingClientRect();
      const relX = clientX - rect.left;
      const relY = clientY - rect.top;
      return (
        relX <= BORDER_GRAB_PX ||
        relX >= rect.width - BORDER_GRAB_PX ||
        relY <= BORDER_GRAB_PX ||
        relY >= rect.height - BORDER_GRAB_PX
      );
    };

    const onSectionPointerMove = (event: PointerEvent) => {
      if (this.activeDragCleanup) {
        return;
      }
      if (isInBorderZone(event.clientX, event.clientY, event.target)) {
        section.style.cursor = "grab";
      } else {
        section.style.cursor = "";
      }
    };

    const onSectionPointerLeave = () => {
      if (!this.activeDragCleanup) {
        section.style.cursor = "";
      }
    };

    section.addEventListener("pointermove", onSectionPointerMove);
    section.addEventListener("pointerleave", onSectionPointerLeave);

    section.addEventListener("pointerdown", (event: PointerEvent) => {
      if (event.button !== 0) {
        return;
      }
      if (!isInBorderZone(event.clientX, event.clientY, event.target)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      this.activeDragCleanup?.();

      const startX = event.clientX;
      const startY = event.clientY;
      const startLeft = entry.host.offsetLeft;
      const startTop = entry.host.offsetTop;
      const width = Math.max(1, entry.host.offsetWidth);
      const height = Math.max(1, entry.host.offsetHeight);

      let lastValidLeft = startLeft;
      let lastValidTop = startTop;

      const previousUserSelect = document.body ? document.body.style.userSelect : "";
      const previousCursor = document.body ? document.body.style.cursor : "";

      if (document.body) {
        document.body.style.userSelect = "none";
        document.body.style.cursor = "grabbing";
      }
      section.classList.add("is-dragging");
      section.style.cursor = "grabbing";

      let rAF = 0;
      let lastMoveEvent: PointerEvent | null = null;

      const update = () => {
        rAF = 0;
        if (!lastMoveEvent) {
          return;
        }

        const deltaX = lastMoveEvent.clientX - startX;
        const deltaY = lastMoveEvent.clientY - startY;

        let proposedLeft = startLeft + deltaX;
        let proposedTop = startTop + deltaY;

        const minLeft = window.scrollX + SAFE_VIEWPORT_MARGIN;
        const maxRight = window.scrollX + window.innerWidth - SAFE_VIEWPORT_MARGIN - width;
        const minTop = window.scrollY + SAFE_VIEWPORT_MARGIN;
        const maxBottom =
          window.scrollY +
          Math.max(document.documentElement?.scrollHeight ?? 0, window.innerHeight) -
          SAFE_VIEWPORT_MARGIN -
          height;

        if (maxRight >= minLeft) {
          proposedLeft = Math.max(minLeft, Math.min(maxRight, proposedLeft));
        }
        if (maxBottom >= minTop) {
          proposedTop = Math.max(minTop, Math.min(maxBottom, proposedTop));
        }

        const proposedViewportRect = {
          x: proposedLeft - window.scrollX,
          y: proposedTop - window.scrollY,
          width,
          height,
        };

        if (panelRectIsClear(proposedViewportRect, HELD_PLACEMENT_MIN_CLEARANCE_PX)) {
          lastValidLeft = proposedLeft;
          lastValidTop = proposedTop;
        } else {
          // Slide horizontally if horizontal motion alone is clear
          const horizontalOnlyRect = {
            x: proposedLeft - window.scrollX,
            y: lastValidTop - window.scrollY,
            width,
            height,
          };
          if (panelRectIsClear(horizontalOnlyRect, HELD_PLACEMENT_MIN_CLEARANCE_PX)) {
            lastValidLeft = proposedLeft;
          } else {
            // Slide vertically if vertical motion alone is clear
            const verticalOnlyRect = {
              x: lastValidLeft - window.scrollX,
              y: proposedTop - window.scrollY,
              width,
              height,
            };
            if (panelRectIsClear(verticalOnlyRect, HELD_PLACEMENT_MIN_CLEARANCE_PX)) {
              lastValidTop = proposedTop;
            }
          }
        }

        entry.host.style.left = `${Math.round(lastValidLeft)}px`;
        entry.host.style.top = `${Math.round(lastValidTop)}px`;
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        lastMoveEvent = moveEvent;
        if (rAF === 0) {
          rAF = window.requestAnimationFrame(update);
        }
      };

      const cleanup = () => {
        if (rAF !== 0) {
          window.cancelAnimationFrame(rAF);
          rAF = 0;
        }
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        if (document.body) {
          document.body.style.userSelect = previousUserSelect;
          document.body.style.cursor = previousCursor;
        }
        section.classList.remove("is-dragging");
        section.style.cursor = "";
        this.activeDragCleanup = null;
        this.activeDragPanelId = null;
      };

      const onPointerUp = () => {
        cleanup();

        entry.host.style.left = `${Math.round(lastValidLeft)}px`;
        entry.host.style.top = `${Math.round(lastValidTop)}px`;

        if (
          Math.abs(lastValidLeft - startLeft) > 2 ||
          Math.abs(lastValidTop - startTop) > 2
        ) {
          this.onManualMove?.({
            panelId: entry.panelId,
            panelX: Math.round(lastValidLeft),
            panelY: Math.round(lastValidTop),
          });
        }
      };

      this.activeDragCleanup = cleanup;
      this.activeDragPanelId = entry.panelId;
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp, { once: true });
      window.addEventListener("pointercancel", onPointerUp, { once: true });
    });
  }

  private ensurePanelHost(panelId: string): PanelHostEntry {
    const existing = this.panelHosts.get(panelId);
    if (existing) {
      return existing;
    }

    const domId =
      panelId === "primary"
        ? PANEL_HOST_ID
        : `${PANEL_HOST_ID}-${sanitizePanelId(panelId)}`;

    let host = document.getElementById(domId) as HTMLDivElement | null;

    if (!host) {
      host = document.createElement("div");
      host.id = domId;
      host.setAttribute("data-myspace-assistant", "true");
      host.style.position = "absolute";
      host.style.zIndex = "2147483000";
      host.style.pointerEvents = "none";
      host.style.contain = "layout style paint";
      host.style.display = "none";
      document.documentElement.appendChild(host);
    }

    try {
      const shadowRootNode =
        host.shadowRoot ?? host.attachShadow({ mode: "open" });
      const created: PanelHostEntry = {
        panelId,
        host,
        shadowRootNode,
        domRefs: null,
        cachedSampleKey: "",
        cachedSampleColor: "",
      };

      this.panelHosts.set(panelId, created);
      return created;
    } catch (error) {
      if (
        host.getAttribute("data-myspace-assistant") === "true" &&
        host.parentElement
      ) {
        host.parentElement.removeChild(host);
      }
      throw error;
    }
  }

  private setStyleValue(style: CSSStyleDeclaration, property: string, value: string): void {
    if (style.getPropertyValue(property) !== value) {
      style.setProperty(property, value);
    }
  }

  private setInlineStyleValue(
    style: CSSStyleDeclaration,
    property: "left" | "top" | "width" | "height" | "display",
    value: string,
  ): void {
    if (style[property] !== value) {
      style[property] = value;
    }
  }

  private createPanelDom(
    entry: PanelHostEntry,
    mode: PanelPlacement["mode"],
  ): PanelDomRefs {
    const shadow = entry.shadowRootNode;
    shadow.textContent = "";

    const styleNode = document.createElement("style");
    styleNode.textContent = styles();
    shadow.appendChild(styleNode);

    const root = document.createElement("div");
    root.className = PANEL_ROOT_CLASS;
    shadow.appendChild(root);

    if (mode === "panel") {
      const section = document.createElement("section");
      section.className = "panel shell";
      section.setAttribute("role", "complementary");
      section.setAttribute("aria-label", "AltView panel");

      const closeButton = document.createElement("button");
      closeButton.className = "panel-close";
      closeButton.type = "button";
      closeButton.setAttribute("aria-label", "Close AltView");
      closeButton.innerHTML = `
        <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <line x1="2.5" y1="2.5" x2="9.5" y2="9.5"></line>
          <line x1="9.5" y1="2.5" x2="2.5" y2="9.5"></line>
        </svg>
      `;
      closeButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.onClose?.(entry.panelId);
      });
      section.appendChild(closeButton);

      const title = document.createElement("div");
      title.className = "title";
      section.appendChild(title);

      const body = document.createElement("div");
      body.className = "body";
      section.appendChild(body);

      const source = document.createElement("div");
      source.className = "source";
      section.appendChild(source);

      const resizeHandleBottom = document.createElement("button");
      resizeHandleBottom.className = "panel-resize resize-bottom";
      resizeHandleBottom.type = "button";
      resizeHandleBottom.setAttribute("aria-label", "Resize AltView panel");
      resizeHandleBottom.innerHTML = `
        <svg viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
          <line x1="8.5" y1="2.5" x2="2.5" y2="8.5"></line>
          <line x1="8.5" y1="5.5" x2="5.5" y2="8.5"></line>
          <line x1="8.5" y1="8.5" x2="8.5" y2="8.5" stroke-width="2"></line>
        </svg>
      `;
      section.appendChild(resizeHandleBottom);
      this.attachResizeBehavior(entry, resizeHandleBottom, false);

      const resizeHandleTop = document.createElement("button");
      resizeHandleTop.className = "panel-resize resize-top";
      resizeHandleTop.type = "button";
      resizeHandleTop.setAttribute("aria-label", "Resize AltView panel from top");
      resizeHandleTop.innerHTML = `
        <svg viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
          <line x1="2.5" y1="8.5" x2="8.5" y2="2.5"></line>
          <line x1="5.5" y1="8.5" x2="8.5" y2="5.5"></line>
          <line x1="8.5" y1="8.5" x2="8.5" y2="8.5" stroke-width="2"></line>
        </svg>
      `;
      section.appendChild(resizeHandleTop);
      this.attachResizeBehavior(entry, resizeHandleTop, true);
      this.attachDragBehavior(entry, section);

      root.appendChild(section);

      return {
        mode,
        title,
        body,
        source,
        compactLabel: null,
      };
    }

    const button = document.createElement("button");
    button.className = "compact shell";
    button.type = "button";
    button.setAttribute("aria-label", "Open AltView");
    const label = document.createElement("span");
    label.textContent = "AltView";
    button.appendChild(label);
    root.appendChild(button);

    return {
      mode,
      title: null,
      body: null,
      source: null,
      compactLabel: label,
    };
  }

  private ensurePanelDom(
    entry: PanelHostEntry,
    mode: PanelPlacement["mode"],
  ): PanelDomRefs {
    if (entry.domRefs && entry.domRefs.mode === mode) {
      return entry.domRefs;
    }

    entry.domRefs = this.createPanelDom(entry, mode);
    return entry.domRefs;
  }

  private renderPanelContent(
    domRefs: PanelDomRefs,
    mode: PanelPlacement["mode"],
    content: AssistContentCard | null,
  ): void {
    if (mode === "compact") {
      if (domRefs.compactLabel && domRefs.compactLabel.textContent !== "AltView") {
        domRefs.compactLabel.textContent = "AltView";
      }
      return;
    }

    const title = content?.title ?? "AltView";
    const body = content?.body ?? "Whitespace reserved for assistive content.";
    // Local cards carry no source line; the attribution slot stays for parked external providers.
    const source = "";

    if (domRefs.title && domRefs.title.textContent !== title) {
      domRefs.title.textContent = title;
    }
    if (domRefs.body && domRefs.body.textContent !== body) {
      domRefs.body.textContent = body;
    }
    if (domRefs.source) {
      if (domRefs.source.textContent !== source) {
        domRefs.source.textContent = source;
      }
      domRefs.source.style.display = source ? "block" : "none";
    }
  }

  private removePanelHost(panelId: string): void {
    if (this.activeDragPanelId === panelId) {
      this.activeDragCleanup?.();
    }
    const entry = this.panelHosts.get(panelId);
    if (!entry) {
      return;
    }

    if (entry.host.parentElement) {
      entry.host.parentElement.removeChild(entry.host);
    }

    this.panelHosts.delete(panelId);
  }

  private clearPanels(): void {
    if (this.activeDragCleanup) {
      this.activeDragCleanup();
      this.activeDragCleanup = null;
    }
    for (const panelId of [...this.panelHosts.keys()]) {
      this.removePanelHost(panelId);
    }
  }

  private ensureDebugHost(): void {
    let host = document.getElementById(DEBUG_HOST_ID) as HTMLDivElement | null;

    if (!host) {
      host = document.createElement("div");
      host.id = DEBUG_HOST_ID;
      host.setAttribute("data-myspace-assistant-debug", "true");
      host.style.position = "absolute";
      host.style.left = "0px";
      host.style.top = "0px";
      host.style.width = "1px";
      host.style.height = "1px";
      host.style.pointerEvents = "none";
      host.style.zIndex = "2147482500";
      host.style.display = "none";
      document.documentElement.appendChild(host);
    }

    this.debugHost = host;

    if (!host.shadowRoot) {
      this.debugShadowRootNode = host.attachShadow({ mode: "open" });
    } else {
      this.debugShadowRootNode = host.shadowRoot;
    }
  }

  private renderDebugOverlay(candidates: WhitespaceCandidate[], enabled: boolean): void {
    if (!enabled) {
      if (this.debugHost) {
        if (this.debugHost.parentElement) {
          this.debugHost.parentElement.removeChild(this.debugHost);
        }
        this.debugHost = null;
        this.debugShadowRootNode = null;
      }
      return;
    }

    this.ensureDebugHost();

    if (!this.debugHost || !this.debugShadowRootNode) {
      return;
    }

    this.debugHost.style.display = "block";
    this.debugShadowRootNode.innerHTML = `
      <style>${debugStyles()}</style>
      <div class="debug-root">
        ${debugCandidateMarkup(candidates)}
      </div>
    `;
  }

  private placementFromDecision(decision: PlacementDecision): PanelPlacement[] {
    if (
      decision.mode === "hidden" ||
      decision.panelX === null ||
      decision.panelY === null ||
      decision.panelWidth === null ||
      decision.panelHeight === null
    ) {
      return [];
    }

    return [
      {
        id: "primary",
        mode: decision.mode,
        panelX: decision.panelX,
        panelY: decision.panelY,
        panelWidth: decision.panelWidth,
        panelHeight: decision.panelHeight,
      },
    ];
  }

  private renderPanels(
    placements: PanelPlacement[],
    content: AssistContentCard | null,
    theme: PanelTheme,
    pageStyle: PageStyleProfile | null,
    fit: PlacementFit | undefined,
    debug: boolean,
  ): void {
    const activeIds = new Set<string>();
    const pageBackground = resolvedPageBackgroundColor();
    const pageTextColor = resolvedPageTextColor();
    const backgroundColorCache = new WeakMap<Element, string | null>();

    for (const placement of placements) {
      const entry = this.ensurePanelHost(placement.id);
      activeIds.add(placement.id);

      const sampleKey = [
        Math.round(placement.panelX / 30),
        Math.round(placement.panelY / 30),
        Math.round(placement.panelWidth / 24),
        Math.round(placement.panelHeight / 24),
      ].join(":");

      let matchedBackground = entry.cachedSampleColor;
      if (!matchedBackground || entry.cachedSampleKey !== sampleKey) {
        matchedBackground = resolveMatchedPlacementBackground(
          placement,
          pageBackground,
          pageTextColor,
          backgroundColorCache,
        );
        entry.cachedSampleColor = matchedBackground;
        entry.cachedSampleKey = sampleKey;
      }

      const tokens = adoptPageStyle(
        resolveThemeTokens(theme, pageBackground, pageTextColor, matchedBackground),
        theme,
        pageStyle,
        matchedBackground,
        pageTextColor,
      );

      const hostStyle = entry.host.style;
      this.setInlineStyleValue(hostStyle, "display", "block");
      this.setInlineStyleValue(hostStyle, "left", `${Math.round(placement.panelX)}px`);
      this.setInlineStyleValue(hostStyle, "top", `${Math.round(placement.panelY)}px`);
      this.setInlineStyleValue(hostStyle, "width", `${Math.round(placement.panelWidth)}px`);
      this.setInlineStyleValue(hostStyle, "height", `${Math.round(placement.panelHeight)}px`);
      this.setStyleValue(hostStyle, "--myspace-panel-bg", tokens.background);
      this.setStyleValue(hostStyle, "--myspace-panel-border", tokens.border);
      this.setStyleValue(hostStyle, "--myspace-panel-shadow", tokens.shadow);
      this.setStyleValue(hostStyle, "--myspace-panel-title", tokens.titleColor);
      this.setStyleValue(hostStyle, "--myspace-panel-text", tokens.textColor);
      this.setStyleValue(hostStyle, "--myspace-panel-border-width", tokens.borderWidth);
      this.setStyleValue(hostStyle, "--myspace-panel-border-style", tokens.borderStyle);
      this.setStyleValue(hostStyle, "--myspace-panel-radius", tokens.radius);
      this.setStyleValue(hostStyle, "--myspace-panel-padding", tokens.padding);
      this.setStyleValue(hostStyle, "--myspace-panel-font", tokens.fontFamily);
      this.setStyleValue(hostStyle, "--myspace-panel-font-size", tokens.fontSize);
      this.setStyleValue(hostStyle, "--myspace-panel-title-size", tokens.titleSize);
      this.setStyleValue(hostStyle, "--myspace-panel-title-align", tokens.titleAlign);
      this.setStyleValue(hostStyle, "--myspace-panel-body-align", tokens.bodyAlign);
      this.setStyleValue(
        hostStyle,
        "--myspace-panel-title-inset",
        tokens.titleAlign === "center" ? "22px" : "0px",
      );
      if (debug && fit && placement.id === "primary") {
        entry.host.dataset.myspaceFit = [
          `confidence=${fit.confidence.toFixed(2)}`,
          `clearance=${Math.round(fit.clearancePx)}/${fit.requiredClearancePx}px`,
          `surface=${fit.surfaceUniformity.toFixed(2)}`,
          `style=${fit.styleMatch.toFixed(2)}`,
        ].join(" ");
      } else if (entry.host.dataset.myspaceFit) {
        delete entry.host.dataset.myspaceFit;
      }

      const domRefs = this.ensurePanelDom(entry, placement.mode);
      this.renderPanelContent(domRefs, placement.mode, content);
    }

    for (const panelId of [...this.panelHosts.keys()]) {
      if (!activeIds.has(panelId)) {
        this.removePanelHost(panelId);
      }
    }
  }

  render(
    decision: PlacementDecision,
    options?: {
      showAllWhitespace?: boolean;
      candidates?: WhitespaceCandidate[];
      placements?: PanelPlacement[];
      content?: AssistContentCard | null;
      theme?: PanelTheme;
      pageStyle?: PageStyleProfile | null;
      fit?: PlacementFit;
    },
  ): void {
    const debugCandidates = options?.candidates ?? [];
    this.renderDebugOverlay(debugCandidates, Boolean(options?.showAllWhitespace));

    const placements = options?.placements ?? this.placementFromDecision(decision);

    if (placements.length === 0) {
      this.clearPanels();
      return;
    }

    this.renderPanels(
      placements,
      options?.content ?? null,
      options?.theme ?? "matched",
      options?.pageStyle ?? null,
      options?.fit,
      Boolean(options?.showAllWhitespace),
    );
  }

  destroy(): void {
    if (this.activeDragCleanup) {
      this.activeDragCleanup();
      this.activeDragCleanup = null;
    }
    this.clearPanels();

    if (this.debugHost && this.debugHost.parentElement) {
      this.debugHost.parentElement.removeChild(this.debugHost);
    }

    this.debugHost = null;
    this.debugShadowRootNode = null;
  }
}
