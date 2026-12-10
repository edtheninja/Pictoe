import { afterEach, describe, expect, it, vi } from "vitest";
import { analysisSuggestion } from "@/features/intent/parseIntent";
import { analyzeImage } from "./analyze";

/**
 * analyzeImage reads a small copy of the photo back from a canvas and turns it into a few numbers
 * the Intent Bar uses to suggest edits. The canvas is faked here: it hands back the pixels a test
 * chose, so each case is a photo whose answer is known in advance.
 */

type Rgb = [number, number, number];

/** Installs a fake canvas whose pixels are `pixel(index)`; returns what the code asked of it. */
function fakePhoto(pixel: (i: number) => Rgb, opts: { noContext?: boolean } = {}) {
  const asked: { drawn?: { w: number; h: number }; contextOptions?: unknown } = {};
  const canvas = {
    width: 0,
    height: 0,
    getContext: (_kind: string, options?: unknown) => {
      asked.contextOptions = options;
      if (opts.noContext) return null;
      return {
        drawImage: (_el: unknown, _x: number, _y: number, w: number, h: number) => {
          asked.drawn = { w, h };
        },
        getImageData: (_x: number, _y: number, w: number, h: number) => {
          const data = new Uint8ClampedArray(w * h * 4);
          for (let i = 0; i < w * h; i++) {
            const [r, g, b] = pixel(i);
            data.set([r, g, b, 255], i * 4);
          }
          return { data, width: w, height: h };
        },
      };
    },
  };
  vi.stubGlobal("document", { createElement: () => canvas });
  return { canvas, asked };
}

const photo = (naturalWidth: number, naturalHeight: number) =>
  ({ naturalWidth, naturalHeight }) as HTMLImageElement;
const solid = (c: Rgb) => () => c;

afterEach(() => vi.unstubAllGlobals());

describe("analyzeImage", () => {
  it("reads a dark photo as dark, with its shadows clipped", () => {
    fakePhoto(solid([4, 4, 4]));
    const a = analyzeImage(photo(100, 100));
    expect(a.avgLuminance).toBeCloseTo(4, 5);
    expect(a.shadowClipPct).toBe(1);
    expect(a.highlightClipPct).toBe(0);
    expect(a.contrastRange).toBe(0);
  });

  it("reads a bright photo as bright, with its highlights clipped", () => {
    fakePhoto(solid([252, 252, 252]));
    const a = analyzeImage(photo(100, 100));
    expect(a.avgLuminance).toBeCloseTo(252, 5);
    expect(a.highlightClipPct).toBe(1);
    expect(a.shadowClipPct).toBe(0);
  });

  it("only counts pixels past the clip thresholds", () => {
    fakePhoto(solid([8, 8, 8])); // luminance 8: at the edge, not below it
    expect(analyzeImage(photo(10, 10)).shadowClipPct).toBe(0);
    fakePhoto(solid([247, 247, 247]));
    expect(analyzeImage(photo(10, 10)).highlightClipPct).toBe(0);
    fakePhoto(solid([7, 7, 7]));
    expect(analyzeImage(photo(10, 10)).shadowClipPct).toBe(1);
    fakePhoto(solid([248, 248, 248]));
    expect(analyzeImage(photo(10, 10)).highlightClipPct).toBe(1);
  });

  it("weights green most and blue least when working out brightness", () => {
    fakePhoto(solid([255, 0, 0]));
    expect(analyzeImage(photo(10, 10)).avgLuminance).toBeCloseTo(0.2126 * 255, 3);
    fakePhoto(solid([0, 255, 0]));
    expect(analyzeImage(photo(10, 10)).avgLuminance).toBeCloseTo(0.7152 * 255, 3);
    fakePhoto(solid([0, 0, 255]));
    expect(analyzeImage(photo(10, 10)).avgLuminance).toBeCloseTo(0.0722 * 255, 3);
  });

  it("measures warm and cool casts as red against blue, from -1 to 1", () => {
    fakePhoto(solid([200, 100, 50]));
    expect(analyzeImage(photo(10, 10)).warmthBias).toBeCloseTo(150 / 255, 5);
    fakePhoto(solid([50, 100, 200]));
    expect(analyzeImage(photo(10, 10)).warmthBias).toBeCloseTo(-150 / 255, 5);
    fakePhoto(solid([120, 120, 120]));
    expect(analyzeImage(photo(10, 10)).warmthBias).toBe(0);
    fakePhoto(solid([255, 0, 0]));
    expect(analyzeImage(photo(10, 10)).warmthBias).toBe(1);
    fakePhoto(solid([0, 0, 255]));
    expect(analyzeImage(photo(10, 10)).warmthBias).toBe(-1);
  });

  it("finds the full tonal range and the share of each end in a half black, half white photo", () => {
    fakePhoto((i) => (i % 2 === 0 ? [0, 0, 0] : [255, 255, 255]));
    const a = analyzeImage(photo(100, 100));
    expect(a.contrastRange).toBeCloseTo(255, 3);
    expect(a.shadowClipPct).toBeCloseTo(0.5, 5);
    expect(a.highlightClipPct).toBeCloseTo(0.5, 5);
    expect(a.avgLuminance).toBeCloseTo(127.5, 3);
  });

  it("analyses a small copy of a large photo, keeping its shape", () => {
    const { canvas, asked } = fakePhoto(solid([100, 100, 100]));
    analyzeImage(photo(6000, 4000));
    expect(canvas.width).toBe(150);
    expect(canvas.height).toBe(100);
    expect(asked.drawn).toEqual({ w: 150, h: 100 });

    analyzeImage(photo(3000, 6000)); // portrait
    expect(canvas.width).toBe(75);
    expect(canvas.height).toBe(150);
  });

  it("never enlarges a small photo", () => {
    const { canvas } = fakePhoto(solid([100, 100, 100]));
    analyzeImage(photo(40, 30));
    expect([canvas.width, canvas.height]).toEqual([40, 30]);
  });

  it("copes with a sliver of a photo, which still has at least one pixel", () => {
    const { canvas } = fakePhoto(solid([100, 100, 100]));
    const a = analyzeImage(photo(10_000, 1));
    expect(canvas.width).toBe(150);
    expect(canvas.height).toBe(1);
    expect(a.avgLuminance).toBeCloseTo(100, 3);
  });

  it("asks for a canvas that is cheap to read back from", () => {
    const { asked } = fakePhoto(solid([1, 2, 3]));
    analyzeImage(photo(10, 10));
    expect(asked.contextOptions).toEqual({ willReadFrequently: true });
  });

  it("gives neutral numbers, instead of failing, when there is no canvas to read", () => {
    fakePhoto(solid([0, 0, 0]), { noContext: true });
    expect(analyzeImage(photo(100, 100))).toEqual({
      avgLuminance: 128,
      shadowClipPct: 0,
      highlightClipPct: 0,
      contrastRange: 255,
      warmthBias: 0,
    });
  });
});

describe("what the analysis makes the Intent Bar suggest", () => {
  const analysisOf = (c: Rgb) => {
    fakePhoto(solid(c));
    return analyzeImage(photo(100, 100));
  };

  it("offers to brighten a dark photo", () => {
    expect(analysisSuggestion(analysisOf([20, 20, 20]))?.label).toBe("Brighten");
  });

  it("offers to recover highlights in a blown-out photo", () => {
    expect(analysisSuggestion(analysisOf([235, 235, 235]))?.label).toBe("Recover highlights");
  });

  it("offers nothing for a photo in the middle", () => {
    expect(analysisSuggestion(analysisOf([128, 128, 128]))).toBeNull();
  });
});
