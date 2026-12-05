import { MAX_RASTER_MASK_SIDE, type RasterMask } from "@/types/editor";
import { sourceToOutput, type MaskFrame } from "./maskSpace";

/** Longest allowed `key`, so a saved or received value can't be arbitrarily large. */
const MAX_KEY_LENGTH = 96;

const isUint8Array = (v: unknown): v is Uint8Array =>
  Object.prototype.toString.call(v) === "[object Uint8Array]";

/**
 * Returns the mask when it is well formed, else null: a non-empty `key`, whole-number sizes
 * from 1 to MAX_RASTER_MASK_SIDE, and exactly width x height bytes. Used for anything that did
 * not come from this code (a saved session, a service result), so a damaged mask is refused
 * instead of being drawn wrong. The data array is kept, not copied (it is never edited).
 */
export function sanitizeRaster(raw: unknown): RasterMask | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const { key, width, height, data } = r;
  if (typeof key !== "string" || key === "" || key.length > MAX_KEY_LENGTH) return null;
  const okSide = (n: unknown): n is number =>
    typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_RASTER_MASK_SIDE;
  if (!okSide(width) || !okSide(height)) return null;
  if (!isUint8Array(data) || data.length !== width * height) return null;
  return { key, width, height, data };
}

/** The mask as white RGBA pixels whose alpha is the coverage, ready for an ImageData. */
export function rasterToRgba(raster: RasterMask): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(raster.width * raster.height * 4);
  for (let i = 0; i < raster.data.length; i++) {
    const o = i * 4;
    out[o] = 255;
    out[o + 1] = 255;
    out[o + 2] = 255;
    out[o + 3] = raster.data[i]!;
  }
  return out;
}

/**
 * The canvas transform [a, b, c, d, e, f] that draws the mask (mask pixels, origin top left)
 * into an output canvas of w x h pixels showing `frame`: crop, rotation and flip included. The
 * frame maps are affine, so the mask's three corners fix the whole transform.
 */
export function rasterTransform(
  raster: Pick<RasterMask, "width" | "height">,
  frame: MaskFrame,
  w: number,
  h: number,
): [number, number, number, number, number, number] {
  const o = sourceToOutput({ x: 0, y: 0 }, frame);
  const px = sourceToOutput({ x: 1, y: 0 }, frame);
  const py = sourceToOutput({ x: 0, y: 1 }, frame);
  return [
    ((px.x - o.x) * w) / raster.width,
    ((px.y - o.y) * h) / raster.width,
    ((py.x - o.x) * w) / raster.height,
    ((py.y - o.y) * h) / raster.height,
    o.x * w,
    o.y * h,
  ];
}

/**
 * Coverage (0-1) at a point of the source image (0-1 across its width and height), by
 * bilinear sampling of the mask's pixel centres. Outside the image there is none. This is what
 * the layer thumbnail uses, and it mirrors how the renderer stretches the mask.
 */
export function rasterCoverage(raster: RasterMask, p: { x: number; y: number }): number {
  if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return 0;
  const fx = Math.min(Math.max(p.x * raster.width - 0.5, 0), raster.width - 1);
  const fy = Math.min(Math.max(p.y * raster.height - 0.5, 0), raster.height - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(x0 + 1, raster.width - 1);
  const y1 = Math.min(y0 + 1, raster.height - 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const at = (x: number, y: number) => raster.data[y * raster.width + x]! / 255;
  const top = at(x0, y0) * (1 - tx) + at(x1, y0) * tx;
  const bottom = at(x0, y1) * (1 - tx) + at(x1, y1) * tx;
  return top * (1 - ty) + bottom * ty;
}

/** Size for a mask of a `srcW` x `srcH` image: same shape, longest side at most `maxSide`. */
export function rasterSizeFor(
  srcW: number,
  srcH: number,
  maxSide: number = MAX_RASTER_MASK_SIDE,
): { width: number; height: number } {
  const k = Math.min(1, maxSide / Math.max(srcW, srcH));
  return {
    width: Math.max(1, Math.round(srcW * k)),
    height: Math.max(1, Math.round(srcH * k)),
  };
}
