import { describe, expect, it } from "vitest";
import { crc32 } from "@/engine/image/pngChunks";
import { buildZip } from "./zip";

/**
 * The writer is checked against a small reader written separately here, which follows the zip
 * format's own layout (end record, then central directory, then each local header), plus one
 * checksum known from outside this code. A zip is also checked with real unzip tools by hand
 * whenever this file changes.
 */

type Read = {
  name: string;
  data: Uint8Array;
  crc: number;
  flags: number;
  method: number;
  time: number;
  day: number;
};

async function readZip(blob: Blob): Promise<{ files: Read[]; bytes: Uint8Array }> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const v = new DataView(bytes.buffer);
  const endAt = bytes.length - 22;
  expect(v.getUint32(endAt, true)).toBe(0x06054b50); // no comment, so the end record is last
  const count = v.getUint16(endAt + 10, true);
  expect(v.getUint16(endAt + 8, true)).toBe(count);
  let at = v.getUint32(endAt + 16, true);
  expect(at + v.getUint32(endAt + 12, true)).toBe(endAt); // the directory ends where the end record starts
  const files: Read[] = [];
  for (let i = 0; i < count; i++) {
    expect(v.getUint32(at, true)).toBe(0x02014b50);
    const nameLength = v.getUint16(at + 28, true);
    const size = v.getUint32(at + 24, true);
    expect(v.getUint32(at + 20, true)).toBe(size); // stored: both sizes the same
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const local = v.getUint32(at + 42, true);
    expect(v.getUint32(local, true)).toBe(0x04034b50);
    expect(v.getUint16(local + 26, true)).toBe(nameLength); // the local header agrees
    expect(v.getUint32(local + 14, true)).toBe(v.getUint32(at + 16, true));
    const start = local + 30 + nameLength + v.getUint16(local + 28, true);
    files.push({
      name,
      data: bytes.subarray(start, start + size),
      crc: v.getUint32(at + 16, true),
      flags: v.getUint16(at + 8, true),
      method: v.getUint16(at + 10, true),
      time: v.getUint16(at + 12, true),
      day: v.getUint16(at + 14, true),
    });
    at += 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  expect(at).toBe(endAt);
  return { files, bytes };
}

const file = (name: string, content: string | Uint8Array) => ({
  name,
  blob: new Blob([content as BlobPart]),
});
const WHEN = new Date(2026, 11, 10, 9, 30, 2);

describe("buildZip", () => {
  it("stores every file byte for byte, in the order given", async () => {
    const everyByte = Uint8Array.from({ length: 256 }, (_, i) => i);
    const zip = await buildZip(
      [file("one.jpg", "first photo"), file("two.png", everyByte), file("three.webp", "x")],
      WHEN,
    );
    const { files } = await readZip(zip);
    expect(files.map((f) => f.name)).toEqual(["one.jpg", "two.png", "three.webp"]);
    expect(new TextDecoder().decode(files[0]!.data)).toBe("first photo");
    expect(Array.from(files[1]!.data)).toEqual(Array.from(everyByte));
    expect(files.every((f) => f.method === 0)).toBe(true);
  });

  it("writes the checksum unzip programs check, including a value known from outside", async () => {
    const { files } = await readZip(await buildZip([file("check.txt", "123456789")], WHEN));
    expect(files[0]!.crc).toBe(0xcbf43926); // the standard CRC-32 test vector
    const big = Uint8Array.from({ length: 100_000 }, (_, i) => (i * 31 + 7) & 0xff);
    const again = await readZip(await buildZip([file("big.bin", big)], WHEN));
    expect(again.files[0]!.crc).toBe(crc32(big));
  });

  it("makes a valid, empty zip when there is nothing to put in it", async () => {
    const zip = await buildZip([], WHEN);
    expect(zip.size).toBe(22);
    expect((await readZip(zip)).files).toEqual([]);
  });

  it("keeps a zero-byte file", async () => {
    const { files } = await readZip(await buildZip([file("empty.jpg", "")], WHEN));
    expect(files[0]).toMatchObject({ name: "empty.jpg", crc: 0 });
    expect(files[0]!.data.length).toBe(0);
  });

  it("writes names that aren't plain English as UTF-8 and says so", async () => {
    const { files } = await readZip(await buildZip([file("café-日本-🌅.jpg", "x")], WHEN));
    expect(files[0]!.name).toBe("café-日本-🌅.jpg");
    expect(files[0]!.flags & 0x0800).toBe(0x0800);
  });

  it("dates the files in the old DOS way, in two-second steps from 1980", async () => {
    const { files } = await readZip(await buildZip([file("a.jpg", "x")], WHEN));
    expect(files[0]!.time).toBe((9 << 11) | (30 << 5) | 1);
    expect(files[0]!.day).toBe(((2026 - 1980) << 9) | (12 << 5) | 10);
    const early = await readZip(await buildZip([file("a.jpg", "x")], new Date(1970, 0, 1)));
    expect(early.files[0]!.day >> 9).toBe(0); // can't go before 1980, so it stops there
  });

  it("is exactly as big as its parts say, so nothing is copied or lost", async () => {
    const names = ["a.jpg", "bb.png"];
    const sizes = [1000, 2500];
    const zip = await buildZip(
      names.map((n, i) => file(n, new Uint8Array(sizes[i]!))),
      WHEN,
    );
    const expected =
      names.reduce((sum, n, i) => sum + 30 + n.length + sizes[i]! + 46 + n.length, 0) + 22;
    expect(zip.size).toBe(expected);
    expect(zip.type).toBe("application/zip");
  });

  it("copes with a megabyte-sized file", async () => {
    const data = Uint8Array.from({ length: 1_000_000 }, (_, i) => (i * 13) & 0xff);
    const { files } = await readZip(await buildZip([file("large.jpg", data)], WHEN));
    expect(files[0]!.data.length).toBe(1_000_000);
    expect(files[0]!.crc).toBe(crc32(data));
  });

  describe("refuses what would make a broken or unsafe zip", () => {
    it.each([
      ["", "is empty"],
      ["..", "is empty"],
      ["folder/photo.jpg", "contains a slash"],
      ["folder\\photo.jpg", "contains a slash"],
      ["../photo.jpg", "contains a slash"],
      ["line\nbreak.jpg", "contains a control character"],
      ["a".repeat(70_000), "is too long"],
    ])("the name %j", async (name, why) => {
      await expect(buildZip([file(name, "x")], WHEN)).rejects.toThrow(why);
    });

    it("the same name twice, in any case, because one would overwrite the other", async () => {
      await expect(
        buildZip([file("Photo.jpg", "a"), file("photo.JPG", "b")], WHEN),
      ).rejects.toThrow('Can\'t put "photo.JPG" in a zip twice');
    });

    it("more files than the format can count", async () => {
      const many = Array.from({ length: 65_536 }, (_, i) => file(`f${i}`, ""));
      await expect(buildZip(many, WHEN)).rejects.toThrow("Too many files");
    });
  });
});
