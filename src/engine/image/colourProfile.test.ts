import { describe, expect, it } from "vitest";
import {
  describeSourceColour,
  inflateZlib,
  readSourceColour,
  readSourceColourFromReader,
  tagAsSrgb,
  withSrgbTag,
  type SourceColour,
} from "./colourProfile";
import {
  MARKER,
  MAX_ICC_PIECE,
  buildIccSegments,
  buildSegment,
  findIccProfile,
  isIccSegment,
  readJpegLayout,
  withIccSegments,
} from "./jpegSegments";
import { crc32, findPngColour, withSrgbChunks } from "./pngChunks";
import { findWebpIcc } from "./webpChunks";
import { bytesReader } from "./rangeReader";
import { buildSrgbProfile } from "./iccProfile";
import { addPhotoInfo, readPhotoInfoAny } from "./photoInfo";
import {
  adobeJpeg,
  adobePng,
  adobeWebp,
  eciV4Jpeg,
  grayJpeg,
  prophotoJpeg,
  srgbChunkPng,
  srgbIccPng,
  adobeCompatProfile,
} from "./colourProfile.fixtures";
import {
  cameraBigEndian,
  canvasLossyWebp,
  canvasOutput,
  canvasPng,
  canvasAlphaPng,
} from "./photoInfo.fixtures";

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const bytes = (...n: number[]) => Uint8Array.from(n);
const read = (b: Uint8Array) => readSourceColourFromReader(bytesReader(b));
const ours = () => buildSrgbProfile();
const pictureOf = (jpeg: Uint8Array) => Array.from(jpeg.subarray(readJpegLayout(jpeg)!.scanStart));

type PngChunk = { type: string; raw: Uint8Array; data: Uint8Array };
function pngChunks(png: Uint8Array): PngChunk[] {
  const out: PngChunk[] = [];
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  for (let pos = 8; pos < png.length;) {
    const n = v.getUint32(pos, false);
    out.push({
      type: String.fromCharCode(...png.subarray(pos + 4, pos + 8)),
      raw: png.subarray(pos, pos + 12 + n),
      data: png.subarray(pos + 8, pos + 8 + n),
    });
    pos += 12 + n;
  }
  return out;
}

