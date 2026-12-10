import { describe, expect, it, vi } from "vitest";
import { createRenderHandler } from "./renderHandler";
import { planStrokeUpdate } from "./incremental";
import type { FromWorker } from "./renderProtocol";
import {
  DEFAULT_EDIT_STATE,
  type EditState,
  type MaskLayer,
  DEFAULT_LOCAL_ADJUSTMENTS,
} from "@/types/editor";

const bitmap = (w = 10, h = 10) =>
  ({ width: w, height: h, close: vi.fn() }) as unknown as ImageBitmap;

function setup() {
  const posted: { message: FromWorker; transfer: Transferable[] }[] = [];
  const out = bitmap(320, 200);
  const target = { transferToImageBitmap: vi.fn(() => out), width: 320, height: 200 };
  const createTarget = vi.fn(() => target);
  const render = vi.fn();
  // Each export gets its own canvas, like the real Worker, so a test can see it released.
  const exportTargets: {
    transferToImageBitmap: () => ImageBitmap;
    width: number;
    height: number;
  }[] = [];
  const createExportTarget = vi.fn(() => {
    const canvas = { transferToImageBitmap: () => out, width: 1, height: 1 };
    exportTargets.push(canvas);
    return canvas;
  });
  const encode = vi.fn(async (): Promise<Blob | null> => new Blob(["x"], { type: "image/png" }));
  const release = vi.fn((canvas: { width: number; height: number }) => {
    canvas.width = 0;
    canvas.height = 0;
  });
  const handle = createRenderHandler({
    post: (message, transfer) => posted.push({ message, transfer }),
    createTarget,
    render,
    createExportTarget,
    encode,
    release,
  });
  return {
    handle,
    posted,
    out,
    target,
    createTarget,
    render,
    createExportTarget,
    exportTargets,
    encode,
    release,
  };
}

const heal = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ x: i, y: i, dx: 1, dy: 1, radius: 2, softness: 30 }));
const editWith = (healStrokes = heal(0)): EditState => ({ ...DEFAULT_EDIT_STATE, healStrokes });
const layer = (id: string, n: number): MaskLayer => ({
  id,
  name: id,
  strokes: Array.from({ length: n }, (_, i) => ({ x: i / 10, y: 0.5, radius: 0.1 })),
  adjustments: { ...DEFAULT_LOCAL_ADJUSTMENTS, exposure: 5 },
});
const send = (
  h: ReturnType<typeof setup>["handle"],
  requestId: number,
  edit: EditState,
  layers?: MaskLayer[],
  sourceId = 1,
) =>
  h({
    type: "render",
    requestId,
    sourceId,
    edit: structuredClone(edit),
    maxDimension: 800,
    maskLayers: structuredClone(layers),
  });

