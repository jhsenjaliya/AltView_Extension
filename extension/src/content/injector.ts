import {
  AD_IMAGE_MIN_PANEL_AREA,
  FLEX_MIN_PANEL_HEIGHT,
  FLEX_MIN_PANEL_WIDTH,
  MIN_VISIBLE_EDGE_PX,
  PANEL_HOST_ID,
  PANEL_ROOT_CLASS,
  SAFE_VIEWPORT_MARGIN,
} from "../shared/constants";
import type { AdCreative } from "../shared/ad-types";
import { panelRectIsClear } from "./detector";
import { PanelDragHandler } from "./panel-drag";
import type { DragResult } from "./panel-drag";
import type {
  AssistContentCard,
  PanelPlacement,
  PanelTheme,
  PlacementDecision,
  WhitespaceCandidate,
} from "../shared/types";

const DEBUG_HOST_ID = "myspace-assist-debug-host";

interface PanelDomRefs {
  mode: PanelPlacement["mode"];
  title: HTMLElement | null;
  body: HTMLElement | null;
  source: HTMLElement | null;
  compactLabel: HTMLElement | null;
  resizeGrip: HTMLButtonElement | null;
  floatButton: HTMLButtonElement | null;
  closeButton: HTMLButtonElement | null;
}

interface PanelHostEntry {
  host: HTMLDivElement;
  shadowRootNode: ShadowRoot;
  domRefs: PanelDomRefs | null;
  cachedSampleKey: string;
  cachedSampleColor: string;
}

interface ManualResizePayload {
  panelWidth: number;
  panelHeight: number;
}

export interface PanelInjectorCallbacks {
  onManualResize?: (payload: ManualResizePayload) => void;
  onDragEnd?: (result: DragResult) => void;
  onClose?: () => void;
  onFloatToggle?: (floatEnabled: boolean) => void;
}

interface ThemeTokens {
  background: string;
  border: string;
  shadow: string;
  titleColor: string;
  textColor: string;
}