describe("reading a photo's colour profile", () => {
  it("finds a wide profile in a JPEG, a PNG and a WebP, with its name", async () => {
    for (const file of [adobeJpeg, adobePng, adobeWebp]) {
      expect(await read(file())).toEqual({
        kind: "wide",
        name: "Compatible with Adobe RGB (1998)",
      });
    }
    expect(await read(eciV4Jpeg())).toEqual({ kind: "wide", name: "eciRGB v2" });
    expect(await read(prophotoJpeg())).toEqual({ kind: "wide", name: "ProPhoto RGB" });
  });

  it("says sRGB for a real sRGB profile and for a PNG's sRGB chunk, and nothing for grey", async () => {
    expect(await read(srgbIccPng())).toEqual({ kind: "srgb" });
    expect(await read(srgbChunkPng())).toEqual({ kind: "srgb" });
    expect(await read(grayJpeg())).toEqual({ kind: "srgb" });
  });

  it("says none when there is no profile, in every format", async () => {
    for (const file of [
      canvasOutput,
      canvasPng,
      canvasAlphaPng,
      canvasLossyWebp,
      cameraBigEndian,
    ]) {
      expect(await read(file())).toEqual({ kind: "none" });
    }
    expect(await read(new Uint8Array())).toEqual({ kind: "none" });
    expect(await read(bytes(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16))).toEqual({
      kind: "none",
    });
  });

  it("reads by what the file is, from a Blob, whatever its declared type", async () => {
    const blob = new Blob([adobeJpeg() as BlobPart], { type: "image/png" });
    expect(await readSourceColour(blob)).toMatchObject({ kind: "wide" });
  });

  it("says unreadable, and claims nothing, when a profile is there but can't be read", async () => {
    // a PNG whose iCCP data is not zlib
    const png = adobePng();
    const chunks = pngChunks(png);
    const i = chunks.findIndex((c) => c.type === "iCCP");
    const bad = chunks[i]!.raw.slice();
    bad.fill(0x55, 8 + 40); // wreck the compressed data (past the name)
    const damaged = concat(png.subarray(0, 8), ...chunks.map((c, k) => (k === i ? bad : c.raw)));
    expect(await read(damaged)).toEqual({ kind: "unreadable" });
    // a JPEG with only one of two promised profile pieces
    const pieces = buildIccSegments(new Uint8Array(MAX_ICC_PIECE + 100).fill(7));
    const partial = withIccSegments(canvasOutput(), [pieces[0]!]);
    expect(await read(partial)).toEqual({ kind: "unreadable" });
    // a profile that isn't one
    const notIcc = withIccSegments(canvasOutput(), buildIccSegments(new Uint8Array(500).fill(1)));
    expect(await read(notIcc)).toEqual({ kind: "unreadable" });
  });

  it("never throws on randomly damaged files", async () => {
    let seed = 2024;
    const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    for (const base of [adobeJpeg(), adobePng(), adobeWebp(), srgbIccPng(), eciV4Jpeg()]) {
      for (let round = 0; round < 150; round++) {
        const f = base.slice();
        for (let k = 0; k < 1 + Math.floor(rand() * 6); k++)
          f[Math.floor(rand() * f.length)] = Math.floor(rand() * 256);
        const cut = rand() < 0.25 ? f.subarray(0, Math.floor(rand() * f.length)) : f;
        const result = await read(cut);
        expect(["none", "srgb", "wide", "other", "unreadable"]).toContain(result.kind);
      }
    }
  });
});

describe("what to tell the person", () => {
  it("says nothing when there is nothing to tell", () => {
    for (const c of [
      { kind: "none" },
      { kind: "srgb" },
      { kind: "unreadable" },
    ] as SourceColour[]) {
      expect(describeSourceColour(c)).toBeNull();
    }
    expect(describeSourceColour(undefined)).toBeNull();
  });
  it("names a wide profile, or says wide-gamut when it has no name", () => {
    expect(describeSourceColour({ kind: "wide", name: "Display P3" })).toContain(
      "the Display P3 colour profile",
    );
    expect(describeSourceColour({ kind: "wide", name: null })).toContain(
      "a wide-gamut colour profile",
    );
    expect(describeSourceColour({ kind: "wide", name: "X" })).toContain("sRGB");
  });
  it("says another profile was converted", () => {
    expect(describeSourceColour({ kind: "other", name: "Foo" })).toBe(
      "This photo has its own colour profile (Foo). Pictoe works in sRGB, so its colours are converted.",
    );
    expect(describeSourceColour({ kind: "other", name: null })).not.toContain("()");
  });
});

