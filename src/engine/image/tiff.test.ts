import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkTiffSize,
  dataExtent,
  looksLikeTiff,
  orientationTransform,
  parseTiffDirectory,
  parseTiffHeader,
  readTiffInfo,
  TIFF_MAX_PIXELS,
  TiffError,
} from "./tiff";

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../e2e/fixtures/${name}`, import.meta.url)));

/** A TIFF header and one directory, built by hand: `entries` are [tag, type, value]. */
function tiff(entries: [number, number, number][], little = true) {
  const out: number[] = [];
  const u16 = (n: number) => (little ? [n & 255, n >> 8] : [n >> 8, n & 255]);
  const u32 = (n: number) =>
    little
      ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]
      : [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  out.push(
    ...(little ? [0x49, 0x49] : [0x4d, 0x4d]),
    ...u16(42),
    ...u32(8),
    ...u16(entries.length),
  );
  for (const [tag, type, value] of entries) {
    out.push(
      ...u16(tag),
      ...u16(type),
      ...u32(1),
      ...(type === 3 ? [...u16(value), 0, 0] : u32(value)),
    );
  }
  out.push(0, 0, 0, 0);
  return new Uint8Array(out);
}

describe("parseTiffHeader", () => {
  it("reads either byte order and where the first directory is", () => {
    expect(parseTiffHeader(tiff([], true))).toEqual({ little: true, ifdOffset: 8 });
    expect(parseTiffHeader(tiff([], false))).toEqual({ little: false, ifdOffset: 8 });
  });

  it("recognises BigTIFF, which is not supported", () => {
    expect(parseTiffHeader(new Uint8Array([0x49, 0x49, 43, 0, 8, 0, 0, 0]))).toBe("bigtiff");
  });

  it("is not fooled by other files", () => {
    expect(parseTiffHeader(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]))).toBeNull();
    expect(parseTiffHeader(new Uint8Array([0x49, 0x49, 41, 0, 8, 0, 0, 0]))).toBeNull();
    expect(parseTiffHeader(new Uint8Array([0x49, 0x49]))).toBeNull();
    expect(looksLikeTiff(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toBe(false);
    expect(looksLikeTiff(tiff([]))).toBe(true);
  });
});

describe("parseTiffDirectory", () => {
  const dir = (bytes: Uint8Array) => bytes.subarray(8);

  it("reads width, height and orientation, whether they are SHORT or LONG values", () => {
    expect(
      parseTiffDirectory(
        dir(
          tiff([
            [256, 3, 640],
            [257, 4, 480],
            [274, 3, 6],
          ]),
        ),
        true,
      ),
    ).toEqual({
      width: 640,
      height: 480,
      orientation: 6,
    });
    expect(
      parseTiffDirectory(
        dir(
          tiff(
            [
              [256, 4, 70000],
              [257, 4, 50000],
            ],
            false,
          ),
        ),
        false,
      ),
    ).toEqual({
      width: 70000,
      height: 50000,
      orientation: 1,
    });
  });

  it("treats a missing or impossible orientation as upright", () => {
    expect(
      parseTiffDirectory(
        dir(
          tiff([
            [256, 3, 10],
            [257, 3, 10],
            [274, 3, 99],
          ]),
        ),
        true,
      )!.orientation,
    ).toBe(1);
    expect(
      parseTiffDirectory(
        dir(
          tiff([
            [256, 3, 10],
            [257, 3, 10],
            [274, 3, 0],
          ]),
        ),
        true,
      )!.orientation,
    ).toBe(1);
  });

  it("gives nothing when the size is not there or is zero", () => {
    expect(parseTiffDirectory(dir(tiff([[256, 3, 10]])), true)).toBeNull();
    expect(
      parseTiffDirectory(
        dir(
          tiff([
            [256, 3, 0],
            [257, 3, 10],
          ]),
        ),
        true,
      ),
    ).toBeNull();
    expect(parseTiffDirectory(new Uint8Array([]), true)).toBeNull();
  });

  it("copes with a directory that is cut off", () => {
    const bytes = dir(
      tiff([
        [256, 3, 10],
        [257, 3, 10],
      ]),
    );
    expect(parseTiffDirectory(bytes.subarray(0, 8), true)).toBeNull();
  });
});

describe("readTiffInfo, on real TIFF files", () => {
  const blob = (name: string) => new Blob([fixture(name) as BlobPart]);

  it("reads each fixture's size and rotation", async () => {
    expect(await readTiffInfo(blob("red-120x80.tif"))).toEqual({
      width: 120,
      height: 80,
      orientation: 1,
    });
    expect(await readTiffInfo(blob("red-blue-lzw-160x100.tif"))).toEqual({
      width: 160,
      height: 100,
      orientation: 1,
    });
    expect(await readTiffInfo(blob("orientation6-160x100.tif"))).toEqual({
      width: 160,
      height: 100,
      orientation: 6,
    });
    expect(await readTiffInfo(blob("gray16-100x60.tif"))).toEqual({
      width: 100,
      height: 60,
      orientation: 1,
    });
  });

  it("explains BigTIFF and files that are not TIFFs", async () => {
    await expect(
      readTiffInfo(new Blob([new Uint8Array([0x49, 0x49, 43, 0, 8, 0, 0, 0])])),
    ).rejects.toThrow(/BigTIFF/);
    await expect(readTiffInfo(new Blob(["not a tiff at all"]))).rejects.toBeInstanceOf(TiffError);
    await expect(readTiffInfo(new Blob([tiff([]) as BlobPart]))).rejects.toThrow(/damaged/);
  });
});

describe("checkTiffSize", () => {
  it("allows an ordinary scan and refuses one past the TIFF ceiling, naming the size", () => {
    expect(checkTiffSize(6000, 4000)).toEqual({ ok: true });
    const result = checkTiffSize(8000, 7000); // 56 MP: fine for a JPG, too much to convert
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/50 megapixels/);
    expect(TIFF_MAX_PIXELS).toBe(50_000_000);
  });

  it("also applies the general limits", () => {
    expect(checkTiffSize(60_000, 10).ok).toBe(false); // longer than any canvas
  });
});

describe("orientationTransform", () => {
  /** Where a source corner lands when drawn with the transform. */
  const land = (o: number, x: number, y: number, w = 4, h = 2) => {
    const t = orientationTransform(o, w, h);
    const [a, b, c, d, e, f] = t.matrix;
    return { size: [t.width, t.height], at: [a * x + c * y + e, b * x + d * y + f] };
  };

  it("leaves an upright picture alone", () => {
    expect(land(1, 3, 1)).toEqual({ size: [4, 2], at: [3, 1] });
  });

  it("turns the sides that swap width and height", () => {
    for (const o of [5, 6, 7, 8]) expect(land(o, 0, 0).size).toEqual([2, 4]);
    for (const o of [1, 2, 3, 4]) expect(land(o, 0, 0).size).toEqual([4, 2]);
  });

  it("puts the top-left of the file in the right place for each of the eight rotations", () => {
    // w=4, h=2. The source's (0,0) corner lands at:
    expect(land(2, 0, 0).at).toEqual([4, 0]); // mirrored left-right
    expect(land(3, 0, 0).at).toEqual([4, 2]); // turned half way
    expect(land(4, 0, 0).at).toEqual([0, 2]); // mirrored top-bottom
    expect(land(5, 0, 0).at).toEqual([0, 0]); // transposed
    expect(land(6, 0, 0).at).toEqual([2, 0]); // a quarter turn clockwise
    expect(land(7, 0, 0).at).toEqual([2, 4]); // transverse
    expect(land(8, 0, 0).at).toEqual([0, 4]); // a quarter turn anticlockwise
  });

  it("always lands the whole picture inside the new canvas", () => {
    for (let o = 1; o <= 8; o++) {
      for (const [x, y] of [
        [0, 0],
        [4, 0],
        [0, 2],
        [4, 2],
      ] as const) {
        const { size, at } = land(o, x, y);
        expect(at[0]!).toBeGreaterThanOrEqual(0);
        expect(at[1]!).toBeGreaterThanOrEqual(0);
        expect(at[0]!).toBeLessThanOrEqual(size[0]!);
        expect(at[1]!).toBeLessThanOrEqual(size[1]!);
      }
    }
  });
});

describe("dataExtent", () => {
  it("is the furthest end of any strip", () => {
    expect(dataExtent({ t273: [100, 600, 1100], t279: [500, 500, 300] })).toBe(1400);
  });

  it("reads tiles when there are no strips", () => {
    expect(dataExtent({ t324: [8, 4000], t325: [3992, 2000] })).toBe(6000);
  });

  it("says nothing when the file doesn't list where its data is", () => {
    expect(dataExtent({})).toBeNull();
    expect(dataExtent({ t273: [8] })).toBeNull();
    expect(dataExtent({ t273: [], t279: [] })).toBeNull();
  });

  it("shows a file that has been cut off: its data ends beyond the file", () => {
    const real = readFileSync(new URL("../../../e2e/fixtures/gray16-100x60.tif", import.meta.url));
    // One strip of 100 x 60 x 2 bytes starting after the header; the file must be at least that long.
    const needed = dataExtent({ t273: [8], t279: [100 * 60 * 2] })!;
    expect(real.byteLength).toBeGreaterThanOrEqual(needed);
    expect(300).toBeLessThan(needed); // the 300-byte cut used in the browser test is too short
  });
});
