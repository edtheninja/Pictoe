import { describe, expect, it } from "vitest";
import { reduceNoise } from "./denoise";
import { QUICK_ACTIONS, quickValue } from "./quickActions";

/** A grey field with a repeating speckle, `tint` adding colour noise. */
const noisy = (tint: boolean) => {
  const d = new Uint8ClampedArray(1600 * 8 * 4);
  for (let p = 0; p < 1600 * 8; p++) {
    const n = ((p * 7919) % 13) - 6;
    d.set(tint ? [128 + n * 3, 128, 128 - n * 3, 255] : [128 + n, 128 + n, 128 + n, 255], p * 4);
  }
  return d;
};
const spread = (d: Uint8ClampedArray, of: (i: number) => number) => {
  let sum = 0;
  let squares = 0;
  for (let i = 0; i < d.length; i += 4) {
    sum += of(i);
    squares += of(i) ** 2;
  }
  const n = d.length / 4;
  return Math.sqrt(squares / n - (sum / n) ** 2);
};

describe("noise reduction", () => {
  it("smooths brightness speckle", () => {
    const d = noisy(false);
    const before = spread(d, (i) => d[i]!);
    reduceNoise(d, 1600, 8, 100, 0);
    expect(spread(d, (i) => d[i]!)).toBeLessThan(before / 2);
  });

  it("evens out colour speckle", () => {
    const d = noisy(true);
    const before = spread(d, (i) => d[i]! - d[i + 2]!);
    reduceNoise(d, 1600, 8, 0, 100);
    expect(spread(d, (i) => d[i]! - d[i + 2]!)).toBeLessThan(before / 2);
  });

  it("keeps a hard edge", () => {
    const d = new Uint8ClampedArray(1600 * 8 * 4).fill(255);
    for (let p = 0; p < 1600 * 8; p++) if (p % 1600 < 800) d.set([0, 0, 0], p * 4);
    const before = d.slice();
    reduceNoise(d, 1600, 8, 100, 0);
    expect(d).toEqual(before);
  });
});

describe("quick actions", () => {
  it("starts from the current value, scales with strength and stays in range", () => {
    const open = QUICK_ACTIONS[0];
    expect(quickValue(open, 10, 0)).toBe(10);
    expect(quickValue(open, 10, 50)).toBe(30);
    expect(quickValue(open, 90, 100)).toBe(100);
  });
});
