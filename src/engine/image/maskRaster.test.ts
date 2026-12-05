import { describe, expect, it } from "vitest";
import { MAX_RASTER_MASK_SIDE, type RasterMask } from "@/types/editor";
import {
  rasterCoverage,
  rasterSizeFor,
  rasterToRgba,
  rasterTransform,
  sanitizeRaster,
} from "./maskRaster";
import { sourceToOutput, frameOutputSize, type MaskFrame } from "./maskSpace";

const mask = (width: number, height: number, fill = 255, key = "k"): RasterMask => ({
  key,
  width,
  height,
  data: new Uint8Array(width * height).fill(fill),
});

describe("sanitizeRaster", () => {
  it("accepts a well-formed mask and keeps its data array", () => {
    const m = mask(4, 3);
    const out = sanitizeRaster({ ...m });
    expect(out).toEqual(m);
    expect(out!.data).toBe(m.data);
  });

  it("refuses anything malformed", () => {
    const good = mask(4, 3);
    const bad: unknown[] = [
      null,
      "x",
      7,
      { ...good, key: "" },
      { ...good, key: 3 },
      { ...good, key: "k".repeat(97) },
      { ...good, width: 0 },
      { ...good, width: 2.5 },
      { ...good, width: MAX_RASTER_MASK_SIDE + 1, data: new Uint8Array(1) },
      { ...good, height: "3" },
      { ...good, data: new Uint8Array(11) },
      { ...good, data: new Uint8Array(13) },
      { ...good, data: [0, 1, 2] },
      { ...good, data: new Uint8ClampedArray(12) },
      { ...good, data: undefined },
    ];
    for (const raw of bad) expect(sanitizeRaster(raw)).toBeNull();
  });

  it("accepts the largest allowed size", () => {
    const m = mask(MAX_RASTER_MASK_SIDE, MAX_RASTER_MASK_SIDE);
    expect(sanitizeRaster(m)).not.toBeNull();
  });
});

describe("rasterToRgba", () => {
  it("is white with the coverage as alpha", () => {
    const m: RasterMask = { key: "k", width: 2, height: 1, data: new Uint8Array([0, 200]) };
    expect(Array.from(rasterToRgba(m))).toEqual([255, 255, 255, 0, 255, 255, 255, 200]);
  });
});

const frames: Record<string, MaskFrame> = {
  plain: {
    srcW: 1200,
    srcH: 800,
    crop: { x: 0, y: 0, width: 1, height: 1 },
    rotation: 0,
    flipH: false,
  },
  cropped: {
    srcW: 1200,
    srcH: 800,
    crop: { x: 0.1, y: 0.2, width: 0.6, height: 0.5 },
    rotation: 0,
    flipH: false,
  },
  turned90: {
    srcW: 1200,
    srcH: 800,
    crop: { x: 0, y: 0, width: 1, height: 1 },
    rotation: 90,
    flipH: false,
  },
  turned180Flip: {
    srcW: 1200,
    srcH: 800,
    crop: { x: 0, y: 0, width: 1, height: 1 },
    rotation: 180,
    flipH: true,
  },
  everything: {
    srcW: 1200,
    srcH: 800,
    crop: { x: 0.05, y: 0.1, width: 0.7, height: 0.8 },
    rotation: 270,
    flipH: true,
  },
};

describe("rasterTransform", () => {
  for (const [name, frame] of Object.entries(frames)) {
    it(`puts every mask pixel where the frame puts the source point (${name})`, () => {
      const m = { width: 64, height: 40 };
      const { width: w, height: h } = frameOutputSize(frame);
      const [a, b, c, d, e, f] = rasterTransform(m, frame, w, h);
      for (const [mx, my] of [
        [0, 0],
        [64, 0],
        [0, 40],
        [64, 40],
        [20, 31],
        [50, 7],
      ] as const) {
        const got = { x: a * mx + c * my + e, y: b * mx + d * my + f };
        const want = sourceToOutput({ x: mx / 64, y: my / 40 }, frame);
        expect(got.x).toBeCloseTo(want.x * w, 6);
        expect(got.y).toBeCloseTo(want.y * h, 6);
      }
    });
  }

  it("is a plain scale for an untouched frame", () => {
    const [a, b, c, d, e, f] = rasterTransform(
      { width: 100, height: 50 },
      frames["plain"]!,
      600,
      400,
    );
    expect([a, b, c, d, e, f]).toEqual([6, 0, 0, 8, 0, 0]);
  });
});

describe("rasterCoverage", () => {
  it("is the stored value at a pixel centre and blends between centres", () => {
    const m: RasterMask = { key: "k", width: 2, height: 1, data: new Uint8Array([0, 255]) };
    expect(rasterCoverage(m, { x: 0.25, y: 0.5 })).toBeCloseTo(0, 6);
    expect(rasterCoverage(m, { x: 0.75, y: 0.5 })).toBeCloseTo(1, 6);
    expect(rasterCoverage(m, { x: 0.5, y: 0.5 })).toBeCloseTo(0.5, 6);
  });

  it("holds the edge value out to the border, and is zero outside the image", () => {
    const m: RasterMask = { key: "k", width: 2, height: 1, data: new Uint8Array([0, 255]) };
    expect(rasterCoverage(m, { x: 0, y: 0 })).toBeCloseTo(0, 6);
    expect(rasterCoverage(m, { x: 1, y: 1 })).toBeCloseTo(1, 6);
    expect(rasterCoverage(m, { x: -0.01, y: 0.5 })).toBe(0);
    expect(rasterCoverage(m, { x: 0.5, y: 1.01 })).toBe(0);
  });
});

describe("rasterSizeFor", () => {
  it("keeps the shape and caps the longest side", () => {
    expect(rasterSizeFor(4000, 3000)).toEqual({ width: 1024, height: 768 });
    expect(rasterSizeFor(3000, 4000)).toEqual({ width: 768, height: 1024 });
  });

  it("never enlarges a small image, and never returns zero", () => {
    expect(rasterSizeFor(300, 200)).toEqual({ width: 300, height: 200 });
    expect(rasterSizeFor(100000, 10)).toEqual({ width: 1024, height: 1 });
  });
});
