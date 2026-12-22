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

<<<<<<< ours
/**
 * Changes RGBA pixels in place. `vignette` is -100 (dark edges) to 100 (light edges); `grain` is 0
 * to 100. Alpha is left alone.
=======
/** Average of each pixel's neighbourhood, one row pass then one column pass. */
function boxBlur(src: Uint8ClampedArray, width: number, height: number, radius: number) {
  const pass = (
    from: Uint8ClampedArray,
    lines: number,
    length: number,
    next: number,
    step: number,
  ) => {
    const out = new Uint8ClampedArray(from.length);
    const size = radius * 2 + 1;
    for (let line = 0; line < lines; line++) {
      const start = line * next;
      const at = (i: number) => from[start + Math.min(length - 1, Math.max(0, i)) * step]!;
      let sum = 0;
      for (let i = -radius; i <= radius; i++) sum += at(i);
      for (let i = 0; i < length; i++) {
        out[start + i * step] = sum / size;
        sum += at(i + radius + 1) - at(i - radius);
      }
    }
    return out;
  };
  return pass(pass(src, height, width, width, 1), width, height, 1, width);
}

/**
 * Removes (positive) or adds (negative) haze. Haze lifts even the darkest colour channel, so the
 * smoothed darkest channel says how much veil to take off. It never takes more than a pixel has.
 */
function dehazePixels(data: Uint8ClampedArray, width: number, height: number, amount: number) {
  const darkest = new Uint8ClampedArray(width * height);
  const counts = new Array<number>(256).fill(0);
  for (let p = 0, i = 0; p < darkest.length; p++, i += 4) {
    darkest[p] = Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
    counts[darkest[p]!]!++;
  }
  // The colour of the haze: near the brightest of the darkest channel, but never dim.
  let air = 255;
  for (let seen = 0; air > 160; air--) {
    seen += counts[air]!;
    if (seen > darkest.length * 0.01) break;
  }
  const k = amount / 100;
  const veil =
    k > 0 ? boxBlur(darkest, width, height, Math.round(Math.max(width, height) / 40)) : null;
  for (let p = 0, i = 0; p < darkest.length; p++, i += 4) {
    if (veil) {
      const haze = Math.min(veil[p]!, darkest[p]!, air);
      const clear = Math.max(0.3, 1 - (0.8 * k * haze) / air);
      for (let c = i; c < i + 3; c++) data[c] = (data[c]! - air) / clear + air;
    } else {
      for (let c = i; c < i + 3; c++) data[c] = data[c]! + (air - data[c]!) * -k * 0.5;
    }
  }
}

/** Boosts (positive) or smooths (negative) fine detail, using brightness only so colours hold. */
function texturePixels(data: Uint8ClampedArray, width: number, height: number, amount: number) {
  const long = Math.max(width, height);
  const luma = new Uint8ClampedArray(width * height);
  for (let p = 0, i = 0; p < luma.length; p++, i += 4) {
    luma[p] = 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
  }
  const soft = boxBlur(luma, width, height, Math.max(1, Math.round(long / 800)));
  // Fine detail is lost in a small preview, so the effect is turned down with it.
  const k = (amount / 100) * (amount > 0 ? 1.5 : 0.8) * Math.min(1, long / GRAIN_CELLS);
  for (let p = 0, i = 0; p < luma.length; p++, i += 4) {
    const detail = luma[p]! - soft[p]!;
    // Small differences are texture; large ones are edges, which would get halos.
    const change = k * detail * Math.max(0, 1 - Math.abs(detail) / 64);
    for (let c = i; c < i + 3; c++) data[c] = data[c]! + change;
  }
}

export type EffectAmounts = {
  dehaze?: number;
  texture?: number;
  vignette?: number;
  grain?: number;
};

/**
 * Changes RGBA pixels in place. `grain` is 0 to 100, the others -100 to 100 (a negative vignette
 * darkens the edges). Alpha is left alone.
>>>>>>> theirs
 */
export function applyEffects(
  data: Uint8ClampedArray,
  width: number,
  height: number,
<<<<<<< ours
  vignette: number,
  grain: number,
): void {
=======
  { dehaze = 0, texture = 0, vignette = 0, grain = 0 }: EffectAmounts,
): void {
  if (dehaze) dehazePixels(data, width, height, dehaze);
  if (texture) texturePixels(data, width, height, texture);
>>>>>>> theirs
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
