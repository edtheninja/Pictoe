import { describe, expect, it } from "vitest";
import { sanitizeShape } from "./maskShapes";
import { rangeCoverage } from "./rangeMask";

const bright = { kind: "luminance", low: 70, high: 100, feather: 20 } as const;
const blue = { kind: "color", hue: 210, width: 60, feather: 30 } as const;

describe("range masks", () => {
  it("selects by brightness with a soft edge", () => {
    expect(rangeCoverage(bright, 255, 255, 255)).toBe(1);
    expect(rangeCoverage(bright, 20, 20, 20)).toBe(0);
    const edge = rangeCoverage(bright, 166, 166, 166);
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(1);
  });

  it("selects by colour, leaving out other hues and greys", () => {
    expect(rangeCoverage(blue, 40, 140, 240)).toBe(1);
    expect(rangeCoverage(blue, 240, 60, 40)).toBe(0);
    expect(rangeCoverage(blue, 128, 128, 128)).toBe(0);
  });

  it("wraps around red", () => {
    expect(rangeCoverage({ ...blue, hue: 350 }, 240, 40, 30)).toBe(1);
  });

  it("keeps saved settings within range and in order", () => {
    expect(sanitizeShape({ kind: "luminance", low: 90, high: 20, feather: 500 })).toEqual({
      kind: "luminance",
      low: 20,
      high: 90,
      feather: 100,
    });
    expect(sanitizeShape({ kind: "color", hue: -30, width: 0 })).toMatchObject({
      hue: 330,
      width: 1,
    });
    expect(sanitizeShape({ kind: "color" })).toBeNull();
  });
});
