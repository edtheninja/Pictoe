import { describe, expect, it } from "vitest";
import { DEFAULT_EDIT_STATE } from "@/types/editor";
import { frameOf, outputToSource, sourceToOutput } from "./maskSpace";
import { unwarpPoint, warpPixels, warpPoint } from "./perspective";

const amounts = [-100, -40, 0, 65, 100].flatMap((vertical) =>
  [-100, 0, 30, 100].map((horizontal) => ({ vertical, horizontal })),
);
const points = [0, 0.3, 0.5, 1].flatMap((x) => [0, 0.7, 1].map((y) => ({ x, y })));

describe("perspective", () => {
  it("never reaches outside the frame, and can be undone point by point", () => {
    for (const a of amounts) {
      for (const p of points) {
        const from = unwarpPoint(p, a);
        expect(Math.min(from.x, from.y)).toBeGreaterThan(-1e-9);
        expect(Math.max(from.x, from.y)).toBeLessThan(1 + 1e-9);
        const back = warpPoint(from, a);
        expect(back.x).toBeCloseTo(p.x, 8);
        expect(back.y).toBeCloseTo(p.y, 8);
      }
    }
  });

  it("widens the top for a positive vertical amount", () => {
    const a = { vertical: 100, horizontal: 0 };
    expect(unwarpPoint({ x: 0, y: 0 }, a).x).toBeCloseTo(0.15);
    expect(unwarpPoint({ x: 0, y: 1 }, a).x).toBeCloseTo(0);
  });

  it("leaves pixels alone at zero", () => {
    const src = new Uint8ClampedArray(6 * 4 * 4).map((_, i) => (i * 29) % 256);
    expect(warpPixels(src, 6, 4, { vertical: 0, horizontal: 0 })).toEqual(src);
  });

  it("keeps brush and heal positions on the same spot of the photo", () => {
    const frame = frameOf(400, 300, {
      ...DEFAULT_EDIT_STATE,
      rotation: 90,
      straighten: 8,
      perspectiveV: 70,
      perspectiveH: -20,
    });
    const back = outputToSource(sourceToOutput({ x: 0.4, y: 0.6 }, frame), frame);
    expect(back.x).toBeCloseTo(0.4, 8);
    expect(back.y).toBeCloseTo(0.6, 8);
  });
});
