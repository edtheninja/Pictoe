import { describe, expect, it } from "vitest";
import { autoTone, type AutoTone } from "./autoTone";
import { computeHistogram, percentile } from "./histogram";

/** A stand-in engine: a grey ramp that exposure, whites and blacks shift. */
const ramp = (from: number, to: number) => (t: AutoTone) => {
  const data = new Uint8ClampedArray(400 * 4);
  for (let p = 0; p < 400; p++) {
    const at = p / 399;
    const v = from + (to - from) * at + t.exposure + t.whites * at + t.blacks * (1 - at);
    data.set([v, v, v, 255], p * 4);
  }
  return computeHistogram(data);
};

describe("histogram", () => {
  it("counts clipped shadows and highlights, ignoring transparent pixels", () => {
    const h = computeHistogram(
      new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 128, 128, 128, 0]),
    );
    expect(h).toMatchObject({ total: 2, shadows: 0.5, highlights: 0.5 });
  });
});

describe("autoTone", () => {
  it("brightens a dark photo and opens up its range", () => {
    const measure = ramp(10, 90);
    const tone = autoTone(measure);
    expect(tone.exposure).toBeGreaterThan(20);
    expect(percentile(measure(tone), 0.995)).toBeGreaterThan(150);
  });

  it("darkens a bright photo", () => {
    expect(autoTone(ramp(150, 250)).exposure).toBeLessThan(-20);
  });

  it("barely touches a photo that is already balanced", () => {
    const tone = autoTone(ramp(10, 221));
    expect(Math.abs(tone.exposure)).toBeLessThanOrEqual(4);
  });
});