function styles(): string {
  return `
    :host {
      all: initial;
    }

    .${PANEL_ROOT_CLASS} {
      width: 100%;
      height: 100%;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      pointer-events: none;
    }

    .shell {
      width: 100%;
      height: 100%;
      box-sizing: border-box;
      border-radius: 10px;
      border: 1px solid var(--myspace-panel-border, rgba(17, 24, 39, 0.08));
      background: var(--myspace-panel-bg, #f7f9fc);
      color: var(--myspace-panel-text, #1f2937);
      box-shadow: var(--myspace-panel-shadow, 0 2px 8px rgba(15, 23, 42, 0.05));
      pointer-events: auto;
    }

    .panel {
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      overflow: hidden;
      position: relative;
    }

    .title {
      font-size: 13px;
      font-weight: 700;
      color: var(--myspace-panel-title, #111827);
      text-align: center;
    }

    .body {
      font-size: 13px;
      line-height: 1.4;
      color: var(--myspace-panel-text, #1f2937);
      opacity: 0.88;
    }

    .source {
      margin-top: auto;
      font-size: 11px;
      opacity: 0.75;
      text-align: center;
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

    .panel-resize-grip {
      position: absolute;
      right: 2px;
      bottom: 2px;
      width: 14px;
      height: 14px;
      border: 0;
      background: transparent;
      padding: 0;
      cursor: nwse-resize;
      opacity: 0.3;
      transition: opacity 120ms ease;
      border-radius: 0 0 8px 0;
      overflow: hidden;
    }

    .panel-resize-grip::before {
      content: "";
      display: block;
      width: 10px;
      height: 10px;
      margin: 2px 0 0 2px;
      background:
        linear-gradient(
          135deg,
          transparent 30%,
          currentColor 30%, currentColor 33%,
          transparent 33%, transparent 55%,
          currentColor 55%, currentColor 58%,
          transparent 58%, transparent 80%,
          currentColor 80%, currentColor 83%,
          transparent 83%
        );
    }

    .panel:hover .panel-resize-grip,
    .panel:focus-within .panel-resize-grip {
      opacity: 0.7;
    }

    .panel-resize-grip:hover {
      opacity: 1 !important;
    }

    .panel-resize-grip:focus-visible {
      outline: 2px solid rgba(59, 130, 246, 0.6);
      outline-offset: 1px;
    }

    .panel-header {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 2px;
      position: absolute;
      top: 4px;
      right: 4px;
      z-index: 2;
    }

    .panel-chrome-btn {
      width: 24px;
      height: 24px;
      border: 0;
      background: transparent;
      padding: 0;
      cursor: pointer;
      opacity: 0.45;
      transition: opacity 120ms ease;
      display: flex;
      align-items: center;
      justify-content: center;
      color: inherit;
      border-radius: 4px;
    }

    .panel-chrome-btn:hover {
      opacity: 1;
      background: rgba(0, 0, 0, 0.06);
    }

    .panel-chrome-btn:focus-visible {
      outline: 2px solid rgba(59, 130, 246, 0.6);
      outline-offset: 1px;
    }

    .panel-chrome-btn svg {
      width: 14px;
      height: 14px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    .panel:focus-visible {
      outline: 2px solid rgba(59, 130, 246, 0.6);
      outline-offset: 2px;
    }

    .compact:focus-visible {
      outline: 2px solid rgba(59, 130, 246, 0.6);
      outline-offset: 2px;
    }

    @media (prefers-reduced-motion: reduce) {
      .panel-resize-grip {
        transition: none;
      }

      .shell {
        transition: none;
      }

      .panel-chrome-btn {
        transition: none;
      }

      .ad-slide {
        transition: none;
      }
    }

    .ad-carousel {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      overflow: hidden;
      padding: 10px;
      box-sizing: border-box;
      position: relative;
    }

    .ad-slide {
      opacity: 0;
      position: absolute;
      width: 100%;
      height: 100%;
      top: 0;
      left: 0;
      padding: 10px;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      transition: opacity 300ms ease;
      pointer-events: none;
    }

    .ad-slide.active {
      opacity: 1;
      position: relative;
      pointer-events: auto;
    }

    .ad-image {
      max-width: 100%;
      max-height: 40%;
      object-fit: cover;
      border-radius: 6px;
      margin-bottom: 8px;
    }

    .ad-headline {
      font-size: 14px;
      font-weight: 700;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .ad-body {
      font-size: 12px;
      line-height: 1.3;
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .ad-attribution {
      font-size: 10px;
      opacity: 0.7;
      margin-top: auto;
      display: flex;
      flex-direction: row;
      align-items: center;
      gap: 4px;
    }

    .ad-cta {
      text-decoration: none;
      color: inherit;
      font-weight: 600;
      margin-left: auto;
    }

    .carousel-controls {
      display: flex;
      flex-direction: row;
      justify-content: center;
      align-items: center;
      gap: 6px;
      margin-top: 6px;
    }

    .carousel-dots {
      display: flex;
      flex-direction: row;
      gap: 4px;
    }

    .dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: currentColor;
      opacity: 0.3;
      border: 0;
      padding: 0;
      cursor: pointer;
    }

    .dot.active {
      opacity: 1;
    }

    .carousel-prev,
    .carousel-next {
      width: 20px;
      height: 20px;
      background: transparent;
      border: 0;
      font-size: 16px;
      cursor: pointer;
      opacity: 0.5;
      padding: 0;
      color: inherit;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .carousel-prev:hover,
    .carousel-next:hover {
      opacity: 1;
    }

    .ad-slide.layout-text-only .ad-image {
      display: none;
    }

    .ad-slide.layout-wide {
      flex-direction: row;
    }

    .ad-slide.layout-wide .ad-image {
      width: 40%;
      max-height: 100%;
      flex-shrink: 0;
      margin-bottom: 0;
      margin-right: 8px;
    }

    .ad-slide.layout-wide .ad-text {
      width: 60%;
      display: flex;
      flex-direction: column;
    }
  `;
}

