import { describe, expect, it } from "vitest";
import { applyEffects } from "./effects";

const grey = (w: number, h: number, value = 128) => {
  const data = new Uint8ClampedArray(w * h * 4).fill(value);
  for (let i = 3; i < data.length; i += 4) data[i] = 200;
  return data;
};
const at = (d: Uint8ClampedArray, w: number, x: number, y: number) => d[(y * w + x) * 4]!;
const spread = (d: Uint8ClampedArray) => {
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += Math.abs(d[i]! - 128);
  return sum / (d.length / 4);
};

describe("applyEffects", () => {
  it("does nothing at zero", () => {
    const d = grey(20, 10);
    applyEffects(d, 20, 10, 0, 0);
    expect(d).toEqual(grey(20, 10));
  });

  it("darkens or lightens the corners and leaves the centre and alpha alone", () => {
    for (const amount of [-80, 80]) {
      const d = grey(101, 61);
      applyEffects(d, 101, 61, amount, 0);
      expect(at(d, 101, 50, 30)).toBe(128);
      expect(Math.sign(at(d, 101, 0, 0) - 128)).toBe(Math.sign(amount));
      expect(at(d, 101, 0, 0)).toBe(at(d, 101, 100, 60));
      expect(d[3]).toBe(200);
    }
  });

  it("gives the same grain every time, without tinting", () => {
    const a = grey(64, 64);
    const b = grey(64, 64);
    applyEffects(a, 64, 64, 0, 60);
    applyEffects(b, 64, 64, 0, 60);
    expect(a).toEqual(b);
    expect(a[0]).toBe(a[1]);
    expect(a[1]).toBe(a[2]);
  });

  it("is finer and fainter in a small preview than at full size", () => {
    const small = grey(400, 20);
    const full = grey(3200, 20);
    applyEffects(small, 400, 20, 0, 100);
    applyEffects(full, 3200, 20, 0, 100);
    expect(spread(small)).toBeGreaterThan(0);
    expect(spread(small)).toBeLessThan(spread(full) / 2);
  });
});
