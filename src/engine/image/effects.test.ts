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
<<<<<<< ours
    applyEffects(d, 20, 10, 0, 0);
=======
    applyEffects(d, 20, 10, { vignette: 0, grain: 0 });
>>>>>>> theirs
    expect(d).toEqual(grey(20, 10));
  });

  it("darkens or lightens the corners and leaves the centre and alpha alone", () => {
    for (const amount of [-80, 80]) {
      const d = grey(101, 61);
<<<<<<< ours
      applyEffects(d, 101, 61, amount, 0);
=======
      applyEffects(d, 101, 61, { vignette: amount, grain: 0 });
>>>>>>> theirs
      expect(at(d, 101, 50, 30)).toBe(128);
      expect(Math.sign(at(d, 101, 0, 0) - 128)).toBe(Math.sign(amount));
      expect(at(d, 101, 0, 0)).toBe(at(d, 101, 100, 60));
      expect(d[3]).toBe(200);
    }
  });

  it("gives the same grain every time, without tinting", () => {
    const a = grey(64, 64);
    const b = grey(64, 64);
<<<<<<< ours
    applyEffects(a, 64, 64, 0, 60);
    applyEffects(b, 64, 64, 0, 60);
=======
    applyEffects(a, 64, 64, { vignette: 0, grain: 60 });
    applyEffects(b, 64, 64, { vignette: 0, grain: 60 });
>>>>>>> theirs
    expect(a).toEqual(b);
    expect(a[0]).toBe(a[1]);
    expect(a[1]).toBe(a[2]);
  });

  it("is finer and fainter in a small preview than at full size", () => {
    const small = grey(400, 20);
    const full = grey(3200, 20);
<<<<<<< ours
    applyEffects(small, 400, 20, 0, 100);
    applyEffects(full, 3200, 20, 0, 100);
=======
    applyEffects(small, 400, 20, { vignette: 0, grain: 100 });
    applyEffects(full, 3200, 20, { vignette: 0, grain: 100 });
>>>>>>> theirs
    expect(spread(small)).toBeGreaterThan(0);
    expect(spread(small)).toBeLessThan(spread(full) / 2);
  });
});
<<<<<<< ours
=======

describe("dehaze and texture", () => {
  /** Vertical stripes, 4 px wide, of two greys. */
  const stripes = (dark: number, light: number) => {
    const d = grey(64, 32);
    for (let i = 0; i < d.length; i += 4) {
      d[i] = d[i + 1] = d[i + 2] = (i / 4) % 8 < 4 ? dark : light;
    }
    return d;
  };
  const contrast = (d: Uint8ClampedArray) => at(d, 64, 5, 5) - at(d, 64, 1, 5);

  it("dehaze widens a washed-out picture, and negative dehaze flattens it", () => {
    const clearer = stripes(150, 210);
    applyEffects(clearer, 64, 32, { dehaze: 80 });
    expect(contrast(clearer)).toBeGreaterThan(60);
    const hazier = stripes(150, 210);
    applyEffects(hazier, 64, 32, { dehaze: -80 });
    expect(contrast(hazier)).toBeLessThan(60);
    expect(hazier[3]).toBe(200);
  });

  it("dehaze leaves black alone", () => {
    const d = grey(32, 32, 0);
    applyEffects(d, 32, 32, { dehaze: 100 });
    expect(at(d, 32, 10, 10)).toBe(0);
  });

  it("texture changes fine detail both ways, and leaves flat areas alone", () => {
    // Stripes one and two pixels from the blur's centre, scaled up to full preview strength.
    const run = (amount: number) => {
      const d = grey(1600, 4);
      for (let i = 0; i < d.length; i += 4) {
        d[i] = d[i + 1] = d[i + 2] = (i / 4) % 8 < 4 ? 120 : 140;
      }
      applyEffects(d, 1600, 4, { texture: amount });
      return at(d, 1600, 804, 1) - at(d, 1600, 803, 1);
    };
    expect(Math.abs(run(80))).toBeGreaterThan(20);
    expect(Math.abs(run(-80))).toBeLessThan(20);
    const flat = grey(64, 32);
    applyEffects(flat, 64, 32, { texture: 100 });
    expect(flat).toEqual(grey(64, 32));
  });
});
>>>>>>> theirs
