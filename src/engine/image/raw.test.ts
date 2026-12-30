import { describe, expect, it } from "vitest";
import { isAcceptedFile } from "./load";
import { convertRawToJpeg, findRawPreview, takeExif, withOrientation } from "./raw";

const jpeg = (w: number, h: number, sof = 0xc0) =>
  new Uint8Array([
    0xff,
    0xd8,
    0xff,
    sof,
    0,
    17,
    8,
    h >> 8,
    h & 255,
    w >> 8,
    w & 255,
    3,
    1,
    0x11,
    0,
    2,
    0x11,
    0,
    3,
    0x11,
    0,
    0xff,
    0xd9,
  ]);

/** A little-endian TIFF: IFD0 (orientation, first picture), then IFD1 (second picture). */
function raw(a: Uint8Array, b: Uint8Array, orientation = 1) {
  const ifd0 = 8;
  const ifd1 = ifd0 + 2 + 3 * 12 + 4;
  const atA = ifd1 + 2 + 2 * 12 + 4;
  const out = new Uint8Array(atA + a.length + b.length);
  const v = new DataView(out.buffer);
  out.set([0x49, 0x49]);
  v.setUint16(2, 42, true);
  v.setUint32(4, ifd0, true);
  const write = (at: number, entries: [number, number][], next: number) => {
    v.setUint16(at, entries.length, true);
    entries.forEach(([tag, value], i) => {
      const e = at + 2 + i * 12;
      v.setUint16(e, tag, true);
      v.setUint16(e + 2, 4, true);
      v.setUint32(e + 4, 1, true);
      v.setUint32(e + 8, value, true);
    });
    v.setUint32(at + 2 + entries.length * 12, next, true);
  };
  write(
    ifd0,
    [
      [0x0112, orientation],
      [0x0201, atA],
      [0x0202, a.length],
    ],
    ifd1,
  );
  write(
    ifd1,
    [
      [0x0201, atA + a.length],
      [0x0202, b.length],
    ],
    0,
  );
  out.set(a, atA);
  out.set(b, atA + a.length);
  return out;
}

describe("RAW preview", () => {
  it("takes the largest colour JPEG and the orientation", () => {
    const found = findRawPreview(raw(jpeg(160, 120), jpeg(6000, 4000), 6));
    expect(found).toMatchObject({ width: 6000, height: 4000, orientation: 6 });
  });

  it("ignores lossless JPEG, which is sensor data", () => {
    const found = findRawPreview(raw(jpeg(1600, 1200), jpeg(6000, 4000, 0xc3)));
    expect(found).toMatchObject({ width: 1600 });
  });

  it("returns null for damaged or foreign files", () => {
    expect(findRawPreview(new Uint8Array(4))).toBeNull();
    expect(findRawPreview(jpeg(2000, 1000))).toBeNull();
    expect(findRawPreview(raw(jpeg(2000, 1000), jpeg(10, 10)).subarray(0, 20))).toBeNull();
  });

  it("writes an orientation that can be read back and removed", () => {
    const taken = takeExif(withOrientation(jpeg(20, 10), 8));
    expect(taken.orientation).toBe(8);
    expect(taken.jpeg).toEqual(jpeg(20, 10));
  });

  it("converts an upright preview to a .jpg without re-encoding", async () => {
    const file = new File([raw(jpeg(160, 120), jpeg(3000, 2000))], "IMG_1.NEF");
    const out = await convertRawToJpeg(file);
    expect(out.name).toBe("IMG_1.jpg");
    expect(new Uint8Array(await out.arrayBuffer())).toEqual(jpeg(3000, 2000));
  });

  it("refuses a file holding only a thumbnail", async () => {
    const file = new File([raw(jpeg(160, 120), jpeg(320, 240))], "a.dng");
    await expect(convertRawToJpeg(file)).rejects.toThrow("no preview large enough");
  });

  it("accepts RAW by extension whatever type the system gives", () => {
    expect(isAcceptedFile({ name: "a.CR2", type: "image/x-canon-cr2" })).toBe(true);
    expect(isAcceptedFile({ name: "a.arw", type: "" })).toBe(true);
    expect(isAcceptedFile({ name: "a.txt", type: "" })).toBe(false);
  });
});
