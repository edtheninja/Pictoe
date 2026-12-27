import { describe, expect, it } from "vitest";
import { carryPhotoInfo, heifExifTiff } from "./carryPhotoInfo";
import { cameraLittleEndian, canvasOutput } from "./photoInfo.fixtures";
import { buildPhotoInfoTiff, hasLocation, readPhotoInfo, readPhotoInfoAny } from "./photoInfo";

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const box = (name: string, ...parts: number[][]) => {
  const body = parts.flat();
  return [...u32(8 + body.length), ...text(name), ...body];
};

/** A HEIF with one Exif item, its data placed after the header boxes. */
function heif(tiff: Uint8Array) {
  const item = [...u32(0), ...tiff];
  const build = (offset: number) => [
    ...box("ftyp", text("heic"), u32(0), text("mif1")),
    ...box(
      "meta",
      u32(0),
      box("iinf", u32(0), u16(1), box("infe", [2, 0, 0, 0], u16(1), u16(0), text("Exif"), [0])),
      box(
        "iloc",
        u32(0),
        [0x44, 0x00],
        u16(1),
        u16(1),
        u16(0),
        u16(1),
        u32(offset),
        u32(item.length),
      ),
    ),
  ];
  return new Uint8Array([...build(build(0).length + 8), ...box("mdat", item)]);
}

const sample = async () => {
  const info = (await readPhotoInfoAny(cameraLittleEndian()))!;
  const tiff = buildPhotoInfoTiff(info, { width: 40, height: 30, includeLocation: true })!;
  return { info, tiff };
};
const converted = () => new File([canvasOutput() as BlobPart], "a.jpg", { type: "image/jpeg" });

describe("camera information through conversion", () => {
  it("is found in a HEIC", async () => {
    const { tiff } = await sample();
    expect(heifExifTiff(heif(tiff))).toEqual(tiff);
    expect(heifExifTiff(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it.each(["heic", "tiff"] as const)("is copied from a %s, location included", async (kind) => {
    const { info, tiff } = await sample();
    const original = new Blob([(kind === "heic" ? heif(tiff) : tiff) as BlobPart]);
    const out = await carryPhotoInfo(original, converted(), kind, { width: 40, height: 30 });
    const read = (await readPhotoInfo(out))!;
    expect(hasLocation(read)).toBe(hasLocation(info));
    expect(out.name).toBe("a.jpg");
  });

  it("leaves the converted photo alone when there is nothing to copy", async () => {
    const file = converted();
    const out = await carryPhotoInfo(new Blob(["no"]), file, "heic", { width: 1, height: 1 });
    expect(out).toBe(file);
  });
});
