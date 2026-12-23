import { describe, expect, it } from "vitest";
import { DEFAULT_EDIT_STATE } from "@/types/editor";
import { frameOf, frameOutputSize, outputToSource, sourceToOutput } from "./maskSpace";
import { outputSize } from "./render";

const edits = [-45, -12.5, 0.1, 7, 45].flatMap((straighten) =>
  [0, 90, 270].flatMap((rotation) =>
    [false, true].map((flipH) => ({ ...DEFAULT_EDIT_STATE, straighten, rotation, flipH })),
  ),
);
const corners = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: 1, y: 1 },
];

describe("straighten", () => {
  it("never shows anything from outside the photo", () => {
    for (const edit of edits) {
      for (const corner of corners) {
        const p = outputToSource(corner, frameOf(4000, 3000, edit));
        expect(Math.min(p.x, p.y)).toBeGreaterThanOrEqual(0);
        expect(Math.max(p.x, p.y)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("keeps a point on the photo attached to it", () => {
    for (const edit of edits) {
      const frame = frameOf(4000, 3000, edit);
      const back = outputToSource(sourceToOutput({ x: 0.3, y: 0.8 }, frame), frame);
      expect(back.x).toBeCloseTo(0.3, 8);
      expect(back.y).toBeCloseTo(0.8, 8);
    }
  });

  it("gives the same output size as the renderer, smaller than the unstraightened photo", () => {
    for (const edit of edits) {
      const size = outputSize(4000, 3000, edit);
      expect(size).toEqual(frameOutputSize(frameOf(4000, 3000, edit)));
      expect(size.width * size.height).toBeLessThan(4000 * 3000);
    }
  });
});
