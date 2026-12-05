import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderImage } from "./render";
import { fakeCanvas, type Call, type FakeCanvas } from "./fakeCanvas.testutil";
import {
  DEFAULT_EDIT_STATE,
  DEFAULT_LOCAL_ADJUSTMENTS,
  type EditState,
  type MaskLayer,
  type RasterMask,
} from "@/types/editor";

/** The real renderImage on a recording fake canvas: checks what a bitmap mask turns into. */
let made: FakeCanvas[] = [];

beforeEach(() => {
  made = [];
  vi.stubGlobal("document", {
    createElement: () => {
      const c = fakeCanvas();
      made.push(c);
      return c;
    },
  });
  vi.stubGlobal(
    "ImageData",
    class {
      constructor(
        public data: Uint8ClampedArray,
        public width: number,
        public height: number,
      ) {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const raster = (key: string, width = 100, height = 50): RasterMask => ({
  key,
  width,
  height,
  data: new Uint8Array(width * height).fill(200),
});

const layer = (id: string, r: RasterMask, extra: Partial<MaskLayer> = {}): MaskLayer => ({
  id,
  name: id,
  strokes: [],
  adjustments: { ...DEFAULT_LOCAL_ADJUSTMENTS, exposure: 10 },
  raster: r,
  ...extra,
});

function render(edit: EditState, masks: MaskLayer[], maxDimension?: number) {
  made = [];
  renderImage({} as CanvasImageSource, 1200, 800, edit, fakeCanvas() as never, maxDimension, masks);
  return made.flatMap((c) => c.calls);
}

const named = (calls: Call[], name: string) => calls.filter((c) => c.name === name);
const nums = (c: Call | undefined) => (c ? (c.args as number[]) : null);

describe("bitmap masks in the real renderer", () => {
  it("builds the mask's pixels once, white with the coverage as alpha", () => {
    const calls = render(DEFAULT_EDIT_STATE, [layer("a1", raster("k1"))]);
    const puts = named(calls, "putImageData");
    expect(puts).toHaveLength(1);
    const img = puts[0]!.args[0] as { data: Uint8ClampedArray; width: number; height: number };
    expect([img.width, img.height]).toEqual([100, 50]);
    expect(Array.from(img.data.slice(0, 4))).toEqual([255, 255, 255, 200]);
  });

  it("stretches the mask over the whole picture with a smoothed draw", () => {
    const calls = render(DEFAULT_EDIT_STATE, [layer("a2", raster("k2"))]);
    // 100 x 50 mask onto the 1200 x 800 frame: x6 across, x16 down.
    expect(nums(named(calls, "setTransform")[0])).toEqual([12, 0, 0, 16, 0, 0]);
    expect(named(calls, "set:imageSmoothingEnabled").at(-1)!.args[0]).toBe(true);
    expect(named(calls, "set:imageSmoothingQuality").at(-1)!.args[0]).toBe("high");
    const small = made.find((c) => c.width === 100 && c.height === 50);
    expect(small).toBeDefined();
    expect(named(calls, "drawImage").some((c) => c.args[0] === small)).toBe(true);
  });

  it("follows the picture when it is rotated 90 degrees", () => {
    const calls = render({ ...DEFAULT_EDIT_STATE, rotation: 90 }, [layer("a3", raster("k3"))]);
    // Source right -> output down, source down -> output left; the 800 x 1200 frame's top right is the origin.
    expect(nums(named(calls, "setTransform")[0])).toEqual([0, 12, -16, 0, 800, 0]);
  });

  it("keeps the small canvas between previews while the key is unchanged", () => {
    const l = layer("a4", raster("k4"));
    render(DEFAULT_EDIT_STATE, [l], 600);
    const again = render(
      DEFAULT_EDIT_STATE,
      [{ ...l, raster: { ...l.raster!, data: l.raster!.data.slice() } }],
      600,
    );
    expect(named(again, "putImageData")).toHaveLength(0);
    // The stretch is still drawn each time, at the preview's size.
    expect(nums(named(again, "setTransform")[0])).toEqual([6, 0, 0, 8, 0, 0]);
  });

  it("rebuilds it when the key, or the size, changes", () => {
    render(DEFAULT_EDIT_STATE, [layer("a5", raster("k5"))], 600);
    const newKey = render(DEFAULT_EDIT_STATE, [layer("a5", raster("k5b"))], 600);
    expect(named(newKey, "putImageData")).toHaveLength(1);
    const newSize = render(DEFAULT_EDIT_STATE, [layer("a5", raster("k5b", 80, 40))], 600);
    expect(named(newSize, "putImageData")).toHaveLength(1);
  });

  it("does not cache for an export, and drops the cache for a layer that was removed", () => {
    const l = layer("a6", raster("k6"));
    expect(named(render(DEFAULT_EDIT_STATE, [l]), "putImageData")).toHaveLength(1);
    expect(named(render(DEFAULT_EDIT_STATE, [l]), "putImageData")).toHaveLength(1);

    render(DEFAULT_EDIT_STATE, [l], 600);
    render(DEFAULT_EDIT_STATE, [layer("other", raster("ko"))], 600); // a6 is gone: pruned
    expect(named(render(DEFAULT_EDIT_STATE, [l], 600), "putImageData")).toHaveLength(1);
  });

  it("applies it inverted with destination-out, and skips a hidden or neutral layer", () => {
    const inverted = render(DEFAULT_EDIT_STATE, [layer("a7", raster("k7"), { invert: true })]);
    expect(named(inverted, "set:globalCompositeOperation").map((c) => c.args[0])).toContain(
      "destination-out",
    );
    const hidden = render(DEFAULT_EDIT_STATE, [layer("a8", raster("k8"), { visible: false })]);
    expect(named(hidden, "putImageData")).toHaveLength(0);
    const neutral = render(DEFAULT_EDIT_STATE, [
      layer("a9", raster("k9"), { adjustments: { ...DEFAULT_LOCAL_ADJUSTMENTS } }),
    ]);
    expect(named(neutral, "putImageData")).toHaveLength(0);
  });
});
