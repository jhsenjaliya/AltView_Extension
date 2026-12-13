/**
 * Colour math for the sepia theme. The theme tints the page with a CSS filter, and the page's images
 * and video get the opposite colour matrix so they keep their own colours. A tint that darkens
 * cannot be undone exactly for the very brightest or most saturated pixels (pure white keeps a
 * 2% lower blue); typical photo colours come back unchanged.
 */
export const SEPIA_AMOUNT = 0.3;

export type Matrix3 = [[number, number, number], [number, number, number], [number, number, number]];

/** The matrix of CSS `sepia(amount)`, from the Filter Effects specification. */
export function sepiaMatrix(amount = SEPIA_AMOUNT): Matrix3 {
  const s = 1 - Math.min(1, Math.max(0, amount));
  return [
    [0.393 + 0.607 * s, 0.769 - 0.769 * s, 0.189 - 0.189 * s],
    [0.349 - 0.349 * s, 0.686 + 0.314 * s, 0.168 - 0.168 * s],
    [0.272 - 0.272 * s, 0.534 - 0.534 * s, 0.131 + 0.869 * s],
  ];
}

export function invertMatrix(m: Matrix3): Matrix3 | null {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(determinant) < 1e-9) return null;
  const k = 1 / determinant;
  return [
    [(e * i - f * h) * k, (c * h - b * i) * k, (b * f - c * e) * k],
    [(f * g - d * i) * k, (a * i - c * g) * k, (c * d - a * f) * k],
    [(d * h - e * g) * k, (b * g - a * h) * k, (a * e - b * d) * k],
  ];
}

export function multiplyMatrix(x: Matrix3, y: Matrix3): Matrix3 {
  return x.map((row) => [0, 1, 2].map((column) => row[0] * y[0][column] + row[1] * y[1][column] + row[2] * y[2][column])) as Matrix3;
}

/** `values` of an SVG feColorMatrix that undoes the sepia theme. */
export function sepiaCounterValues(): string {
  const inverse = invertMatrix(sepiaMatrix())!;
  return inverse.map((row) => row.map((value) => value.toFixed(5)).join(" ") + " 0 0").join(" ") + " 0 0 0 1 0";
}

export const SEPIA_COUNTER_ID = "altview-unsepia";

export function sepiaCounterSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true" focusable="false" ` +
    `style="position:absolute;width:0;height:0;pointer-events:none"><filter id="${SEPIA_COUNTER_ID}" ` +
    `color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${sepiaCounterValues()}"/></filter></svg>`;
}
