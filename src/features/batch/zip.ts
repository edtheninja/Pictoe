/**
 * A zip file from a list of finished photos. Pure: no React, no DOM.
 *
 * The files are stored as they are, not compressed again: JPG, PNG and WebP are already
 * compressed, so squeezing them gains almost nothing and costs time. A stored zip is also a very
 * simple format, which is what makes writing it here (rather than pulling in a library) safe.
 *
 * Memory: each file is read once, to work out its checksum, and let go of straight after. The zip
 * itself refers to the files rather than copying them, so building it never holds a second copy
 * of every photo.
 *
 * Limits of the classic zip format, checked rather than assumed: 65,535 files, and no file or
 * whole archive of 4 GiB or more. A batch is at most 50 photos in memory, far below either.
 */
import { crc32 } from "@/engine/image/pngChunks";

export type ZipEntry = { name: string; blob: Blob };

const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;

const encoder = new TextEncoder();

/** Zip stores dates the way MS-DOS did: two-second steps, from 1980. */
function dosDateTime(date: Date): { time: number; day: number } {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** A name that will unpack as one file in the folder, whatever program opens the zip. */
function checkName(name: string): void {
  const problem =
    name === "" || name === "." || name === ".."
      ? "is empty"
      : /[/\\]/.test(name)
        ? "contains a slash"
        : Array.from(name).some((ch) => ch.codePointAt(0)! < 0x20 || ch.codePointAt(0) === 0x7f)
          ? "contains a control character"
          : encoder.encode(name).length > 0xffff
            ? "is too long"
            : null;
  if (problem) throw new Error(`Can't put "${name}" in a zip: the name ${problem}.`);
}

export async function buildZip(
  entries: readonly ZipEntry[],
  when: Date = new Date(),
): Promise<Blob> {
  if (entries.length > MAX_ENTRIES) throw new Error("Too many files for one zip.");
  const seen = new Set<string>();
  for (const { name } of entries) {
    checkName(name);
    // The computer the zip is opened on may not tell "A.jpg" from "a.jpg", and would overwrite one.
    if (seen.has(name.toLowerCase())) throw new Error(`Can't put "${name}" in a zip twice.`);
    seen.add(name.toLowerCase());
  }

  const { time, day } = dosDateTime(when);
  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;

  for (const { name, blob } of entries) {
    const nameBytes = encoder.encode(name);
    if (blob.size > MAX_BYTES) throw new Error(`"${name}" is too large for a zip.`);
    // Read once for the checksum, then let the bytes go.
    const crc = crc32(new Uint8Array(await blob.arrayBuffer())) >>> 0;

    const localBytes = new Uint8Array(30 + nameBytes.length);
    const local = new DataView(localBytes.buffer);
    local.setUint32(0, 0x04034b50, true); // local file header
    local.setUint16(4, 20, true); // version needed to unpack
    local.setUint16(6, 0x0800, true); // the name is UTF-8
    local.setUint16(8, 0, true); // method 0: stored
    local.setUint16(10, time, true);
    local.setUint16(12, day, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, blob.size, true); // compressed size
    local.setUint32(22, blob.size, true); // uncompressed size
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true); // no extra field
    localBytes.set(nameBytes, 30);

    const entryBytes = new Uint8Array(46 + nameBytes.length);
    const entry = new DataView(entryBytes.buffer);
    entry.setUint32(0, 0x02014b50, true); // central directory header
    entry.setUint16(4, 20, true); // made by
    entry.setUint16(6, 20, true); // version needed to unpack
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(10, 0, true);
    entry.setUint16(12, time, true);
    entry.setUint16(14, day, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, blob.size, true);
    entry.setUint32(24, blob.size, true);
    entry.setUint16(28, nameBytes.length, true);
    // 30 extra field length, 32 comment length, 34 disk number, 36 and 38 attributes: all 0
    entry.setUint32(42, offset, true); // where this file's header starts
    entryBytes.set(nameBytes, 46);

    parts.push(localBytes, blob);
    central.push(entryBytes);
    offset += local.byteLength + blob.size;
    if (offset > MAX_BYTES) throw new Error("These photos are too large for one zip.");
  }

  const directorySize = central.reduce((sum, c) => sum + c.byteLength, 0);
  if (offset + directorySize + 22 > MAX_BYTES)
    throw new Error("These photos are too large for one zip.");
  const endBytes = new Uint8Array(22);
  const end = new DataView(endBytes.buffer);
  end.setUint32(0, 0x06054b50, true); // end of central directory
  end.setUint16(8, entries.length, true); // entries in this disk
  end.setUint16(10, entries.length, true); // entries in all
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true); // where the directory starts
  // 4 and 6 disk numbers, 20 comment length: all 0

  return new Blob([...parts, ...central, endBytes], { type: "application/zip" });
}
