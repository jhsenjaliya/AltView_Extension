export type RgbTriplet = [number, number, number];

export function isTransparentColor(color: string | null | undefined): boolean {
  const value = (color ?? "").trim().toLowerCase();
  if (!value || value === "transparent" || value === "rgba(0, 0, 0, 0)") {
    return true;
  }
  const alphaMatch = value.match(/^rgba\([^)]*[,/]\s*([\d.]+)\s*\)$/);
  return Boolean(alphaMatch && Number.parseFloat(alphaMatch[1]) === 0);
}

export function nonTransparentColor(color: string | null | undefined): string | null {
  return isTransparentColor(color) ? null : (color ?? "").trim();
}

export function parseRgbTriplet(color: string): RgbTriplet | null {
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

export function relativeLuminance(color: string): number | null {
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

/** WCAG contrast ratio between two opaque colors, or null when either cannot be parsed. */
export function contrastRatio(foreground: string, background: string): number | null {
  const fg = relativeLuminance(foreground);
  const bg = relativeLuminance(background);
  if (fg === null || bg === null) {
    return null;
  }
  const lighter = Math.max(fg, bg);
  const darker = Math.min(fg, bg);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Largest per-channel difference; small values mean the colors read as the same surface. */
export function colorChannelDistance(a: string, b: string): number {
  const left = parseRgbTriplet(a);
  const right = parseRgbTriplet(b);
  if (!left || !right) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(
    Math.abs(left[0] - right[0]),
    Math.abs(left[1] - right[1]),
    Math.abs(left[2] - right[2]),
  );
}
