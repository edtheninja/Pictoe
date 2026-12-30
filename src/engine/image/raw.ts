/**
 * RAW import, preview only. A camera RAW file carries a JPEG the camera rendered itself, and that
 * picture is what Pictoe opens; the sensor data is not developed. Covers the TIFF-based formats
 * DNG, CR2, NEF and ARW.
 */
import { checkImageSize } from "./limits";

export const RAW_EXTENSIONS = /\.(dng|cr2|nef|arw)$/i;
/** Anything smaller on its longest side is a thumbnail, not a photo worth editing. */
export const MIN_PREVIEW_EDGE = 1000;
const RAW_QUALITY = 0.95;
const MAX_IFDS = 64;

export class RawError extends Error {}

const TAG = {
  Compression: 0x0103,
  StripOffsets: 0x0111,
  Orientation: 0x0112,
  StripByteCounts: 0x0117,
  SubIfds: 0x014a,
  JpegOffset: 0x0201,
  JpegLength: 0x0202,
} as const;

export type RawPreview = {
  jpeg: Uint8Array;
  width: number;
  height: number;
  /** EXIF orientation recorded by the RAW file, or null if it records none. */
  orientation: number | null;
};

/** Size of an ordinary 8-bit colour JPEG, or null. Lossless JPEG (the sensor data) is refused. */
function colourJpegSize(j: Uint8Array): { width: number; height: number } | null {
  if (j[0] !== 0xff || j[1] !== 0xd8) return null;
  const be16 = (i: number) => ((j[i] ?? 0) << 8) | (j[i + 1] ?? 0);
  for (let i = 2; i + 9 < j.length;) {
    if (j[i] !== 0xff) return null;
    const marker = j[i + 1] ?? 0;
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xc2) {
      if (j[i + 4] !== 8 || j[i + 9] !== 3) return null;
      return { width: be16(i + 7), height: be16(i + 5) };
    }
    if ([0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf, 0xda].includes(marker)) {
      return null;
    }
    i += 2 + be16(i + 2);
  }
  return null;
}

/** The largest colour JPEG any of the file's directories points to. */
export function findRawPreview(b: Uint8Array): RawPreview | null {
  if (b.length < 8) return null;
  const little = b[0] === 0x49 && b[1] === 0x49;
  if (!little && !(b[0] === 0x4d && b[1] === 0x4d)) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (at: number) => view.getUint16(at, little);
  const u32 = (at: number) => view.getUint32(at, little);
  if (u16(2) !== 42) return null;

  const first = u32(4);
  const queue = [first];
  const seen = new Set<number>();
  let orientation: number | null = null;
  let best: Omit<RawPreview, "orientation"> | null = null;

  while (queue.length > 0 && seen.size < MAX_IFDS) {
    const ifd = queue.shift()!;
    if (ifd < 8 || ifd + 2 > b.length || seen.has(ifd)) continue;
    seen.add(ifd);
    const count = u16(ifd);
    const end = ifd + 2 + count * 12;
    if (end > b.length) continue;

    const tags = new Map<number, number[]>();
    for (let at = ifd + 2; at < end; at += 12) {
      const size = u16(at + 2) === 3 ? 2 : 4;
      const n = u32(at + 4);
      if (n < 1 || n > MAX_IFDS) continue;
      const from = n * size <= 4 ? at + 8 : u32(at + 8);
      if (from + n * size > b.length) continue;
      const values = Array.from({ length: n }, (_, i) =>
        size === 2 ? u16(from + i * 2) : u32(from + i * 4),
      );
      tags.set(u16(at), values);
    }

    const one = (tag: number) => {
      const values = tags.get(tag);
      return values?.length === 1 ? values[0]! : null;
    };
    if (ifd === first) orientation = one(TAG.Orientation);
    queue.push(...(tags.get(TAG.SubIfds) ?? []));
    if (end + 4 <= b.length) queue.push(u32(end));

    const places = [[one(TAG.JpegOffset), one(TAG.JpegLength)]];
    const compression = one(TAG.Compression);
    if (compression === 6 || compression === 7) {
      places.push([one(TAG.StripOffsets), one(TAG.StripByteCounts)]);
    }
    for (const [offset, length] of places) {
      if (offset == null || length == null || offset + length > b.length) continue;
      const jpeg = b.subarray(offset, offset + length);
      const size = colourJpegSize(jpeg);
      if (size && (!best || size.width * size.height > best.width * best.height)) {
        best = { jpeg, ...size };
      }
    }
  }
  return best && { ...best, orientation };
}

