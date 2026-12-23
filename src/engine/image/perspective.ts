/**
 * Keystone correction, applied to the finished (cropped, rotated) frame. The output shows a
 * four-sided region inside that frame, stretched back to a rectangle, so no empty area can appear.
 * All coordinates run 0 to 1 across the frame.
 */
export type Perspective = { vertical: number; horizontal: number };
type Point = { x: number; y: number };
type Matrix = readonly [number, number, number, number, number, number, number, number];

/** Share of a side trimmed from each end of an edge at full strength. */
const MAX_INSET = 0.15;

export const hasPerspective = (p: Perspective) => p.vertical !== 0 || p.horizontal !== 0;

/** The map from an output point to the point of the frame shown there. */
function matrix({ vertical, horizontal }: Perspective): Matrix {
  const k = (n: number) => (Math.min(100, Math.max(0, n)) / 100) * MAX_INSET;
  const [top, bottom, left, right] = [k(vertical), k(-vertical), k(horizontal), k(-horizontal)];
  // Corners, clockwise from the top left.
  const x = [top, 1 - top, 1 - bottom, bottom] as const;
  const y = [left, right, 1 - right, 1 - left] as const;
  const dx1 = x[1] - x[2];
  const dx2 = x[3] - x[2];
  const dx3 = x[0] - x[1] + x[2] - x[3];
  const dy1 = y[1] - y[2];
  const dy2 = y[3] - y[2];
  const dy3 = y[0] - y[1] + y[2] - y[3];
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / det;
  const h = (dx1 * dy3 - dx3 * dy1) / det;
  return [
    x[1] - x[0] + g * x[1],
    x[3] - x[0] + h * x[3],
    x[0],
    y[1] - y[0] + g * y[1],
    y[3] - y[0] + h * y[3],
    y[0],
    g,
    h,
  ];
}

/** Where the point shown at `p` in the output comes from in the uncorrected frame. */
export function unwarpPoint(p: Point, amounts: Perspective): Point {
  const [a, b, c, d, e, f, g, h] = matrix(amounts);
  const w = g * p.x + h * p.y + 1;
  return { x: (a * p.x + b * p.y + c) / w, y: (d * p.x + e * p.y + f) / w };
}

/** Where a point of the uncorrected frame ends up in the output (may fall outside it). */
export function warpPoint(p: Point, amounts: Perspective): Point {
  const [a, b, c, d, e, f, g, h] = matrix(amounts);
  // The inverse of the matrix above, up to a common factor that the division removes.
  const w = (d * h - e * g) * p.x + (b * g - a * h) * p.y + (a * e - b * d);
  return {
    x: ((e - f * h) * p.x + (c * h - b) * p.y + (b * f - c * e)) / w,
    y: ((f * g - d) * p.x + (a - c * g) * p.y + (c * d - a * f)) / w,
  };
}

/** Warps RGBA pixels into a new array of the same size, blending the four nearest pixels. */
export function warpPixels(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  amounts: Perspective,
): Uint8ClampedArray {
  const [a, b, c, d, e, f, g, h] = matrix(amounts);
  const out = new Uint8ClampedArray(src.length);
  let o = 0;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++, o += 4) {
      const u = (x + 0.5) / width;
      const w = g * u + h * v + 1;
      const sx = Math.min(width - 1, Math.max(0, ((a * u + b * v + c) / w) * width - 0.5));
      const sy = Math.min(height - 1, Math.max(0, ((d * u + e * v + f) / w) * height - 0.5));
      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;
      const i = (y0 * width + x0) * 4;
      const right = x0 < width - 1 ? 4 : 0;
      const down = y0 < height - 1 ? width * 4 : 0;
      for (let ch = 0; ch < 4; ch++) {
        const above = src[i + ch]! * (1 - fx) + src[i + right + ch]! * fx;
        const below = src[i + down + ch]! * (1 - fx) + src[i + down + right + ch]! * fx;
        out[o + ch] = above * (1 - fy) + below * fy;
      }
    }
  }
  return out;
}
