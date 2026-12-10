import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_EDIT_STATE, type EditState } from "@/types/editor";
import { fakeCanvas } from "./fakeCanvas.testutil";
import { exportImageSafely, type ExportOffload } from "./render";

/**
 * Where an export runs: in the Worker when it can, on the main thread when it can't, and always
 * with the same step-down for browsers that can't make a huge canvas. Sizes and file types only;
 * no pixels are computed.
 */

const edit: EditState = { ...DEFAULT_EDIT_STATE };
const W = 6000;
const H = 4000;
const source = {} as CanvasImageSource;

let mainThreadCanvases = 0;
beforeEach(() => {
  mainThreadCanvases = 0;
  vi.stubGlobal("document", {
    createElement: () => {
      mainThreadCanvases++;
      const canvas = fakeCanvas();
      return Object.assign(canvas, {
        toBlob: (done: (b: Blob | null) => void, type: string) =>
          done(new Blob(["main"], { type })),
      });
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const blobOf = (type: string) => new Blob(["worker"], { type });

function offloadReturning(
  ...answers: ({ blob: Blob | null; width: number; height: number } | "unavailable" | Error)[]
) {
  const asked: number[] = [];
  const exportBlob = vi.fn(async (_src: CanvasImageSource, request: { maxDimension: number }) => {
    asked.push(request.maxDimension);
    const answer = answers[Math.min(asked.length - 1, answers.length - 1)]!;
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return { offload: { exportBlob } satisfies ExportOffload, asked, exportBlob };
}

const run = (offload?: ExportOffload | null, format = "image/png") =>
  exportImageSafely(source, W, H, edit, format, 0.9, undefined, undefined, offload);

describe("export through the Worker", () => {
  it("uses the Worker's file and never touches the main thread", async () => {
    const { offload, exportBlob } = offloadReturning({
      blob: blobOf("image/png"),
      width: W,
      height: H,
    });
    const result = await run(offload);
    expect(result).toMatchObject({ width: W, height: H, scaled: false });
    expect(await result.blob.text()).toBe("worker");
    expect(mainThreadCanvases).toBe(0);
    expect(exportBlob.mock.calls[0]![1]).toMatchObject({
      format: "image/png",
      quality: 0.9,
      maxDimension: 6000,
    });
  });

  it("does the same work on the main thread when the Worker can't take it", async () => {
    const { offload } = offloadReturning("unavailable");
    const result = await run(offload);
    expect(await result.blob.text()).toBe("main");
    expect(mainThreadCanvases).toBeGreaterThan(0);
  });

  it("does the work on the main thread when there is no Worker at all", async () => {
    for (const none of [undefined, null]) {
      mainThreadCanvases = 0;
      const result = await run(none);
      expect(await result.blob.text()).toBe("main");
      expect(mainThreadCanvases).toBeGreaterThan(0);
    }
  });

  it("steps down in the Worker when the browser can't encode the full size", async () => {
    const small = { blob: blobOf("image/png"), width: 4500, height: 3000 };
    const { offload, asked } = offloadReturning(
      { blob: null, width: 0, height: 0 }, // full size: too big
      new Error("out of memory"), // 75 %: still too big
      small,
    );
    const result = await run(offload);
    expect(asked).toEqual([6000, 4500, 3000]);
    expect(result).toMatchObject({ width: 4500, height: 3000, scaled: true });
    expect(mainThreadCanvases).toBe(0);
  });

  it("falls back to the page's own encoder when the Worker made a different file type", async () => {
    // Safari's OffscreenCanvas writes PNG when asked for WebP; the page's canvas may manage WebP.
    const { offload } = offloadReturning({ blob: blobOf("image/png"), width: W, height: H });
    const result = await run(offload, "image/webp");
    expect(await result.blob.text()).toBe("main");
    expect(result.blob.type).toBe("image/webp");
  });

  it("gives up with the usual error when nothing at any size works", async () => {
    const { offload } = offloadReturning({ blob: null, width: 0, height: 0 });
    // Every size is refused by the Worker, then by the (null-producing) main thread.
    vi.stubGlobal("document", {
      createElement: () =>
        Object.assign(fakeCanvas(), { toBlob: (done: (b: Blob | null) => void) => done(null) }),
    });
    await expect(run(offload)).rejects.toThrow("encode-failed");
  });
});