/** Removes the preview's own EXIF, returning the JPEG without it and the orientation it named. */
export function takeExif(jpeg: Uint8Array): { jpeg: Uint8Array; orientation: number | null } {
  for (let i = 2; i + 4 <= jpeg.length && jpeg[i] === 0xff && jpeg[i + 1] !== 0xda;) {
    const end = i + 2 + ((jpeg[i + 2]! << 8) | jpeg[i + 3]!);
    const isExif =
      jpeg[i + 1] === 0xe1 && String.fromCharCode(...jpeg.subarray(i + 4, i + 8)) === "Exif";
    if (isExif) {
      const tiff = jpeg.subarray(i + 10, end);
      const rest = new Uint8Array(jpeg.length - (end - i));
      rest.set(jpeg.subarray(0, i));
      rest.set(jpeg.subarray(end), i);
      return { jpeg: rest, orientation: tiffOrientation(tiff) };
    }
    i = end;
  }
  return { jpeg, orientation: null };
}

function tiffOrientation(t: Uint8Array): number | null {
  if (t.length < 10) return null;
  const view = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const little = t[0] === 0x49;
  const ifd = view.getUint32(4, little);
  if (ifd + 2 > t.length) return null;
  const count = view.getUint16(ifd, little);
  for (let i = 0, at = ifd + 2; i < count && at + 12 <= t.length; i++, at += 12) {
    if (view.getUint16(at, little) === TAG.Orientation) return view.getUint16(at + 8, little);
  }
  return null;
}

/** The JPEG with a minimal EXIF block holding only the orientation. */
export function withOrientation(jpeg: Uint8Array, orientation: number): Uint8Array<ArrayBuffer> {
  // prettier-ignore
  const exif = [
    0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
    0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ];
  const out = new Uint8Array(jpeg.length + exif.length);
  out.set(jpeg.subarray(0, 2));
  out.set(exif, 2);
  out.set(jpeg.subarray(2), 2 + exif.length);
  return out;
}

/** Draws the JPEG the right way up and saves it again. */
async function uprightJpeg(jpeg: Uint8Array<ArrayBuffer>): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([jpeg], { type: "image/jpeg" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new RawError("Pictoe couldn't rotate this photo in this browser.");
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", RAW_QUALITY),
    );
    if (!blob) throw new RawError("Pictoe couldn't rotate this photo in this browser.");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function convertRawToJpeg(file: File): Promise<File> {
  const preview = findRawPreview(new Uint8Array(await file.arrayBuffer()));
  if (!preview || Math.max(preview.width, preview.height) < MIN_PREVIEW_EDGE) {
    throw new RawError(
      "This RAW file has no preview large enough to edit. Export it as a JPG or TIFF from your camera software and try that.",
    );
  }
  const check = checkImageSize(preview.width, preview.height);
  if (!check.ok) throw new RawError(check.message);

  const own = takeExif(preview.jpeg);
  const orientation = preview.orientation ?? own.orientation ?? 1;
  // Upright already: the camera's JPEG is kept byte for byte (apart from its EXIF block).
  const picture =
    orientation >= 2 && orientation <= 8
      ? await uprightJpeg(withOrientation(own.jpeg, orientation))
      : new Blob([new Uint8Array(own.jpeg)], { type: "image/jpeg" });
  return new File([picture], `${file.name.replace(RAW_EXTENSIONS, "")}.jpg`, {
    type: "image/jpeg",
  });
}
