import { describe, expect, it } from "vitest";
import { CLOUD_PHOTO_MAX_SIDE, bytesToBase64, planPhoto } from "./photo";

describe("planPhoto", () => {
  it("keeps the shape and caps the long side, in either direction", () => {
    expect(planPhoto(4000, 3000)).toEqual({ width: CLOUD_PHOTO_MAX_SIDE, height: 768 });
    expect(planPhoto(3000, 4000)).toEqual({ width: 768, height: CLOUD_PHOTO_MAX_SIDE });
    expect(planPhoto(2000, 2000)).toEqual({ width: 1024, height: 1024 });
  });

  it("never enlarges a small photo, and never returns zero", () => {
    expect(planPhoto(640, 480)).toEqual({ width: 640, height: 480 });
    expect(planPhoto(100_000, 10)).toEqual({ width: 1024, height: 1 });
  });

  it("is never larger than a mask the editor accepts", () => {
    expect(CLOUD_PHOTO_MAX_SIDE).toBeLessThanOrEqual(1024);
  });
});

describe("bytesToBase64", () => {
  it("matches the standard encoding, including padding and empty input", () => {
    for (const text of ["", "f", "fo", "foo", "foob", "fooba", "foobar"]) {
      expect(bytesToBase64(new TextEncoder().encode(text))).toBe(
        Buffer.from(text).toString("base64"),
      );
    }
  });

  it("handles every byte value and input far larger than one chunk", () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(bytesToBase64(all)).toBe(Buffer.from(all).toString("base64"));
    const big = new Uint8Array(1_000_003).map((_, i) => (i * 31) % 251);
    expect(bytesToBase64(big)).toBe(Buffer.from(big).toString("base64"));
  });
});
