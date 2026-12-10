import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_EDIT_STATE, DEFAULT_LOCAL_ADJUSTMENTS, type MaskLayer } from "@/types/editor";
import { fakeCanvas, type FakeCanvas } from "./fakeCanvas.testutil";
import { renderImage } from "./render";

/**
 * Mask pixels are cached for previews, and an export must neither read from nor add to that cache:
 * a full-size mask held after an export is tens of megabytes per area for no benefit.
 */

let made: FakeCanvas[] = [];
beforeEach(() => {
  made = [];
  vi.stubGlobal("document", {
    createElement: () => {
      const canvas = fakeCanvas();
      made.push(canvas);
      return canvas;
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const area = (id: string): MaskLayer => ({
  id,
  name: id,
  strokes: [{ x: 0.5, y: 0.5, radius: 0.2 }],
  adjustments: { ...DEFAULT_LOCAL_ADJUSTMENTS, exposure: 20 },
});

/** How many times a brush stroke's circle was drawn: zero when the mask came from the cache. */
function strokesDrawn(layer: MaskLayer, maxDimension: number, cacheMasks?: boolean) {
  made = [];
  renderImage(
    {} as CanvasImageSource,
    1200,
    800,
    DEFAULT_EDIT_STATE,
    fakeCanvas() as never,
    maxDimension,
    [layer],
    cacheMasks,
  );
  return made.flatMap((c) => c.calls).filter((c) => c.name === "arc").length;
}

describe("mask caching and exports", () => {
  it("a preview draws the mask once, then reuses it", () => {
    const layer = area("preview-reuse");
    expect(strokesDrawn(layer, 400)).toBeGreaterThan(0);
    expect(strokesDrawn(layer, 400)).toBe(0);
  });

  it("an export draws the mask every time and leaves nothing for the preview to find", () => {
    const layer = area("export-skips");
    expect(strokesDrawn(layer, 1200, false)).toBeGreaterThan(0);
    expect(strokesDrawn(layer, 1200, false)).toBeGreaterThan(0); // not read from a cache
    // The preview that follows has to draw its own: the export left no cached mask behind.
    expect(strokesDrawn(layer, 400)).toBeGreaterThan(0);
  });

  it("an export doesn't throw away what the preview already cached", () => {
    const layer = area("export-keeps-preview");
    strokesDrawn(layer, 400); // preview caches it
    strokesDrawn(layer, 1200, false); // export
    expect(strokesDrawn(layer, 400)).toBe(0); // still cached
  });
});
