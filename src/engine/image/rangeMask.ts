import type { RangeMaskShape } from "@/types/editor";

/** Fully selected inside [-inside, inside] of the centre, fading to nothing over `fade`. */
const ramp = (distance: number, inside: number, fade: number) =>
  distance <= inside ? 1 : distance >= inside + fade ? 0 : 1 - (distance - inside) / fade;

/** How strongly a pixel of this colour is selected, 0 to 1. */
export function rangeCoverage(shape: RangeMaskShape, r: number, g: number, b: number): number {
  const fade = Math.max(0.01, shape.feather);
  if (shape.kind === "luminance") {
    const luma = ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255) * 100;
    const distance = luma < shape.low ? shape.low - luma : luma - shape.high;
    return ramp(Math.max(0, distance), 0, fade / 2);
  }
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (!chroma) return 0;
  const sextant =
    max === r ? (g - b) / chroma : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  const away = Math.abs(((((sextant * 60 - shape.hue) % 360) + 540) % 360) - 180);
  // Near-greys have no real colour, so they are left out.
  return ramp(away, shape.width / 2, fade * 0.6) * Math.min(1, chroma / max / 0.25);
}

/** Writes each pixel's coverage into the alpha channel of a mask of the same size. */
export function paintRangeMask(
  shape: RangeMaskShape,
  picture: Uint8ClampedArray,
  mask: Uint8ClampedArray,
): void {
  for (let i = 0; i < picture.length; i += 4) {
    mask[i] = mask[i + 1] = mask[i + 2] = 255;
    mask[i + 3] = 255 * rangeCoverage(shape, picture[i]!, picture[i + 1]!, picture[i + 2]!);
  }
}

export const isRangeShape = (shape: { kind: string }): shape is RangeMaskShape =>
  shape.kind === "luminance" || shape.kind === "color";