describe("JPEG colour profile segments", () => {
  it("finds the profile of a real JPEG, whole", () => {
    const file = adobeJpeg();
    const found = findIccProfile(file, readJpegLayout(file)!)!;
    expect(Array.from(found)).toEqual(Array.from(adobeCompatProfile()));
  });

  it("splits a big profile over numbered segments and puts it back together", () => {
    const big = Uint8Array.from({ length: MAX_ICC_PIECE * 2 + 1234 }, (_, i) => (i * 7) & 0xff);
    const segments = buildIccSegments(big);
    expect(segments).toHaveLength(3);
    expect(segments.every((s) => s.length <= 0xffff + 2)).toBe(true);
    const jpeg = withIccSegments(canvasOutput(), segments);
    expect(Array.from(findIccProfile(jpeg, readJpegLayout(jpeg)!)!)).toEqual(Array.from(big));
  });

  it("puts them back together even when they are out of order", () => {
    const big = Uint8Array.from({ length: MAX_ICC_PIECE + 500 }, (_, i) => (i * 13) & 0xff);
    const [a, b] = buildIccSegments(big);
    const jpeg = withIccSegments(canvasOutput(), [b!, a!]); // 2 before 1
    expect(Array.from(findIccProfile(jpeg, readJpegLayout(jpeg)!)!)).toEqual(Array.from(big));
  });

  it("refuses pieces that don't add up", () => {
    const big = new Uint8Array(MAX_ICC_PIECE + 10).fill(3);
    const [a, b] = buildIccSegments(big);
    const layout = (f: Uint8Array) => readJpegLayout(f)!;
    const missing = withIccSegments(canvasOutput(), [a!]);
    expect(findIccProfile(missing, layout(missing))).toBeNull();
    const twice = withIccSegments(canvasOutput(), [a!, a!]);
    expect(findIccProfile(twice, layout(twice))).toBeNull();
    const none = canvasOutput();
    expect(findIccProfile(none, layout(none))).toBeNull();
    expect(b).toBeDefined();
  });

  it("refuses pieces that disagree about how many there are", () => {
    const [a, b] = buildIccSegments(new Uint8Array(MAX_ICC_PIECE + 10).fill(3));
    const liar = b!.slice();
    liar[4 + 12 + 1] = 3; // the second piece says "of 3"
    const jpeg = withIccSegments(canvasOutput(), [a!, liar]);
    expect(findIccProfile(jpeg, readJpegLayout(jpeg)!)).toBeNull();
  });

  it("refuses a profile too big for 255 pieces", () => {
    expect(() => buildIccSegments(new Uint8Array(MAX_ICC_PIECE * 255 + 1))).toThrow(RangeError);
    expect(buildIccSegments(new Uint8Array(0))).toHaveLength(1);
  });

  it("recognises only profile segments", () => {
    const file = withIccSegments(canvasOutput(), buildIccSegments(ours()));
    const layout = readJpegLayout(file)!;
    expect(layout.segments.filter((s) => isIccSegment(file, s))).toHaveLength(1);
    const other = withIccSegments(canvasOutput(), [
      buildSegment(MARKER.APP2, ascii("MPF\0 not a profile")),
    ]);
    expect(readJpegLayout(other)!.segments.filter((s) => isIccSegment(other, s))).toHaveLength(0);
  });

  it("puts the profile after the JFIF and EXIF segments", async () => {
    const info = (await readPhotoInfoAny(cameraBigEndian()))!;
    const withInfo = addPhotoInfo(canvasOutput(), info, {
      width: 40,
      height: 30,
      includeLocation: false,
    });
    const out = withIccSegments(withInfo, buildIccSegments(ours()));
    const markers = readJpegLayout(out)!.segments.map((s) => s.marker);
    expect(markers.slice(0, 3)).toEqual([MARKER.APP0, MARKER.APP1, MARKER.APP2]); // JFIF, EXIF, profile
    expect(pictureOf(out)).toEqual(pictureOf(canvasOutput()));
  });

  it("replaces a profile the file already had, so there is exactly one", () => {
    const out = withIccSegments(adobeJpeg(), buildIccSegments(ours()));
    const layout = readJpegLayout(out)!;
    expect(layout.segments.filter((s) => isIccSegment(out, s))).toHaveLength(1);
    expect(Array.from(findIccProfile(out, layout)!)).toEqual(Array.from(ours()));
    expect(pictureOf(out)).toEqual(pictureOf(adobeJpeg()));
  });

  it("hands back the same bytes when it isn't a JPEG it can walk", () => {
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0);
    expect(withIccSegments(png, buildIccSegments(ours()))).toBe(png);
  });
});

