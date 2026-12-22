import { afterEach, describe, expect, it, vi } from "vitest";
import { isHeic, readImageSize } from "./limits";
import { isAcceptedFile, loadImageFile } from "./load";

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (type: string, ...parts: number[][]) => {
  const body = parts.flat();
  return [...u32(8 + body.length), ...text(type), ...body];
};
const heif = (major: string, w: number, h: number, ...compatible: string[]) =>
  new Uint8Array([
    ...box("ftyp", text(major), u32(0), ...compatible.map(text)),
    ...box("meta", box("ispe", u32(0), u32(w), u32(h))),
  ]);
const heicFile = (w: number, h: number, type = "image/heic") =>
  new File([heif("heic", w, h, "mif1") as BlobPart], "IMG_1.HEIC", { type });

afterEach(() => vi.unstubAllGlobals());

describe("HEIC", () => {
  it("is recognised by its brand, and is not confused with AVIF", () => {
    expect(isHeic(heif("heic", 10, 10))).toBe(true);
    expect(isHeic(heif("mif1", 10, 10))).toBe(true);
    expect(isHeic(heif("mif1", 10, 10, "avif"))).toBe(false);
    expect(readImageSize(heif("heic", 4032, 3024))).toEqual({ width: 4032, height: 3024 });
  });

  it("is accepted with or without a type", () => {
    expect(isAcceptedFile({ name: "a.heic", type: "image/heic" })).toBe(true);
    expect(isAcceptedFile({ name: "a.HEIF", type: "" })).toBe(true);
    expect(isAcceptedFile({ name: "a.mov", type: "" })).toBe(false);
  });

  it("refuses an enormous one before decoding", async () => {
    // Node has no Image, so reaching the decoder would give a different message.
    await expect(loadImageFile(heicFile(60_000, 60_000))).rejects.toThrow(/larger than Pictoe/);
  });

  it("says so when the browser can't decode it", async () => {
    vi.stubGlobal(
      "Image",
      class {
        onerror?: () => void;
        set src(_: string) {
          queueMicrotask(() => this.onerror?.());
        }
      },
    );
    await expect(loadImageFile(heicFile(40, 30))).rejects.toThrow(/Try Safari/);
  });

  it("opens as a JPEG where the browser can decode it", async () => {
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 40;
        naturalHeight = 30;
        onload?: () => void;
        set src(_: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    vi.stubGlobal("document", {
      createElement: () => ({
        getContext: () => ({ drawImage: () => {} }),
        toBlob: (done: (b: Blob) => void) => done(new Blob(["x"], { type: "image/jpeg" })),
      }),
    });
    const photo = await loadImageFile(heicFile(40, 30, ""));
    expect(photo).toMatchObject({ name: "IMG_1.jpg", type: "image/jpeg", width: 40, height: 30 });
  });
});
