import { boxBlur } from "./effects";

/**
 * Noise reduction, in place on RGBA pixels. `luminance` smooths grain in brightness while keeping
 * edges; `colour` evens out coloured speckles without touching brightness. Both are 0 to 100.
 */
export function reduceNoise(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  luminance: number,
  colour: number,
): void {
  if (!luminance && !colour) return;
  const n = width * height;
  const luma = new Uint8ClampedArray(n);
  const cb = new Uint8ClampedArray(n);
  const cr = new Uint8ClampedArray(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const y = 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
    luma[p] = y;
    cb[p] = 128 + (data[i + 2]! - y) / 2;
    cr[p] = 128 + (data[i]! - y) / 2;
  }
  // Noise averages away in a small preview, so both are turned down with it.
  const long = Math.max(width, height);
  const size = Math.min(1, long / 1600);
  const threshold = 4 + luminance * 0.3;
  const mix = (colour / 100) * size;
  const radius = Math.max(1, Math.round(long / 500));
  const softCb = colour ? boxBlur(cb, width, height, radius) : cb;
  const softCr = colour ? boxBlur(cr, width, height, radius) : cr;

  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p++) {
      const own = luma[p]!;
      let smooth = own;
      if (luminance) {
        // Average only the neighbours close in brightness, so edges are left alone.
        let sum = 0;
        let count = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const row = Math.min(height - 1, Math.max(0, y + dy)) * width;
          for (let dx = -2; dx <= 2; dx++) {
            const v = luma[row + Math.min(width - 1, Math.max(0, x + dx))]!;
            if (Math.abs(v - own) <= threshold) {
              sum += v;
              count++;
            }
          }
        }
        smooth = own + (sum / count - own) * Math.min(1, luminance / 50) * size;
      }
      const u = (cb[p]! + (softCb[p]! - cb[p]!) * mix - 128) * 2;
      const v = (cr[p]! + (softCr[p]! - cr[p]!) * mix - 128) * 2;
      // Rebuild from brightness and the two colour differences.
      const change = smooth - own;
      const i = p * 4;
      if (mix) {
        data[i] = smooth + v;
        data[i + 2] = smooth + u;
        data[i + 1] = (smooth - 0.2126 * (smooth + v) - 0.0722 * (smooth + u)) / 0.7152;
      } else {
        data[i] = data[i]! + change;
        data[i + 1] = data[i + 1]! + change;
        data[i + 2] = data[i + 2]! + change;
      }
    }
  }
}