describe("PNG colour chunks", () => {
  it("finds an embedded profile (still compressed) and its name", async () => {
    const colour = await findPngColour(bytesReader(adobePng()));
    expect(colour.iccp?.name).toBeTruthy();
    expect(colour.iccp!.compressed.length).toBeGreaterThan(10);
    expect(colour.srgb).toBe(false);
  });
  it("finds an sRGB chunk, and nothing in an untagged PNG", async () => {
    expect((await findPngColour(bytesReader(srgbChunkPng()))).srgb).toBe(true);
    expect(await findPngColour(bytesReader(canvasPng()))).toEqual({ srgb: false, iccp: null });
  });
  it("ignores colour chunks that come after the picture data, where they are not allowed", async () => {
    const png = canvasPng();
    const chunks = pngChunks(png);
    const iend = chunks.at(-1)!;
    const late = concat(
      png.subarray(0, png.length - iend.raw.length),
      Uint8Array.of(0, 0, 0, 1),
      ascii("sRGB"),
      Uint8Array.of(0, 0, 0, 0, 0),
      iend.raw,
    );
    expect((await findPngColour(bytesReader(late))).srgb).toBe(false);
  });

  describe("withSrgbChunks", () => {
    it("writes gAMA, cHRM and sRGB right after the header, with valid CRCs", () => {
      const chunks = pngChunks(withSrgbChunks(canvasPng()));
      expect(chunks.map((c) => c.type).slice(0, 4)).toEqual(["IHDR", "gAMA", "cHRM", "sRGB"]);
      for (const c of chunks.slice(1, 4)) {
        const stored = new DataView(c.raw.buffer, c.raw.byteOffset).getUint32(
          c.raw.length - 4,
          false,
        );
        expect(stored).toBe(crc32(c.raw.subarray(4, c.raw.length - 4)));
      }
      const v = (c: PngChunk) => new DataView(c.data.buffer, c.data.byteOffset, c.data.byteLength);
      expect(v(chunks[1]!).getUint32(0, false)).toBe(45455);
      expect(Array.from({ length: 8 }, (_, i) => v(chunks[2]!).getUint32(i * 4, false))).toEqual([
        31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000,
      ]);
      expect(chunks[3]!.data[0]).toBe(0);
    });

    it("replaces every other colour statement, so the PNG says one thing", () => {
      for (const file of [adobePng, srgbIccPng, srgbChunkPng]) {
        const types = pngChunks(withSrgbChunks(file())).map((c) => c.type);
        for (const t of ["iCCP", "sRGB", "gAMA", "cHRM"])
          expect(types.filter((x) => x === t)).toHaveLength(t === "iCCP" ? 0 : 1);
      }
    });

    it("leaves every other chunk byte for byte as it was", () => {
      for (const file of [canvasPng, canvasAlphaPng, adobePng]) {
        const keep = new Set(["iCCP", "sRGB", "gAMA", "cHRM"]);
        const before = pngChunks(file())
          .filter((c) => !keep.has(c.type))
          .map((c) => Array.from(c.raw));
        const after = pngChunks(withSrgbChunks(file()))
          .filter((c) => !keep.has(c.type))
          .map((c) => Array.from(c.raw));
        expect(after).toEqual(before);
      }
    });

    it("is idempotent, and hands back the same bytes for a non-PNG", () => {
      const once = withSrgbChunks(canvasPng());
      expect(Array.from(withSrgbChunks(once))).toEqual(Array.from(once));
      const jpeg = canvasOutput();
      expect(withSrgbChunks(jpeg)).toBe(jpeg);
      const truncated = canvasPng().subarray(0, 40);
      expect(withSrgbChunks(truncated)).toBe(truncated);
    });
  });
});

describe("WebP colour profile", () => {
  it("finds the profile of a real WebP, and nothing in one without", async () => {
    expect(Array.from((await findWebpIcc(bytesReader(adobeWebp())))!)).toEqual(
      Array.from(adobeCompatProfile()),
    );
    expect(await findWebpIcc(bytesReader(canvasLossyWebp()))).toBeNull();
  });
  it("finds nothing in a damaged file", async () => {
    expect(await findWebpIcc(bytesReader(adobeWebp().subarray(0, 30)))).toBeNull();
  });
});

