import { colorChannelDistance, nonTransparentColor } from "../shared/color";
import type { CardStyle, PageStyleProfile, PageTypography, Rect } from "../shared/types";
import type { BoxStyleSample, ContentMap } from "./content-map";

const SAME_SURFACE_TOLERANCE = 6;
const TYPOGRAPHY_FULL_EVIDENCE_ELEMENTS = 2;
const SURFACE_SAMPLE_FRACTIONS = [0.12, 0.37, 0.63, 0.88];

function styleSignature(sample: BoxStyleSample): string {
  const border =
    sample.borderWidth > 0
      ? `${Math.round(sample.borderWidth)} ${sample.borderStyle} ${sample.borderColor}`
      : "none";
  return [
    Math.round(sample.radius),
    border,
    sample.boxShadow,
    sample.background ?? "none",
  ].join("|");
}

function median(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function deriveCardStyle(samples: BoxStyleSample[]): { card: CardStyle | null; confidence: number } {
  if (samples.length === 0) {
    return { card: null, confidence: 0 };
  }

  const clusters = new Map<string, BoxStyleSample[]>();
  for (const sample of samples) {
    const key = styleSignature(sample);
    const cluster = clusters.get(key);
    if (cluster) {
      cluster.push(sample);
    } else {
      clusters.set(key, [sample]);
    }
  }

  let dominant: BoxStyleSample[] = [];
  let dominantArea = 0;
  for (const cluster of clusters.values()) {
    const area = cluster.reduce((sum, sample) => sum + sample.rect.width * sample.rect.height, 0);
    if (cluster.length > dominant.length || (cluster.length === dominant.length && area > dominantArea)) {
      dominant = cluster;
      dominantArea = area;
    }
  }

  // One or two look-alike boxes are coincidence, not a page convention.
  if (dominant.length < 2) {
    return { card: null, confidence: 0 };
  }

  const countFactor = Math.min(1, (dominant.length - 1) / 3);
  const purity = dominant.length / samples.length;
  const confidence = countFactor * (0.6 + 0.4 * purity);
  const first = dominant[0];
  const surfaces = new Map<string, number>();
  for (const sample of dominant) {
    if (sample.surface) {
      surfaces.set(sample.surface, (surfaces.get(sample.surface) ?? 0) + 1);
    }
  }
  const surface = [...surfaces.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  return {
    card: {
      radius: first.radius,
      borderWidth: first.borderWidth,
      borderStyle: first.borderStyle,
      borderColor: first.borderColor,
      boxShadow: first.boxShadow,
      background: first.background,
      surface,
      paddingX: median(dominant.map((sample) => sample.paddingX)),
      paddingY: median(dominant.map((sample) => sample.paddingY)),
      count: dominant.length,
    },
    confidence,
  };
}

function deriveTypography(map: ContentMap): { typography: PageTypography | null; confidence: number } {
  interface FamilyEvidence {
    weight: number;
    elements: number;
    styles: Map<string, { typography: PageTypography; weight: number }>;
  }
  const families = new Map<string, FamilyEvidence>();
  let totalWeight = 0;

  for (const sample of map.textStyles) {
    if (!sample.fontFamily || sample.fontSize <= 0 || !nonTransparentColor(sample.color)) {
      continue;
    }
    let family = families.get(sample.fontFamily);
    if (!family) {
      family = { weight: 0, elements: 0, styles: new Map() };
      families.set(sample.fontFamily, family);
    }
    family.weight += sample.weight;
    family.elements += 1;
    totalWeight += sample.weight;

    const textAlign: PageTypography["textAlign"] = sample.textAlign === "center" ? "center" : "start";
    const key = `${sample.fontSize}|${sample.color}|${textAlign}`;
    const style = family.styles.get(key);
    if (style) {
      style.weight += sample.weight;
    } else {
      family.styles.set(key, {
        typography: {
          fontFamily: sample.fontFamily,
          fontSize: sample.fontSize,
          color: sample.color,
          textAlign,
        },
        weight: sample.weight,
      });
    }
  }

  let dominant: FamilyEvidence | null = null;
  for (const family of families.values()) {
    if (!dominant || family.weight > dominant.weight) {
      dominant = family;
    }
  }
  if (!dominant || totalWeight === 0) {
    return { typography: null, confidence: 0 };
  }

  let body: { typography: PageTypography; weight: number } | null = null;
  for (const style of dominant.styles.values()) {
    if (!body || style.weight > body.weight) {
      body = style;
    }
  }

  // The theme is known once a few separate text blocks agree on one font family.
  const evidence = Math.min(1, dominant.elements / TYPOGRAPHY_FULL_EVIDENCE_ELEMENTS);
  const share = dominant.weight / totalWeight;
  return {
    typography: body?.typography ?? null,
    confidence: evidence * (0.5 + 0.5 * share),
  };
}

export function derivePageStyle(map: ContentMap): PageStyleProfile {
  const { card, confidence } = deriveCardStyle(map.boxStyles);
  const { typography, confidence: typographyConfidence } = deriveTypography(map);
  return { card, cardConfidence: confidence, typography, typographyConfidence };
}

export interface SurfaceReading {
  /** Dominant background color under the rect, or null when it could not be sampled. */
  color: string | null;
  /** Share (0..1) of samples that agree with the dominant color; images never agree. */
  uniformity: number;
}

function isInjectedNode(element: Element): boolean {
  return Boolean(
    element.closest("[data-myspace-assistant]") ||
      element.closest("[data-myspace-assistant-debug]"),
  );
}

function surfaceAtPoint(doc: Document, x: number, y: number, canvas: string): string | null {
  const view = doc.defaultView ?? window;
  const stack = doc.elementsFromPoint(x, y);
  for (const element of stack) {
    if (isInjectedNode(element)) {
      continue;
    }
    const style = view.getComputedStyle(element);
    const image = (style.backgroundImage ?? "").trim();
    if (image && image !== "none") {
      return null;
    }
    const color = nonTransparentColor(style.backgroundColor);
    if (color) {
      return color;
    }
  }
  return canvas;
}

/**
 * Samples the backgrounds a box at `rect` would sit on. A box on a photo, gradient, or across
 * two differently colored regions cannot blend in, whatever its own styling.
 */
export function analyzeSurface(rect: Rect, doc: Document = document): SurfaceReading {
  if (typeof doc.elementsFromPoint !== "function") {
    return { color: null, uniformity: 1 };
  }

  const view = doc.defaultView ?? window;
  const canvas =
    (doc.body && nonTransparentColor(view.getComputedStyle(doc.body).backgroundColor)) ??
    nonTransparentColor(view.getComputedStyle(doc.documentElement).backgroundColor) ??
    "rgb(255, 255, 255)";

  const samples: Array<string | null> = [];
  for (const yFraction of SURFACE_SAMPLE_FRACTIONS) {
    for (const xFraction of SURFACE_SAMPLE_FRACTIONS) {
      const x = Math.round(rect.x + rect.width * xFraction);
      const y = Math.round(rect.y + rect.height * yFraction);
      if (x < 0 || y < 0 || x >= view.innerWidth || y >= view.innerHeight) {
        continue;
      }
      samples.push(surfaceAtPoint(doc, x, y, canvas));
    }
  }

  if (samples.length === 0) {
    return { color: null, uniformity: 0 };
  }

  let bestColor: string | null = null;
  let bestCount = 0;
  for (const candidate of samples) {
    if (!candidate) {
      continue;
    }
    const count = samples.filter(
      (sample) => sample !== null && colorChannelDistance(sample, candidate) <= SAME_SURFACE_TOLERANCE,
    ).length;
    if (count > bestCount) {
      bestCount = count;
      bestColor = candidate;
    }
  }

  return { color: bestColor, uniformity: bestCount / samples.length };
}

export function isSameSurface(a: string | null, b: string | null): boolean {
  return Boolean(a && b && colorChannelDistance(a, b) <= SAME_SURFACE_TOLERANCE);
}
