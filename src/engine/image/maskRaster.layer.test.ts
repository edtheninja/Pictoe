import { describe, expect, it } from "vitest";
import {
  DEFAULT_EDIT_STATE,
  DEFAULT_LOCAL_ADJUSTMENTS,
  type MaskLayer,
  type RasterMask,
} from "@/types/editor";
import { layerHasEffect } from "./maskShapes";
import { maskThumbnail } from "./maskHandles";
import { frameOf } from "./maskSpace";
import { normalizeMaskLayers } from "../storage/sessionSchema";
import {
  editorInitialState,
  editorReducer as reducer,
  type EditorState,
} from "@/state/editor/editorReducer";

/** Left half of the picture covered, right half not. */
const leftHalf = (key = "k"): RasterMask => {
  const width = 8;
  const height = 4;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width / 2; x++) data[y * width + x] = 255;
  return { key, width, height, data };
};

const layer = (patch: Partial<MaskLayer> = {}): MaskLayer => ({
  id: "a",
  name: "A",
  strokes: [],
  adjustments: { ...DEFAULT_LOCAL_ADJUSTMENTS, exposure: 10 },
  ...patch,
});

describe("layerHasEffect with a bitmap mask", () => {
  it("is true with a mask and a slider off zero, false when hidden or every slider is zero", () => {
    expect(layerHasEffect(layer({ raster: leftHalf() }))).toBe(true);
    expect(layerHasEffect(layer({ raster: leftHalf(), visible: false }))).toBe(false);
    expect(
      layerHasEffect(layer({ raster: leftHalf(), adjustments: { ...DEFAULT_LOCAL_ADJUSTMENTS } })),
    ).toBe(false);
  });
});

describe("maskThumbnail with a bitmap mask", () => {
  const W = 1200;
  const H = 800;
  const TW = 30;
  const TH = 20;
  const px = (out: Uint8ClampedArray, x: number, y: number) =>
    out[Math.floor(y * TH) * TW + Math.floor(x * TW)]!;

  it("shows the covered half, and flips with the picture and with invert", () => {
    const plain = frameOf(W, H, DEFAULT_EDIT_STATE);
    const out = maskThumbnail(layer({ raster: leftHalf() }), plain, TW, TH);
    expect(px(out, 0.1, 0.5)).toBe(255);
    expect(px(out, 0.9, 0.5)).toBe(0);

    const flipped = frameOf(W, H, { ...DEFAULT_EDIT_STATE, flipH: true });
    const f = maskThumbnail(layer({ raster: leftHalf() }), flipped, TW, TH);
    expect(px(f, 0.1, 0.5)).toBe(0);
    expect(px(f, 0.9, 0.5)).toBe(255);

    const inv = maskThumbnail(layer({ raster: leftHalf(), invert: true }), plain, TW, TH);
    expect(px(inv, 0.1, 0.5)).toBe(0);
    expect(px(inv, 0.9, 0.5)).toBe(255);
  });

  it("follows a crop: the left half fills the left of a crop that starts at the middle's edge", () => {
    const cropped = frameOf(W, H, {
      ...DEFAULT_EDIT_STATE,
      crop: { x: 0.25, y: 0, width: 0.5, height: 1 },
    });
    const out = maskThumbnail(layer({ raster: leftHalf() }), cropped, TW, TH);
    expect(px(out, 0.1, 0.5)).toBe(255);
    expect(px(out, 0.9, 0.5)).toBe(0);
  });
});

describe("restoring a saved bitmap layer", () => {
  const restore = (raw: unknown[]) => {
    let n = 0;
    return normalizeMaskLayers(raw, () => `gen${++n}`);
  };

  it("round-trips, with its strokes emptied and its cloud origin kept", () => {
    const r = leftHalf("job-1");
    const saved = {
      ...layer({ raster: r, origin: { kind: "cloud", jobId: "job-1" } }),
      strokes: [{ x: 0.5, y: 0.5, radius: 0.1 }],
    };
    const out = restore([saved]);
    expect(out[0]!.raster).toEqual(r);
    expect(out[0]!.strokes).toEqual([]);
    expect(out[0]!.origin).toEqual({ kind: "cloud", jobId: "job-1" });
    expect(restore(out)).toEqual(out);
  });

  it("drops a damaged mask but keeps the layer and its sliders", () => {
    const bad = { ...leftHalf(), data: new Uint8Array(3) };
    const out = restore([layer({ raster: bad })]);
    expect(out).toHaveLength(1);
    expect("raster" in out[0]!).toBe(false);
    expect(out[0]!.adjustments.exposure).toBe(10);
  });

  it("keeps the shape and drops the bitmap when a saved layer has both", () => {
    const out = restore([
      layer({ raster: leftHalf(), shape: { kind: "linear", x1: 0.5, y1: 0, x2: 0.5, y2: 1 } }),
    ]);
    expect(out[0]!.shape?.kind).toBe("linear");
    expect("raster" in out[0]!).toBe(false);
  });
});

describe("adding a bitmap layer", () => {
  const fresh = (): EditorState => ({ ...editorInitialState });

  it("adds an active, named layer with the mask, origin and one history step", () => {
    const s = reducer(fresh(), {
      type: "addMaskLayer",
      raster: leftHalf(),
      origin: { kind: "cloud", jobId: "j" },
    });
    const l = s.maskLayers[0]!;
    expect(l.name).toBe("Cutout 1");
    expect(l.raster).toEqual(leftHalf());
    expect(l.origin).toEqual({ kind: "cloud", jobId: "j" });
    expect(l.strokes).toEqual([]);
    expect(s.activeMaskLayerId).toBe(l.id);
    expect(s.past).toHaveLength(1);
  });

  it("refuses a damaged mask, and a request for a mask and a shape together", () => {
    const start = fresh();
    expect(reducer(start, { type: "addMaskLayer", raster: { ...leftHalf(), key: "" } })).toBe(
      start,
    );
    expect(
      reducer(start, {
        type: "addMaskLayer",
        raster: leftHalf(),
        shape: { kind: "linear", x1: 0.5, y1: 0, x2: 0.5, y2: 1 },
      }),
    ).toBe(start);
  });

  it("can't be painted on, but can be adjusted, duplicated, hidden and undone", () => {
    let s = reducer(fresh(), { type: "addMaskLayer", raster: leftHalf() });
    const id = s.maskLayers[0]!.id;
    const painted = reducer(s, {
      type: "paintMaskStroke",
      id,
      stroke: { x: 0.5, y: 0.5, radius: 0.1 },
    });
    expect(painted.maskLayers[0]!.strokes).toEqual([]);

    s = reducer(s, { type: "setMaskLayerAdjustment", id, key: "exposure", value: 30 });
    expect(s.maskLayers[0]!.adjustments.exposure).toBe(30);

    s = reducer(s, { type: "duplicateMaskLayer", id });
    expect(s.maskLayers).toHaveLength(2);
    expect(s.maskLayers[1]!.raster).toBe(s.maskLayers[0]!.raster);

    s = reducer(s, { type: "undo" });
    expect(s.maskLayers).toHaveLength(1);
  });
});
