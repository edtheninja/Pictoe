import { describe, expect, it } from "vitest";
import { THUMBNAIL_LONG_EDGE, fitLongEdge, thumbnailEdit, thumbnailKey } from "./thumbnails";
import { BUILTIN_PRESETS } from "./builtinPresets";
import { presetEdit } from "./presetLook";
import {
  DEFAULT_ADJUSTMENTS,
  DEFAULT_EDIT_STATE,
  identityCurves,
  type CurvesState,
  type EditState,
} from "@/types/editor";

const bent = (): CurvesState => ({
  rgb: [
    { x: 0, y: 0 },
    { x: 0.5, y: 0.7 },
    { x: 1, y: 1 },
  ],
  luma: [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ],
});

const photoEdit = (over: Partial<EditState> = {}): EditState => ({
  ...DEFAULT_EDIT_STATE,
  adjustments: { ...DEFAULT_ADJUSTMENTS, exposure: 40, contrast: -20 },
  crop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 },
  rotation: 90,
  flipH: true,
  healStrokes: [{ x: 0.5, y: 0.5, dx: 0.1, dy: 0, radius: 0.05, softness: 30 }],
  curves: identityCurves(),
  ...over,
});

describe("fitLongEdge", () => {
  it("shrinks a photo so its long edge is the given size, keeping its shape", () => {
    expect(fitLongEdge(4000, 3000, 128)).toEqual({ width: 128, height: 96 });
    expect(fitLongEdge(3000, 4000, 128)).toEqual({ width: 96, height: 128 });
    expect(fitLongEdge(1000, 1000, 128)).toEqual({ width: 128, height: 128 });
  });
  it("never enlarges a photo that is already small", () => {
    expect(fitLongEdge(60, 40, 128)).toEqual({ width: 60, height: 40 });
  });
  it("never gives a zero size, even for a very thin photo", () => {
    expect(fitLongEdge(10000, 1, 128)).toEqual({ width: 128, height: 1 });
  });
  it("uses the shared edge", () => {
    expect(THUMBNAIL_LONG_EDGE).toBe(128);
  });
});

describe("thumbnailEdit", () => {
  it("shows the preset's look, not the photo's current adjustments", () => {
    const warm = BUILTIN_PRESETS.find((p) => p.name === "Warm Film")!;
    const edit = thumbnailEdit(photoEdit(), warm);
    expect(edit.adjustments).toEqual(presetEdit(warm).adjustments);
    expect(edit.adjustments.exposure).not.toBe(40);
  });

  it("keeps the photo's crop, rotation and flip, so the thumbnail matches what you see", () => {
    const edit = thumbnailEdit(photoEdit(), BUILTIN_PRESETS[0]!);
    expect(edit.crop).toEqual({ x: 0.1, y: 0.2, width: 0.5, height: 0.6 });
    expect(edit.rotation).toBe(90);
    expect(edit.flipH).toBe(true);
  });

  it("leaves out healing strokes", () => {
    expect(thumbnailEdit(photoEdit(), BUILTIN_PRESETS[0]!).healStrokes).toEqual([]);
  });

  it("leaves the photo's curves alone for a preset that has none (every built-in)", () => {
    const own = photoEdit({ curves: bent() });
    for (const p of BUILTIN_PRESETS) expect(thumbnailEdit(own, p).curves).toEqual(bent());
  });

  it("uses the preset's curves when it has them, even straight ones", () => {
    const own = photoEdit({ curves: bent() });
    expect(thumbnailEdit(own, { adjustments: {}, curves: identityCurves() }).curves).toEqual(
      identityCurves(),
    );
    const preset = { adjustments: {}, curves: bent() };
    expect(thumbnailEdit(photoEdit(), preset).curves).toEqual(bent());
  });

  it("changes nothing in what it was given", () => {
    const own = photoEdit({ curves: bent() });
    const before = JSON.stringify(own);
    const preset = { adjustments: { exposure: 9 }, curves: bent() };
    const presetBefore = JSON.stringify(preset);
    const out = thumbnailEdit(own, preset);
    out.curves.rgb[1]!.y = 0.1;
    out.adjustments.exposure = -50;
    expect(JSON.stringify(own)).toBe(before);
    expect(JSON.stringify(preset)).toBe(presetBefore);
  });
});

describe("thumbnailKey", () => {
  const preset = { adjustments: { exposure: 10 } };

  it("does not change when the photo's own adjustments change: a thumbnail ignores them", () => {
    const a = thumbnailKey(photoEdit(), preset);
    const b = thumbnailKey(
      photoEdit({ adjustments: { ...DEFAULT_ADJUSTMENTS, exposure: -80 } }),
      preset,
    );
    expect(a).toBe(b);
  });

  it("does not change when healing strokes change", () => {
    expect(thumbnailKey(photoEdit({ healStrokes: [] }), preset)).toBe(
      thumbnailKey(photoEdit(), preset),
    );
  });

  it("changes when the crop, rotation or flip change", () => {
    const base = thumbnailKey(photoEdit(), preset);
    expect(thumbnailKey(photoEdit({ rotation: 180 }), preset)).not.toBe(base);
    expect(thumbnailKey(photoEdit({ flipH: false }), preset)).not.toBe(base);
    expect(thumbnailKey(photoEdit({ crop: { x: 0, y: 0, width: 1, height: 1 } }), preset)).not.toBe(
      base,
    );
  });

  it("changes with the photo's curves only for a preset that has no curves of its own", () => {
    const withCurves = { adjustments: { exposure: 10 }, curves: bent() };
    expect(thumbnailKey(photoEdit({ curves: bent() }), preset)).not.toBe(
      thumbnailKey(photoEdit(), preset),
    );
    expect(thumbnailKey(photoEdit({ curves: bent() }), withCurves)).toBe(
      thumbnailKey(photoEdit(), withCurves),
    );
  });

  it("changes when the preset changes", () => {
    const base = thumbnailKey(photoEdit(), preset);
    expect(thumbnailKey(photoEdit(), { adjustments: { exposure: 11 } })).not.toBe(base);
    expect(thumbnailKey(photoEdit(), { adjustments: { exposure: 10 }, curves: bent() })).not.toBe(
      base,
    );
  });
});
