/**
 * Effects that belong to the finished picture: they run last, on the cropped and rotated frame, so
 * a vignette follows the crop. Both work from positions relative to the frame, so a small preview
 * and a full-size export look the same.
 */

/** Grain cells along the longer side of the picture. */
const GRAIN_CELLS = 1600;

const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** A repeatable value from -1 to 1 for a grain cell, so grain doesn't crawl while editing. */
function noise(x: number, y: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 0x7fffffff - 1;
}

/**
 * Changes RGBA pixels in place. `vignette` is -100 (dark edges) to 100 (light edges); `grain` is 0
 * to 100. Alpha is left alone.
 */
export function applyEffects(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  vignette: number,
  grain: number,
): void {
  if (!vignette && !grain) return;
  const v = (vignette / 100) * 0.85;
  const cell = Math.max(width, height) / GRAIN_CELLS;
  // In a preview a cell is smaller than a pixel. Scaling the strength down matches how the full
  // grain would average out when shown that small.
  const strength = (grain / 100) * 48 * Math.min(1, cell);
  const step = Math.max(1, cell);
  const rx = width / 2;
  const ry = height / 2;

  let i = 0;
  for (let y = 0; y < height; y++) {
    const dy = (y + 0.5 - ry) / ry;
    for (let x = 0; x < width; x++, i += 4) {
      let r = data[i]!;
      let g = data[i + 1]!;
      let b = data[i + 2]!;
      if (v) {
        const dx = (x + 0.5 - rx) / rx;
        // 0 at the centre, 1 in the corners; the middle third is untouched.
        const d = Math.sqrt((dx * dx + dy * dy) / 2);
        const m = smoothstep(Math.min(1, Math.max(0, (d - 0.35) / 0.65))) * v;
        if (m < 0) {
          r *= 1 + m;
          g *= 1 + m;
          b *= 1 + m;
        } else {
          r += (255 - r) * m;
          g += (255 - g) * m;
          b += (255 - b) * m;
        }
      }
      if (strength) {
        // Strongest in the midtones, weaker in deep shadows and bright highlights.
        const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        const n =
          noise(Math.floor(x / step), Math.floor(y / step)) *
          strength *
          (0.35 + 2.6 * luma * (1 - luma));
        r += n;
        g += n;
        b += n;
      }
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
    }
  }
}
