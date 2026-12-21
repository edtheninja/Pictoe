/**
 * TIFF import (FR-04). Browsers can't draw a TIFF, so Pictoe converts one to a lossless PNG when it
 * is opened, and everything after that (editing, saving, thumbnails, export, batch) works on the
 * PNG as it does for any photo. The decoder (utif, MIT) is only fetched when a TIFF is opened.
 *
 * What it handles: ordinary TIFFs (uncompressed, LZW, PackBits, Deflate, JPEG-compressed), 8 and
 * 16 bits per channel, grey or colour, with or without alpha, and the file's own rotation. Only the
 * first page is used. What it does not: BigTIFF, and colour profiles (the picture is taken as sRGB).
 * Its size is read from the header and checked BEFORE any pixel is decoded.
 */
import { checkImageSize, describeSize } from "./limits";

/** TIFFs decode to 4 bytes a pixel in memory, several times over, so they get a lower ceiling. */
export const TIFF_MAX_PIXELS = 50_000_000;

export class TiffError extends Error {}

export type TiffInfo = { width: number; height: number; orientation: number };
type Layout = { little: boolean; ifdOffset: number };

const TAG_WIDTH = 256;
const TAG_HEIGHT = 257;
const TAG_ORIENTATION = 274;
const TYPE_SHORT = 3;
const TYPE_LONG = 4;

/** The 8-byte header: byte order ("II" or "MM"), the TIFF number 42, and where the first directory is. */
export function parseTiffHeader(b: Uint8Array): Layout | "bigtiff" | null {
  if (b.length < 8) return null;
  const little = b[0] === 0x49 && b[1] === 0x49;
  const big = b[0] === 0x4d && b[1] === 0x4d;
  if (!little && !big) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const magic = view.getUint16(2, little);
  if (magic === 43) return "bigtiff";
  if (magic !== 42) return null;
  return { little, ifdOffset: view.getUint32(4, little) };
}

/** Width, height and rotation from the first directory (`b` starts at the directory). */
export function parseTiffDirectory(b: Uint8Array, little: boolean): TiffInfo | null {
  if (b.length < 2) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const count = view.getUint16(0, little);
  let width = 0;
  let height = 0;
  let orientation = 1;
  for (let i = 0; i < count; i++) {
    const at = 2 + i * 12;
    if (at + 12 > b.length) break;
    const tag = view.getUint16(at, little);
    if (tag !== TAG_WIDTH && tag !== TAG_HEIGHT && tag !== TAG_ORIENTATION) continue;
    const type = view.getUint16(at + 2, little);
    const value =
      type === TYPE_SHORT
        ? view.getUint16(at + 8, little)
        : type === TYPE_LONG
          ? view.getUint32(at + 8, little)
          : 0;
    if (tag === TAG_WIDTH) width = value;
    else if (tag === TAG_HEIGHT) height = value;
    else if (value >= 1 && value <= 8) orientation = value;
  }
  return width > 0 && height > 0 ? { width, height, orientation } : null;
}

/** Whether the first bytes are a TIFF header (either byte order, classic or BigTIFF). */
export function looksLikeTiff(head: Uint8Array): boolean {
  return parseTiffHeader(head) !== null;
}

/** Reads the size and rotation of a TIFF by reading only its header and first directory. */
export async function readTiffInfo(blob: Blob): Promise<TiffInfo> {
  const header = parseTiffHeader(new Uint8Array(await blob.slice(0, 8).arrayBuffer()));
  if (header === "bigtiff") {
    throw new TiffError(
      "This is a BigTIFF file, which Pictoe can't open yet. Save it as a regular TIFF, JPG or PNG.",
    );
  }
  if (!header) throw new TiffError("Pictoe couldn't read this TIFF. It may be damaged.");
  // A directory has at most 65,535 entries of 12 bytes; read what is there, bounded.
  const dir = new Uint8Array(
    await blob.slice(header.ifdOffset, header.ifdOffset + 2 + 12 * 512).arrayBuffer(),
  );
  const info = parseTiffDirectory(dir, header.little);
  if (!info) throw new TiffError("Pictoe couldn't read this TIFF. It may be damaged.");
  return info;
}

/** Checks a TIFF's size against the limits for TIFFs (which are stricter than for other photos). */
export function checkTiffSize(
  width: number,
  height: number,
): { ok: true } | { ok: false; message: string } {
  const general = checkImageSize(width, height);
  if (!general.ok) return general;
  if (width * height > TIFF_MAX_PIXELS) {
    return {
      ok: false,
      message: `This TIFF is ${describeSize(width, height)}. Pictoe can convert TIFFs up to about 50 megapixels. Save a smaller copy, or export it as a JPG or PNG first.`,
    };
  }
  return { ok: true };
}