describe("render handler", () => {
  it("renders from the stored source and posts the frame with the bitmap transferred", () => {
    const t = setup();
    const src = bitmap(4000, 3000);
    t.handle({ type: "setSource", sourceId: 1, bitmap: src, width: 4000, height: 3000 });
    send(t.handle, 7, editWith());
    expect(t.render).toHaveBeenCalledTimes(1);
    const args = t.render.mock.calls[0]!;
    expect(args[0]).toBe(src);
    expect([args[1], args[2], args[5]]).toEqual([4000, 3000, 800]);
    expect(args[4]).toBe(t.target);
    expect(t.posted).toHaveLength(1);
    expect(t.posted[0]!.message).toMatchObject({
      type: "rendered",
      requestId: 7,
      width: 320,
      height: 200,
    });
    expect(t.posted[0]!.transfer).toEqual([t.out]);
  });

  it("creates the render target once and reuses it", () => {
    const t = setup();
    t.handle({ type: "setSource", sourceId: 1, bitmap: bitmap(), width: 10, height: 10 });
    send(t.handle, 1, editWith());
    send(t.handle, 2, editWith());
    expect(t.createTarget).toHaveBeenCalledTimes(1);
  });

  it("answers with an error, without rendering, for an unknown or outdated source", () => {
    const t = setup();
    send(t.handle, 1, editWith());
    t.handle({ type: "setSource", sourceId: 2, bitmap: bitmap(), width: 10, height: 10 });
    send(t.handle, 2, editWith(), undefined, 1);
    expect(t.render).not.toHaveBeenCalled();
    expect(t.posted.map((p) => p.message)).toEqual([
      { type: "error", requestId: 1, message: "unknown-source" },
      { type: "error", requestId: 2, message: "unknown-source" },
    ]);
  });

  it("closes the previous bitmap when the source is replaced or cleared", () => {
    const t = setup();
    const first = bitmap();
    const second = bitmap();
    t.handle({ type: "setSource", sourceId: 1, bitmap: first, width: 10, height: 10 });
    t.handle({ type: "setSource", sourceId: 2, bitmap: second, width: 10, height: 10 });
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(second.close).not.toHaveBeenCalled();
    t.handle({ type: "clearSource" });
    expect(second.close).toHaveBeenCalledTimes(1);
    send(t.handle, 1, editWith(), undefined, 2);
    expect(t.posted[0]!.message).toMatchObject({ type: "error" });
  });

  it("reports a render failure and keeps working afterwards", () => {
    const t = setup();
    t.handle({ type: "setSource", sourceId: 1, bitmap: bitmap(), width: 10, height: 10 });
    t.render.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    send(t.handle, 1, editWith());
    send(t.handle, 2, editWith());
    expect(t.posted[0]!.message).toEqual({ type: "error", requestId: 1, message: "boom" });
    expect(t.posted[1]!.message).toMatchObject({ type: "rendered", requestId: 2 });
  });

  describe("stroke identity across messages", () => {
    const strokesSeen = (t: ReturnType<typeof setup>) =>
      t.render.mock.calls.map((c) => (c[3] as EditState).healStrokes);

    it("hands the same heal array to the renderer when only a slider moved", () => {
      const t = setup();
      t.handle({ type: "setSource", sourceId: 1, bitmap: bitmap(), width: 10, height: 10 });
      send(t.handle, 1, editWith(heal(3)));
      send(t.handle, 2, editWith(heal(3)));
      const [a, b] = strokesSeen(t);
      expect(b).toBe(a);
      expect(planStrokeUpdate(a, b!)).toBe("reuse");
    });

    it("lets heal caches append when one stroke is added", () => {
      const t = setup();
      t.handle({ type: "setSource", sourceId: 1, bitmap: bitmap(), width: 10, height: 10 });
      send(t.handle, 1, editWith(heal(3)));
      send(t.handle, 2, editWith(heal(4)));
      const [a, b] = strokesSeen(t);
      expect(planStrokeUpdate(a, b!)).toBe("append");
    });

    it("keeps the heal history through a 'show original' toggle (empty strokes)", () => {
      const t = setup();
      t.handle({ type: "setSource", sourceId: 1, bitmap: bitmap(), width: 10, height: 10 });
      send(t.handle, 1, editWith(heal(3)));
      send(t.handle, 2, editWith(heal(0)));
      send(t.handle, 3, editWith(heal(3)));
      const [a, , c] = strokesSeen(t);
      expect(c).toBe(a);
    });

    it("keeps mask strokes stable per layer, and through a hidden-layers toggle", () => {
      const t = setup();
      t.handle({ type: "setSource", sourceId: 1, bitmap: bitmap(), width: 10, height: 10 });
      const layers = [layer("a", 2), layer("b", 3)];
      send(t.handle, 1, editWith(), layers);
      send(t.handle, 2, editWith(), undefined); // Show original
      send(t.handle, 3, editWith(), layers);
      const seen = t.render.mock.calls.map((c) => c[6] as MaskLayer[] | undefined);
      expect(seen[1]).toBeUndefined();
      expect(seen[2]![0]!.strokes).toBe(seen[0]![0]!.strokes);
      expect(seen[2]![1]!.strokes).toBe(seen[0]![1]!.strokes);
    });

    it("forgets a layer that was removed", () => {
      const t = setup();
      t.handle({ type: "setSource", sourceId: 1, bitmap: bitmap(), width: 10, height: 10 });
      send(t.handle, 1, editWith(), [layer("a", 2)]);
      send(t.handle, 2, editWith(), [layer("other", 1)]);
      send(t.handle, 3, editWith(), [layer("a", 2)]);
      const seen = t.render.mock.calls.map((c) => c[6] as MaskLayer[]);
      expect(seen[2]![0]!.strokes).not.toBe(seen[0]![0]!.strokes);
    });

    it("starts fresh after the source changes", () => {
      const t = setup();
      t.handle({ type: "setSource", sourceId: 1, bitmap: bitmap(), width: 10, height: 10 });
      send(t.handle, 1, editWith(heal(3)));
      t.handle({ type: "setSource", sourceId: 2, bitmap: bitmap(), width: 10, height: 10 });
      send(t.handle, 2, editWith(heal(3)), undefined, 2);
      const [a, b] = strokesSeen(t);
      expect(b).not.toBe(a);
    });
  });

  it("passes gradient shapes, invert and visible through to the renderer after a structured clone", () => {
    const t = setup();
    t.handle({ type: "setSource", sourceId: 1, bitmap: bitmap(), width: 100, height: 100 });
    const gradient: MaskLayer = {
      ...layer("g", 0),
      shape: { kind: "radial", cx: 0.4, cy: 0.6, rx: 0.2, ry: 0.1, angle: 30, feather: 20 },
      invert: true,
      visible: false,
    };
    send(t.handle, 1, editWith(), [gradient, layer("b", 2)]);
    const [first, second] = t.render.mock.calls[0]![6] as MaskLayer[];
    expect(first).toEqual(gradient);
    expect(second!.strokes).toHaveLength(2);
    expect("shape" in second!).toBe(false);
  });

  describe("export", () => {
    const ask = (
      h: ReturnType<typeof setup>["handle"],
      requestId: number,
      patch: Partial<{
        sourceId: number;
        maxDimension: number;
        format: string;
        quality: number;
      }> = {},
    ) =>
      h({
        type: "export",
        requestId,
        sourceId: patch.sourceId ?? 1,
        edit: structuredClone(editWith()),
        maxDimension: patch.maxDimension ?? 6000,
        maskLayers: undefined,
        format: patch.format ?? "image/png",
        quality: patch.quality ?? 0.92,
      });
    const withSource = () => {
      const t = setup();
      t.handle({
        type: "setSource",
        sourceId: 1,
        bitmap: bitmap(6000, 4000),
        width: 6000,
        height: 4000,
      });
      t.render.mockImplementation((_s, _w, _h, _e, canvas: { width: number; height: number }) => {
        canvas.width = 6000;
        canvas.height = 4000;
      });
      return t;
    };

    it("renders at the size asked, encodes, and reports the size it drew", async () => {
      const t = withSource();
      await ask(t.handle, 9, { maxDimension: 6000, format: "image/jpeg", quality: 0.8 });
      expect(t.render.mock.calls[0]![5]).toBe(6000); // maxDimension
      expect(t.encode).toHaveBeenCalledWith(t.exportTargets[0], "image/jpeg", 0.8);
      const reply = t.posted.at(-1)!.message;
      expect(reply).toMatchObject({ type: "exported", requestId: 9, width: 6000, height: 4000 });
      expect((reply as { blob: Blob }).blob.size).toBeGreaterThan(0);
    });

    it("never lets an export use, or leave behind, the preview's caches", async () => {
      const t = withSource();
      await ask(t.handle, 1);
      expect(t.render.mock.calls[0]![7]).toBe(false); // cacheMasks
    });

    it("uses its own canvas, leaves the preview canvas alone, and frees the export canvas", async () => {
      const t = withSource();
      await ask(t.handle, 1);
      expect(t.createTarget).not.toHaveBeenCalled();
      expect(t.createExportTarget).toHaveBeenCalledTimes(1);
      expect(t.release).toHaveBeenCalledTimes(1);
      expect(t.exportTargets[0]).toMatchObject({ width: 0, height: 0 });
      await ask(t.handle, 2); // a smaller retry gets a fresh canvas, not the freed one
      expect(t.createExportTarget).toHaveBeenCalledTimes(2);
      expect(t.exportTargets[1]).not.toBe(t.exportTargets[0]);
    });

    it("answers with a null file when the browser can't encode, so the caller steps down", async () => {
      const t = withSource();
      t.encode.mockResolvedValueOnce(null);
      await ask(t.handle, 3);
      expect(t.posted.at(-1)!.message).toMatchObject({
        type: "exported",
        requestId: 3,
        blob: null,
      });
      expect(t.release).toHaveBeenCalledTimes(1);
    });

    it("reports a failure (out of memory, a canvas limit), frees the canvas and keeps working", async () => {
      const t = withSource();
      t.render.mockImplementationOnce(() => {
        throw new Error("out of memory");
      });
      await ask(t.handle, 4);
      expect(t.posted.at(-1)!.message).toEqual({
        type: "error",
        requestId: 4,
        message: "out of memory",
      });
      expect(t.release).toHaveBeenCalledTimes(1);
      t.encode.mockRejectedValueOnce(new Error("encode failed"));
      await ask(t.handle, 5);
      expect(t.posted.at(-1)!.message).toMatchObject({ type: "error", requestId: 5 });
      expect(t.release).toHaveBeenCalledTimes(2);
      await ask(t.handle, 6); // and a later export still works
      expect(t.posted.at(-1)!.message).toMatchObject({ type: "exported", requestId: 6 });
      send(t.handle, 7, editWith()); // as does the preview
      expect(t.posted.at(-1)!.message).toMatchObject({ type: "rendered", requestId: 7 });
    });

    it("refuses an export for an image it doesn't hold, without drawing anything", async () => {
      const t = withSource();
      await ask(t.handle, 8, { sourceId: 99 });
      expect(t.posted.at(-1)!.message).toEqual({
        type: "error",
        requestId: 8,
        message: "unknown-source",
      });
      expect(t.createExportTarget).not.toHaveBeenCalled();
      expect(t.render).not.toHaveBeenCalled();
    });
  });
});
