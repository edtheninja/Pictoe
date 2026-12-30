/**
 * HEIC, RAW and TIFF photos are converted when opened, and the new picture would lose the camera's
 * information. This copies it across, so Export can offer "Keep photo info" for them too. Export
 * still writes none unless asked.
 */
import { parsePhotoInfo, withPhotoInfo } from "./photoInfo";

const u = (b: Uint8Array, at: number, size: number) => {
  let value = 0;
  for (let i = 0; i < size; i++) value = value * 256 + (b[at + i] ?? 0);
  return value;
};
const type = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

/** The boxes between two positions, as [type, start of contents, end]. */
function boxes(b: Uint8Array, from: number, to: number): [string, number, number][] {
  const found: [string, number, number][] = [];
  for (let at = from; at + 8 <= to;) {
    const size = u(b, at, 4) || to - at;
    if (size < 8 || at + size > to) break;
    found.push([type(b, at + 4), at + 8, at + size]);
    at += size;
  }
  return found;
}

/** The camera information of a HEIF file, which is stored as an item holding a TIFF structure. */
export function heifExifTiff(b: Uint8Array): Uint8Array | null {
  const meta = boxes(b, 0, b.length).find(([t]) => t === "meta");
  if (!meta) return null;
  const inside = boxes(b, meta[1] + 4, meta[2]);
  const iinf = inside.find(([t]) => t === "iinf");
  const iloc = inside.find(([t]) => t === "iloc");
  if (!iinf || !iloc) return null;

  const entriesStart = iinf[1] + 4 + (b[iinf[1]] === 0 ? 2 : 4);
  let exifId: number | null = null;
  for (const [t, start] of boxes(b, entriesStart, iinf[2])) {
    const version = b[start]!;
    if (t !== "infe" || version < 2) continue;
    const idSize = version === 2 ? 2 : 4;
    if (type(b, start + 4 + idSize + 2) === "Exif") exifId = u(b, start + 4, idSize);
  }
  if (exifId === null) return null;

  const version = b[iloc[1]]!;
  let at = iloc[1] + 4;
  const offsetSize = b[at]! >> 4;
  const lengthSize = b[at]! & 15;
  const baseSize = b[at + 1]! >> 4;
  const indexSize = version === 0 ? 0 : b[at + 1]! & 15;
  at += 2;
  const idSize = version === 2 ? 4 : 2;
  const items = u(b, at, idSize);
  at += idSize;
  for (let i = 0; i < items && at < iloc[2]; i++) {
    const id = u(b, at, idSize);
    at += idSize;
    const method = version === 0 ? 0 : u(b, at, 2) & 15;
    at += (version === 0 ? 0 : 2) + 2; // construction method, data reference
    const base = u(b, at, baseSize);
    at += baseSize;
    const extents = u(b, at, 2);
    at += 2;
    const first = { offset: 0, length: 0 };
    for (let e = 0; e < extents; e++) {
      at += indexSize;
      if (e === 0) {
        first.offset = u(b, at, offsetSize);
        first.length = u(b, at + offsetSize, lengthSize);
      }
      at += offsetSize + lengthSize;
    }
    if (id !== exifId) continue;
    // Only data kept in the file itself, in one piece, is read.
    if (method !== 0 || extents !== 1) return null;
    const start = base + first.offset;
    // The item begins with the distance to the TIFF header.
    const tiff = start + 4 + u(b, start, 4);
    const end = start + first.length;
    return tiff < end && end <= b.length ? b.subarray(tiff, end) : null;
  }
  return null;
}

/** `converted` with the original's camera information, or unchanged if there is none to copy. */
export async function carryPhotoInfo(
  original: Blob,
  converted: File,
  kind: "heic" | "raw" | "tiff",
  size: { width: number; height: number },
): Promise<File> {
  try {
    const bytes = new Uint8Array(await original.arrayBuffer());
    const tiff = kind === "heic" ? heifExifTiff(bytes) : bytes;
    const info = tiff && parsePhotoInfo(tiff);
    if (!info) return converted;
    // The stored copy keeps the location, like a JPEG as it arrives; Export asks before writing it.
    const out = await withPhotoInfo(converted, info, { ...size, includeLocation: true });
    return out === converted ? converted : new File([out], converted.name, { type: out.type });
  } catch {
    return converted;
  }
}