/**
 * How to draw a picture so it appears the way up its TIFF orientation tag says (the same eight
 * values as EXIF): the canvas size after turning, and the transform [a, b, c, d, e, f] to draw with.
 */
export function orientationTransform(orientation: number, w: number, h: number) {
  switch (orientation) {
    case 2:
      return { width: w, height: h, matrix: [-1, 0, 0, 1, w, 0] as const };
    case 3:
      return { width: w, height: h, matrix: [-1, 0, 0, -1, w, h] as const };
    case 4:
      return { width: w, height: h, matrix: [1, 0, 0, -1, 0, h] as const };
    case 5:
      return { width: h, height: w, matrix: [0, 1, 1, 0, 0, 0] as const };
    case 6:
      return { width: h, height: w, matrix: [0, 1, -1, 0, h, 0] as const };
    case 7:
      return { width: h, height: w, matrix: [0, -1, -1, 0, h, w] as const };
    case 8:
      return { width: h, height: w, matrix: [0, -1, 1, 0, 0, w] as const };
    default:
      return { width: w, height: h, matrix: [1, 0, 0, 1, 0, 0] as const };
  }
}

/**
 * Where the picture's data ends, from the strip (or tile) offsets and byte counts the decoder read:
 * the furthest end of any piece. Null when the file doesn't say. A file that is shorter than this has
 * been cut off, and decoding it would quietly give a black or partial picture.
 */
export function dataExtent(ifd: { [tag: string]: unknown }): number | null {
  const offsets = (ifd["t273"] ?? ifd["t324"]) as ArrayLike<number> | undefined; // strips, or tiles
  const counts = (ifd["t279"] ?? ifd["t325"]) as ArrayLike<number> | undefined;
  if (!offsets || !counts) return null;
  let end = 0;
  const n = Math.min(offsets.length, counts.length);
  for (let i = 0; i < n; i++) end = Math.max(end, offsets[i]! + counts[i]!);
  return n > 0 ? end : null;
}

const INCOMPLETE =
  "This TIFF is incomplete: the file ends before all of the picture is there. Copy or export it again and retry.";

/** The name with its extension replaced, for the PNG the TIFF becomes. */
const pngName = (name: string) => name.replace(/\.tiff?$/i, "") + ".png";

/** Converts a TIFF file to a lossless PNG file (the original is not kept). Throws TiffError. */
export async function convertTiffToPng(file: File): Promise<File> {
  const info = await readTiffInfo(file);
  const size = checkTiffSize(info.width, info.height);
  if (!size.ok) throw new TiffError(size.message);

  let rgba: Uint8Array;
  let width: number;
  let height: number;
  try {
    const mod = await import("utif");
    const UTIF = (mod as unknown as { default?: typeof mod }).default ?? mod;
    const buffer = await file.arrayBuffer();
    const ifds = UTIF.decode(buffer);
    const first = ifds[0];
    if (!first) throw new Error("no image");
    const end = dataExtent(first as unknown as { [tag: string]: unknown });
    if (end !== null && end > buffer.byteLength) throw new TiffError(INCOMPLETE);
    // The library takes the list of directories as a third argument; its typings leave that out.
    (UTIF.decodeImage as (b: ArrayBuffer, i: unknown, all?: unknown) => void)(buffer, first, ifds);
    rgba = UTIF.toRGBA8(first);
    width = first.width;
    height = first.height;
    if (!width || !height || rgba.length < width * height * 4) throw new Error("empty");
  } catch (error) {
    if (error instanceof TiffError) throw error;
    throw new TiffError(
      "Pictoe couldn't read this TIFF. It may use a format Pictoe doesn't support, or be damaged. Save it as a JPG or PNG and try again.",
    );
  }

  const source = document.createElement("canvas");
  source.width = width;
  source.height = height;
  const sctx = source.getContext("2d");
  if (!sctx) throw new TiffError("Pictoe couldn't convert this TIFF in this browser.");
  sctx.putImageData(
    new ImageData(
      new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, width * height * 4),
      width,
      height,
    ),
    0,
    0,
  );

  const turned = orientationTransform(info.orientation, width, height);
  const target = document.createElement("canvas");
  target.width = turned.width;
  target.height = turned.height;
  const tctx = target.getContext("2d");
  if (!tctx) throw new TiffError("Pictoe couldn't convert this TIFF in this browser.");
  const [a, b, c, d, e, f] = turned.matrix;
  tctx.setTransform(a, b, c, d, e, f);
  tctx.drawImage(source, 0, 0);

  const blob = await new Promise<Blob | null>((resolve) => target.toBlob(resolve, "image/png"));
  if (!blob) throw new TiffError("Pictoe couldn't convert this TIFF in this browser.");
  return new File([blob], pngName(file.name), { type: "image/png" });
}