function debugCandidateMarkup(candidates: WhitespaceCandidate[]): string {
  return candidates
    .map((candidate, index) => {
      const hue = (index * 31) % 360;
      const rank = index + 1;
      const areaK = (candidate.area / 1000).toFixed(0);
      const score = candidate.finalScore.toFixed(0);
      const edge = candidate.edgeAffinity === "right" ? "R" : candidate.edgeAffinity === "left" ? "L" : "C";
      return `
        <div
          class="debug-candidate"
          style="
            left:${Math.round(candidate.x + window.scrollX)}px;
            top:${Math.round(candidate.y + window.scrollY)}px;
            width:${Math.round(candidate.width)}px;
            height:${Math.round(candidate.height)}px;
            border-color:hsl(${hue} 80% 45% / 0.9);
            background:hsl(${hue} 90% 65% / 0.15);
          "
        >
          <span class="debug-label">#${rank} ${Math.round(candidate.width)}x${Math.round(candidate.height)} ${areaK}k ${edge} s:${score}</span>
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
      transition: opacity 0.15s;
    }

    .debug-label {
      position: absolute;
      top: 2px;
      left: 2px;
      font-family: Menlo, Consolas, Monaco, monospace;
      font-size: 10px;
      line-height: 1.2;
      background: rgba(8, 21, 62, 0.88);
      color: #fff;
      padding: 3px 6px;
      border-radius: 3px;
      white-space: nowrap;
      letter-spacing: 0.02em;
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

function nonTransparentColor(color: string | null | undefined): string | null {
  const value = (color ?? "").trim();
  if (!value || value === "transparent" || value === "rgba(0, 0, 0, 0)") {
    return null;
  }
  return value;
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

function parseRgbTriplet(color: string): [number, number, number] | null {
  const rgbMatch = color.match(
    /rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/.]+[\d.]+)?\s*\)/i,
  );
  if (rgbMatch) {
    return [
      Number.parseInt(rgbMatch[1], 10),
      Number.parseInt(rgbMatch[2], 10),
      Number.parseInt(rgbMatch[3], 10),
    ];
  }

  const hex = color.trim();
  if (/^#([a-f0-9]{3}|[a-f0-9]{6})$/i.test(hex)) {
    const normalized =
      hex.length === 4
        ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
        : hex;
    return [
      Number.parseInt(normalized.slice(1, 3), 16),
      Number.parseInt(normalized.slice(3, 5), 16),
      Number.parseInt(normalized.slice(5, 7), 16),
    ];
  }

  return null;
}

function srgbChannelToLinear(value: number): number {
  const normalized = value / 255;
  if (normalized <= 0.04045) {
    return normalized / 12.92;
  }
  return ((normalized + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(color: string): number | null {
  const rgb = parseRgbTriplet(color);
  if (!rgb) {
    return null;
  }

  const [r, g, b] = rgb;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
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
  private dragHandler: PanelDragHandler | null = null;
  private floatingEnabled = false;
  private readonly callbacks: PanelInjectorCallbacks;

  constructor(
    callbacksOrResize?: PanelInjectorCallbacks | ((payload: ManualResizePayload) => void),
  ) {
    if (typeof callbacksOrResize === "function") {
      this.callbacks = { onManualResize: callbacksOrResize };
    } else {
      this.callbacks = callbacksOrResize ?? {};
    }
  }

  private get onManualResize(): ((payload: ManualResizePayload) => void) | undefined {
    return this.callbacks.onManualResize;
  }

  private attachResizeGrip(
    entry: PanelHostEntry,
    grip: HTMLButtonElement,
  ): void {
    if (!this.onManualResize) {
      grip.hidden = true;
      return;
    }

    grip.hidden = false;
    grip.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();

      const startX = event.clientX;
      const startY = event.clientY;
      const startWidth = Math.max(1, entry.host.offsetWidth);
      const startHeight = Math.max(1, entry.host.offsetHeight);

      document.documentElement.style.userSelect = "none";
      grip.setPointerCapture(event.pointerId);

      const onPointerMove = (moveEvent: PointerEvent) => {
        const deltaX = moveEvent.clientX - startX;
        const deltaY = moveEvent.clientY - startY;

        const width = Math.max(
          FLEX_MIN_PANEL_WIDTH,
          Math.min(
            Math.round(startWidth + deltaX),
            window.innerWidth - SAFE_VIEWPORT_MARGIN * 2,
          ),
        );
        const height = Math.max(
          FLEX_MIN_PANEL_HEIGHT,
          Math.min(
            Math.round(startHeight + deltaY),
            window.innerHeight - SAFE_VIEWPORT_MARGIN * 2,
          ),
        );

        entry.host.style.width = `${width}px`;
        entry.host.style.height = `${height}px`;
      };

      const onPointerUp = (upEvent: PointerEvent) => {
        grip.removeEventListener("pointermove", onPointerMove);
        grip.removeEventListener("pointerup", onPointerUp);
        grip.releasePointerCapture(upEvent.pointerId);
        document.documentElement.style.userSelect = "";

        this.onManualResize?.({
          panelWidth: entry.host.offsetWidth,
          panelHeight: entry.host.offsetHeight,
        });
      };

      grip.addEventListener("pointermove", onPointerMove);
      grip.addEventListener("pointerup", onPointerUp);
    });
  }

  private attachDragHandler(entry: PanelHostEntry, titleElement: HTMLElement): void {
    this.dragHandler?.destroy();

    this.dragHandler = new PanelDragHandler({
      getHostElement: () => entry.host,
      isFloating: () => this.floatingEnabled,
      onDragEnd: (result: DragResult) => {
        this.callbacks.onDragEnd?.(result);
      },
    });

    this.dragHandler.attach(titleElement);
    titleElement.style.cursor = "grab";
  }

  setFloating(enabled: boolean): void {
    this.floatingEnabled = enabled;
    const primaryEntry = this.panelHosts.get("primary");
    if (!primaryEntry) return;

    const host = primaryEntry.host;
    const rect = host.getBoundingClientRect();

    if (enabled) {
      // Convert from absolute (document) to fixed (viewport)
      host.style.position = "fixed";
      host.style.left = `${Math.round(rect.left)}px`;
      host.style.top = `${Math.round(rect.top)}px`;
    } else {
      // Convert from fixed (viewport) to absolute (document)
      host.style.position = "absolute";
      host.style.left = `${Math.round(rect.left + window.scrollX)}px`;
      host.style.top = `${Math.round(rect.top + window.scrollY)}px`;
    }
  }

  isFloating(): boolean {
    return this.floatingEnabled;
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

    const shadowRootNode = host.shadowRoot ?? host.attachShadow({ mode: "open" });

    const created: PanelHostEntry = {
      host,
      shadowRootNode,
      domRefs: null,
      cachedSampleKey: "",
      cachedSampleColor: "",
    };

    this.panelHosts.set(panelId, created);
    return created;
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
      section.setAttribute("aria-label", "MySpace Assistant panel");
      section.tabIndex = 0;

      // Keyboard-based panel movement: Arrow keys = 10px, Shift+Arrow = 1px
      section.addEventListener("keydown", (e: KeyboardEvent) => {
        const arrowKeys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
        if (!arrowKeys.includes(e.key)) return;

        e.preventDefault();
        const step = e.shiftKey ? 1 : 10;
        const host = entry.host;

        const rect = host.getBoundingClientRect();
        let newLeft = rect.left;
        let newTop = rect.top;

        switch (e.key) {
          case "ArrowUp":
            newTop -= step;
            break;
          case "ArrowDown":
            newTop += step;
            break;
          case "ArrowLeft":
            newLeft -= step;
            break;
          case "ArrowRight":
            newLeft += step;
            break;
        }

        // Clamp to keep MIN_VISIBLE_EDGE_PX visible
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        newLeft = Math.max(
          MIN_VISIBLE_EDGE_PX - rect.width,
          Math.min(vw - MIN_VISIBLE_EDGE_PX, newLeft),
        );
        newTop = Math.max(
          MIN_VISIBLE_EDGE_PX - rect.height,
          Math.min(vh - MIN_VISIBLE_EDGE_PX, newTop),
        );

        host.style.left = `${newLeft}px`;
        host.style.top = `${newTop}px`;

        // Emit drag-end-equivalent for persistence
        const centerX = newLeft + rect.width / 2;
        const centerY = newTop + rect.height / 2;
        const horizontalAnchor = centerX >= vw / 2 ? "right" : "left";
        const verticalAnchor = centerY >= vh / 2 ? "bottom" : "top";
        const xPercent = horizontalAnchor === "right"
          ? ((newLeft + rect.width) / vw) * 100
          : (newLeft / vw) * 100;
        const yPercent = verticalAnchor === "bottom"
          ? ((newTop + rect.height) / vh) * 100
          : (newTop / vh) * 100;
        this.callbacks.onDragEnd?.({
          xPercent,
          yPercent,
          horizontalAnchor,
          verticalAnchor,
          viewportX: newLeft,
          viewportY: newTop,
        });
      });

      // Panel header with float and close buttons
      const header = document.createElement("div");
      header.className = "panel-header";

      const floatButton = document.createElement("button");
      floatButton.className = "panel-chrome-btn";
      floatButton.type = "button";
      floatButton.setAttribute("role", "button");
      floatButton.setAttribute("aria-label", this.floatingEnabled ? "Pin panel to page" : "Float panel");
      floatButton.innerHTML = this.floatingEnabled
        ? '<svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/><circle cx="12" cy="5" r="1" fill="currentColor" stroke="none"/></svg>'
        : '<svg viewBox="0 0 24 24"><path d="M12 2L12 10"/><path d="M4.93 10.93L12 18L19.07 10.93"/><circle cx="12" cy="19" r="2" fill="currentColor" stroke="none"/></svg>';
      floatButton.addEventListener("click", (e) => {
        e.stopPropagation();
        this.floatingEnabled = !this.floatingEnabled;
        this.setFloating(this.floatingEnabled);
        floatButton.innerHTML = this.floatingEnabled
          ? '<svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/><circle cx="12" cy="5" r="1" fill="currentColor" stroke="none"/></svg>'
          : '<svg viewBox="0 0 24 24"><path d="M12 2L12 10"/><path d="M4.93 10.93L12 18L19.07 10.93"/><circle cx="12" cy="19" r="2" fill="currentColor" stroke="none"/></svg>';
        floatButton.setAttribute("aria-label", this.floatingEnabled ? "Pin panel to page" : "Float panel");
        this.callbacks.onFloatToggle?.(this.floatingEnabled);
      });
      header.appendChild(floatButton);

      const closeButton = document.createElement("button");
      closeButton.className = "panel-chrome-btn";
      closeButton.type = "button";
      closeButton.setAttribute("role", "button");
      closeButton.setAttribute("aria-label", "Close panel");
      closeButton.innerHTML = '<svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
      closeButton.addEventListener("click", (e) => {
        e.stopPropagation();
        this.callbacks.onClose?.();
      });
      header.appendChild(closeButton);

      section.appendChild(header);

      const title = document.createElement("div");
      title.className = "title";
      section.appendChild(title);

      const body = document.createElement("div");
      body.className = "body";
      section.appendChild(body);

      const source = document.createElement("div");
      source.className = "source";
      section.appendChild(source);

      const resizeGrip = document.createElement("button");
      resizeGrip.className = "panel-resize-grip";
      resizeGrip.type = "button";
      resizeGrip.setAttribute("aria-label", "Resize panel");
      section.appendChild(resizeGrip);
      this.attachResizeGrip(entry, resizeGrip);

      root.appendChild(section);

      // Attach drag handler to the title area (drag handle)
      this.attachDragHandler(entry, title);

      return {
        mode,
        title,
        body,
        source,
        compactLabel: null,
        resizeGrip,
        floatButton,
        closeButton,
      };
    }

    const button = document.createElement("button");
    button.className = "compact shell";
    button.type = "button";
    button.setAttribute("aria-label", "Open MySpace Assistant");
    const label = document.createElement("span");
    label.textContent = "MySpace Assist";
    button.appendChild(label);
    root.appendChild(button);

    return {
      mode,
      title: null,
      body: null,
      source: null,
      compactLabel: label,
      resizeGrip: null,
      floatButton: null,
      closeButton: null,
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
    showSourceBadge: boolean,
  ): void {
    if (mode === "compact") {
      if (domRefs.compactLabel && domRefs.compactLabel.textContent !== "MySpace Assist") {
        domRefs.compactLabel.textContent = "MySpace Assist";
      }
      return;
    }

    const title = content?.title ?? "MySpace Assistant";
    const body = content?.body ?? "Whitespace reserved for assistive content.";
    const source =
      showSourceBadge && content
        ? `Source: ${content.sourceLabel ?? content.source}`
        : "";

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
    this.ensureDebugHost();

    if (!this.debugHost || !this.debugShadowRootNode) {
      return;
    }

    if (!enabled) {
      this.debugHost.style.display = "none";
      this.debugShadowRootNode.innerHTML = "";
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
    showSourceBadge: boolean,
    theme: PanelTheme,
  ): void {
    const activeIds = new Set<string>();
    const pageBackground = resolvedPageBackgroundColor();
    const pageTextColor = resolvedPageTextColor();
    const backgroundColorCache = new WeakMap<Element, string | null>();

    for (const placement of placements) {
      const entry = this.ensurePanelHost(placement.id);
      activeIds.add(placement.id);

      const sampleKey = [
        Math.round((placement.panelX - window.scrollX) / 10),
        Math.round((placement.panelY - window.scrollY) / 10),
        Math.round(placement.panelWidth / 12),
        Math.round(placement.panelHeight / 12),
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

      const tokens = resolveThemeTokens(
        theme,
        pageBackground,
        pageTextColor,
        matchedBackground,
      );

      const hostStyle = entry.host.style;
      this.setInlineStyleValue(hostStyle, "display", "block");

      if (this.floatingEnabled && placement.id === "primary") {
        // Fixed positioning: use viewport coordinates
        const viewportX = placement.panelX - window.scrollX;
        const viewportY = placement.panelY - window.scrollY;
        hostStyle.position = "fixed";
        this.setInlineStyleValue(hostStyle, "left", `${Math.round(viewportX)}px`);
        this.setInlineStyleValue(hostStyle, "top", `${Math.round(viewportY)}px`);
      } else {
        hostStyle.position = "absolute";
        this.setInlineStyleValue(hostStyle, "left", `${Math.round(placement.panelX)}px`);
        this.setInlineStyleValue(hostStyle, "top", `${Math.round(placement.panelY)}px`);
      }

      this.setInlineStyleValue(hostStyle, "width", `${Math.round(placement.panelWidth)}px`);
      this.setInlineStyleValue(hostStyle, "height", `${Math.round(placement.panelHeight)}px`);
      this.setStyleValue(hostStyle, "--myspace-panel-bg", tokens.background);
      this.setStyleValue(hostStyle, "--myspace-panel-border", tokens.border);
      this.setStyleValue(hostStyle, "--myspace-panel-shadow", tokens.shadow);
      this.setStyleValue(hostStyle, "--myspace-panel-title", tokens.titleColor);
      this.setStyleValue(hostStyle, "--myspace-panel-text", tokens.textColor);

      const domRefs = this.ensurePanelDom(entry, placement.mode);
      this.renderPanelContent(domRefs, placement.mode, content, showSourceBadge);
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
      showSourceBadge?: boolean;
      theme?: PanelTheme;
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
      options?.showSourceBadge ?? true,
      options?.theme ?? "matched",
    );
  }

  renderAds(
    decision: PlacementDecision,
    ads: AdCreative[],
    activeIndex: number,
    options?: {
      placements?: PanelPlacement[];
      theme?: PanelTheme;
      onNext?: () => void;
      onPrev?: () => void;
      onDotClick?: (index: number) => void;
      onPause?: () => void;
      onResume?: () => void;
    },
  ): void {
    const placements = options?.placements ?? this.placementFromDecision(decision);

    if (placements.length === 0 || ads.length === 0) {
      this.clearPanels();
      return;
    }

    const theme = options?.theme ?? "matched";
    const pageBackground = resolvedPageBackgroundColor();
    const pageTextColor = resolvedPageTextColor();
    const backgroundColorCache = new WeakMap<Element, string | null>();
    const activeIds = new Set<string>();

    for (const placement of placements) {
      const entry = this.ensurePanelHost(placement.id);
      activeIds.add(placement.id);

      const sampleKey = [
        Math.round((placement.panelX - window.scrollX) / 10),
        Math.round((placement.panelY - window.scrollY) / 10),
        Math.round(placement.panelWidth / 12),
        Math.round(placement.panelHeight / 12),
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

      const tokens = resolveThemeTokens(
        theme,
        pageBackground,
        pageTextColor,
        matchedBackground,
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

      // Build ad carousel DOM
      const shadow = entry.shadowRootNode;
      shadow.textContent = "";

      const styleNode = document.createElement("style");
      styleNode.textContent = styles();
      shadow.appendChild(styleNode);

      const root = document.createElement("div");
      root.className = PANEL_ROOT_CLASS;
      shadow.appendChild(root);

      const shell = document.createElement("section");
      shell.className = "panel shell";
      shell.setAttribute("role", "complementary");
      shell.setAttribute("aria-label", "Ad carousel");
      root.appendChild(shell);

      const panelWidth = placement.panelWidth;
      const panelHeight = placement.panelHeight;
      const panelArea = panelWidth * panelHeight;
      const isTextOnly = panelArea < AD_IMAGE_MIN_PANEL_AREA || panelWidth < 240;
      const isWide = panelWidth > 2 * panelHeight;

      const carousel = document.createElement("div");
      carousel.className = "ad-carousel";
      shell.appendChild(carousel);

      if (options?.onPause) {
        const pauseHandler = options.onPause;
        carousel.addEventListener("mouseenter", () => {
          pauseHandler();
        });
      }
      if (options?.onResume) {
        const resumeHandler = options.onResume;
        carousel.addEventListener("mouseleave", () => {
          resumeHandler();
        });
      }

      for (let i = 0; i < ads.length; i++) {
        const ad = ads[i];
        const slide = document.createElement("div");
        const layoutClasses = ["ad-slide"];
        if (i === activeIndex) {
          layoutClasses.push("active");
        }
        if (isTextOnly) {
          layoutClasses.push("layout-text-only");
        } else if (isWide) {
          layoutClasses.push("layout-wide");
        }
        slide.className = layoutClasses.join(" ");

        if (ad.imageUrl && !isTextOnly) {
          const img = document.createElement("img");
          img.className = "ad-image";
          img.src = ad.imageUrl;
          img.alt = ad.headline;
          slide.appendChild(img);
        }

        const textContainer = isWide && !isTextOnly
          ? document.createElement("div")
          : slide;

        if (isWide && !isTextOnly && textContainer !== slide) {
          (textContainer as HTMLElement).className = "ad-text";
          slide.appendChild(textContainer);
        }

        const headline = document.createElement("div");
        headline.className = "ad-headline";
        headline.textContent = ad.headline;
        textContainer.appendChild(headline);

        const body = document.createElement("div");
        body.className = "ad-body";
        body.textContent = ad.body;
        textContainer.appendChild(body);

        const attribution = document.createElement("div");
        attribution.className = "ad-attribution";

        const adLabel = document.createElement("span");
        adLabel.textContent = `Ad \u00B7 ${ad.advertiser}`;
        attribution.appendChild(adLabel);

        const cta = document.createElement("a");
        cta.className = "ad-cta";
        cta.textContent = "Learn more";
        cta.href = ad.clickUrl;
        cta.target = "_blank";
        cta.rel = "noopener noreferrer";
        attribution.appendChild(cta);

        textContainer.appendChild(attribution);

        slide.addEventListener("click", (e) => {
          if ((e.target as HTMLElement).closest(".ad-cta")) {
            return;
          }
          window.open(ad.clickUrl, "_blank", "noopener,noreferrer");
        });

        if (ad.impressionTrackingUrl && i === activeIndex) {
          const pixel = document.createElement("img");
          pixel.src = ad.impressionTrackingUrl;
          pixel.width = 1;
          pixel.height = 1;
          pixel.style.position = "absolute";
          pixel.style.opacity = "0";
          pixel.style.pointerEvents = "none";
          pixel.alt = "";
          slide.appendChild(pixel);
        }

        carousel.appendChild(slide);
      }

      // Carousel controls
      const controls = document.createElement("div");
      controls.className = "carousel-controls";

      const prevBtn = document.createElement("button");
      prevBtn.className = "carousel-prev";
      prevBtn.type = "button";
      prevBtn.setAttribute("aria-label", "Previous ad");
      prevBtn.textContent = "\u2039";
      if (options?.onPrev) {
        const prevHandler = options.onPrev;
        prevBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          prevHandler();
        });
      }
      controls.appendChild(prevBtn);

      const dots = document.createElement("div");
      dots.className = "carousel-dots";
      for (let i = 0; i < ads.length; i++) {
        const dot = document.createElement("button");
        dot.className = i === activeIndex ? "dot active" : "dot";
        dot.type = "button";
        dot.setAttribute("aria-label", `Go to ad ${i + 1}`);
        if (options?.onDotClick) {
          const dotHandler = options.onDotClick;
          const dotIndex = i;
          dot.addEventListener("click", (e) => {
            e.stopPropagation();
            dotHandler(dotIndex);
          });
        }
        dots.appendChild(dot);
      }
      controls.appendChild(dots);

      const nextBtn = document.createElement("button");
      nextBtn.className = "carousel-next";
      nextBtn.type = "button";
      nextBtn.setAttribute("aria-label", "Next ad");
      nextBtn.textContent = "\u203A";
      if (options?.onNext) {
        const nextHandler = options.onNext;
        nextBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          nextHandler();
        });
      }
      controls.appendChild(nextBtn);

      carousel.appendChild(controls);

      // Reset domRefs since we replaced the shadow DOM content
      entry.domRefs = null;
    }

    for (const panelId of [...this.panelHosts.keys()]) {
      if (!activeIds.has(panelId)) {
        this.removePanelHost(panelId);
      }
    }
  }

  destroy(): void {
    this.dragHandler?.destroy();
    this.dragHandler = null;
    this.clearPanels();

    if (this.debugHost && this.debugHost.parentElement) {
      this.debugHost.parentElement.removeChild(this.debugHost);
    }

    this.debugHost = null;
    this.debugShadowRootNode = null;
  }
}
