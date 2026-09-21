interface LabColor {
  lightness: number;
  a: number;
  b: number;
}

function cssRgbToLab(color: string): LabColor {
  const channels = color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  if (!channels || channels.length !== 3 || channels.some((channel) => !Number.isFinite(channel))) {
    throw new Error(`Unsupported CSS color: ${color}`);
  }

  const linear = channels.map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.04045
      ? normalized / 12.92
      : Math.pow((normalized + 0.055) / 1.055, 2.4);
  });
  const x = (linear[0] * 0.4124 + linear[1] * 0.3576 + linear[2] * 0.1805) / 0.95047;
  const y = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  const z = (linear[0] * 0.0193 + linear[1] * 0.1192 + linear[2] * 0.9505) / 1.08883;
  const pivot = (value: number): number =>
    value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116;
  const fx = pivot(x);
  const fy = pivot(y);
  const fz = pivot(z);

  return {
    lightness: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

export function ciede2000(firstCssColor: string, secondCssColor: string): number {
  const first = cssRgbToLab(firstCssColor);
  const second = cssRgbToLab(secondCssColor);
  const chroma1 = Math.hypot(first.a, first.b);
  const chroma2 = Math.hypot(second.a, second.b);
  const meanChroma = (chroma1 + chroma2) / 2;
  const meanChroma7 = Math.pow(meanChroma, 7);
  const g = 0.5 * (1 - Math.sqrt(meanChroma7 / (meanChroma7 + Math.pow(25, 7))));
  const adjustedA1 = (1 + g) * first.a;
  const adjustedA2 = (1 + g) * second.a;
  const adjustedChroma1 = Math.hypot(adjustedA1, first.b);
  const adjustedChroma2 = Math.hypot(adjustedA2, second.b);
  const hue = (a: number, b: number): number => {
    const degrees = (Math.atan2(b, a) * 180) / Math.PI;
    return degrees >= 0 ? degrees : degrees + 360;
  };
  const hue1 = hue(adjustedA1, first.b);
  const hue2 = hue(adjustedA2, second.b);
  const deltaLightness = second.lightness - first.lightness;
  const deltaChroma = adjustedChroma2 - adjustedChroma1;
  const hueDifference =
    adjustedChroma1 * adjustedChroma2 === 0
      ? 0
      : Math.abs(hue2 - hue1) <= 180
        ? hue2 - hue1
        : hue2 <= hue1
          ? hue2 - hue1 + 360
          : hue2 - hue1 - 360;
  const deltaHue =
    2 *
    Math.sqrt(adjustedChroma1 * adjustedChroma2) *
    Math.sin(((hueDifference / 2) * Math.PI) / 180);
  const meanLightness = (first.lightness + second.lightness) / 2;
  const adjustedMeanChroma = (adjustedChroma1 + adjustedChroma2) / 2;
  const meanHue =
    adjustedChroma1 * adjustedChroma2 === 0
      ? hue1 + hue2
      : Math.abs(hue1 - hue2) <= 180
        ? (hue1 + hue2) / 2
        : hue1 + hue2 < 360
          ? (hue1 + hue2 + 360) / 2
          : (hue1 + hue2 - 360) / 2;
  const t =
    1 -
    0.17 * Math.cos(((meanHue - 30) * Math.PI) / 180) +
    0.24 * Math.cos((2 * meanHue * Math.PI) / 180) +
    0.32 * Math.cos(((3 * meanHue + 6) * Math.PI) / 180) -
    0.2 * Math.cos(((4 * meanHue - 63) * Math.PI) / 180);
  const deltaTheta = 30 * Math.exp(-Math.pow((meanHue - 275) / 25, 2));
  const chromaPower7 = Math.pow(adjustedMeanChroma, 7);
  const rotation =
    -2 *
    Math.sqrt(chromaPower7 / (chromaPower7 + Math.pow(25, 7))) *
    Math.sin((2 * deltaTheta * Math.PI) / 180);
  const lightnessScale =
    1 +
    (0.015 * Math.pow(meanLightness - 50, 2)) /
      Math.sqrt(20 + Math.pow(meanLightness - 50, 2));
  const chromaScale = 1 + 0.045 * adjustedMeanChroma;
  const hueScale = 1 + 0.015 * adjustedMeanChroma * t;
  const lightnessTerm = deltaLightness / lightnessScale;
  const chromaTerm = deltaChroma / chromaScale;
  const hueTerm = deltaHue / hueScale;

  return Math.sqrt(
    lightnessTerm * lightnessTerm +
      chromaTerm * chromaTerm +
      hueTerm * hueTerm +
      rotation * chromaTerm * hueTerm,
  );
}