describe("inflateZlib", () => {
  const deflate = async (data: Uint8Array) => {
    const s = new CompressionStream("deflate");
    const w = s.writable.getWriter();
    void w.write(data as BufferSource);
    void w.close();
    return new Uint8Array(await new Response(s.readable).arrayBuffer());
  };
  it("inflates zlib data", async () => {
    const original = Uint8Array.from({ length: 5000 }, (_, i) => i % 251);
    expect(Array.from((await inflateZlib(await deflate(original), 1_000_000))!)).toEqual(
      Array.from(original),
    );
  });
  it("gives null for damaged data, and for output bigger than allowed", async () => {
    expect(await inflateZlib(bytes(1, 2, 3, 4, 5, 6, 7, 8), 1000)).toBeNull();
    expect(await inflateZlib(await deflate(new Uint8Array(100_000)), 1000)).toBeNull();
    expect(await inflateZlib(new Uint8Array(), 1000)).toBeNull();
  });
});

describe("tagAsSrgb", () => {
  it("embeds the sRGB profile in a JPEG, after the other metadata, leaving the picture alone", () => {
    const out = tagAsSrgb(canvasOutput());
    const layout = readJpegLayout(out)!;
    expect(Array.from(findIccProfile(out, layout)!)).toEqual(Array.from(ours()));
    expect(layout.segments.filter((s) => isIccSegment(out, s))).toHaveLength(1);
    expect(pictureOf(out)).toEqual(pictureOf(canvasOutput()));
  });

  it("replaces another profile, so a photo that came in as Adobe RGB leaves as sRGB", () => {
    const out = tagAsSrgb(adobeJpeg());
    expect(Array.from(findIccProfile(out, readJpegLayout(out)!)!)).toEqual(Array.from(ours()));
  });

  it("tags a PNG with the sRGB chunk", async () => {
    expect(await read(tagAsSrgb(canvasPng()))).toEqual({ kind: "srgb" });
    expect(pngChunks(tagAsSrgb(canvasPng())).some((c) => c.type === "sRGB")).toBe(true);
  });

  it("leaves a WebP as it is: no profile means sRGB there", () => {
    const webp = canvasLossyWebp();
    expect(tagAsSrgb(webp)).toBe(webp);
  });

  it("hands back the very same bytes for anything else, and never throws", () => {
    const gif = bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0);
    expect(tagAsSrgb(gif)).toBe(gif);
    const empty = new Uint8Array();
    expect(tagAsSrgb(empty)).toBe(empty);
  });

  it("is idempotent", () => {
    for (const file of [canvasOutput, canvasPng]) {
      const once = tagAsSrgb(file());
      expect(Array.from(tagAsSrgb(once))).toEqual(Array.from(once));
    }
  });

  it("gives the same file whether the photo info or the colour tag is added first", async () => {
    const info = (await readPhotoInfoAny(cameraBigEndian()))!;
    const opts = { width: 40, height: 30, includeLocation: false };
    for (const file of [canvasOutput, canvasPng]) {
      const a = tagAsSrgb(addPhotoInfo(file(), info, opts));
      const b = addPhotoInfo(tagAsSrgb(file()), info, opts);
      expect(Array.from(a)).toEqual(Array.from(b));
    }
  });
});

describe("withSrgbTag", () => {
  it("tags a Blob and keeps its type, and gives the same Blob back when nothing changes", async () => {
    const jpeg = new Blob([canvasOutput() as BlobPart], { type: "image/jpeg" });
    const tagged = await withSrgbTag(jpeg);
    expect(tagged).not.toBe(jpeg);
    expect(tagged.type).toBe("image/jpeg");
    expect(await readSourceColour(tagged)).toEqual({ kind: "srgb" });
    const webp = new Blob([canvasLossyWebp() as BlobPart], { type: "image/webp" });
    expect(await withSrgbTag(webp)).toBe(webp);
  });
});
