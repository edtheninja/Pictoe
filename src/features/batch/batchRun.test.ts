import { describe, expect, it, vi } from "vitest";
import { DEFAULT_ADJUSTMENTS, DEFAULT_EDIT_STATE, type SourceImage } from "@/types/editor";
import { canvasPng } from "@/engine/image/photoInfo.fixtures";
import { findPngColour } from "@/engine/image/pngChunks";
import { bytesReader } from "@/engine/image/rangeReader";
import { ImageLoadError } from "@/engine/image/load";
import { ORIGINAL_SIZE } from "@/engine/image/exportSize";
import {
  batchEdit,
  runBatch,
  type BatchDeps,
  type BatchItem,
  type BatchSettings,
  type SavedPhoto,
} from "./batchRun";

/**
 * The batch engine with the browser replaced by stand-ins: each "photo" is a File whose name says
 * what the stand-in loader should do with it, so every case is a photo whose outcome is known.
 */

const file = (name: string) => new File(["x"], name, { type: "image/jpeg" });

const settings = (over: Partial<BatchSettings> = {}): BatchSettings => ({
  look: { adjustments: { exposure: 20, contrast: -10 } },
  format: "image/jpeg",
  quality: 0.9,
  size: ORIGINAL_SIZE,
  template: "{name}-pictoe",
  ...over,
});

const sourceOf = (name: string, width = 800, height = 600): SourceImage => ({
  element: {} as HTMLImageElement,
  width,
  height,
  name,
  type: "image/jpeg",
  blob: new Blob(["x"]),
});

function setup(
  opts: {
    loadFails?: Record<string, Error>;
    saveFails?: Record<string, Error>;
    saved?: (name: string) => Partial<SavedPhoto>;
  } = {},
) {
  const log: string[] = [];
  let busy = 0;
  let mostAtOnce = 0;
  const released: string[] = [];
  const edits: Record<string, ReturnType<typeof batchEdit>> = {};
  const deps: BatchDeps = {
    loadImage: async (f) => {
      busy++;
      mostAtOnce = Math.max(mostAtOnce, busy);
      log.push(`load ${f.name}`);
      const failure = opts.loadFails?.[f.name];
      if (failure) {
        busy--;
        throw failure;
      }
      return sourceOf(f.name);
    },
    savePhoto: async (source, edit) => {
      log.push(`save ${source.name}`);
      edits[source.name] = edit;
      const failure = opts.saveFails?.[source.name];
      if (failure) throw failure;
      const extra = opts.saved?.(source.name) ?? {};
      return {
        blob: new Blob(["jpeg-bytes"], { type: "image/jpeg" }),
        width: 800,
        height: 600,
        scaled: false,
        requested: { width: 800, height: 600 },
        ...extra,
      };
    },
    release: (source) => {
      busy--;
      released.push(source.name);
    },
    yieldToPage: async () => {},
    now: () => new Date(2026, 11, 10, 9, 30, 0),
  };
  return { deps, log, released, edits, mostAtOnce: () => mostAtOnce };
}

const saved = (items: BatchItem[]) => items.filter((i) => i.status === "saved");

describe("batchEdit", () => {
  it("is an untouched photo with the look on top, so nothing else is applied", () => {
    const edit = batchEdit({ adjustments: { exposure: 20 } });
    expect(edit.adjustments).toEqual({ ...DEFAULT_ADJUSTMENTS, exposure: 20 });
    expect(edit.crop).toEqual(DEFAULT_EDIT_STATE.crop);
    expect(edit.rotation).toBe(0);
  });

  it("takes the look's curves only when it has some", () => {
    const withCurves = batchEdit({
      adjustments: {},
      curves: {
        ...DEFAULT_EDIT_STATE.curves,
        rgb: [
          { x: 0, y: 0 },
          { x: 0.5, y: 0.7 },
          { x: 1, y: 1 },
        ],
      },
    });
    expect(withCurves.curves.rgb).toHaveLength(3);
    expect(batchEdit({ adjustments: {} }).curves).toEqual(DEFAULT_EDIT_STATE.curves);
  });
});

describe("runBatch", () => {
  it("saves every photo with the same look, one after another", async () => {
    const t = setup();
    const { items, cancelled, remaining } = await runBatch(
      [file("a.jpg"), file("b.jpg"), file("c.jpg")],
      settings(),
      t.deps,
    );
    expect(items.map((i) => i.status)).toEqual(["saved", "saved", "saved"]);
    expect(cancelled).toBe(false);
    expect(remaining).toBe(0);
    for (const name of ["a.jpg", "b.jpg", "c.jpg"]) {
      expect(t.edits[name]!.adjustments).toMatchObject({ exposure: 20, contrast: -10 });
    }
    expect(t.log).toEqual([
      "load a.jpg",
      "save a.jpg",
      "load b.jpg",
      "save b.jpg",
      "load c.jpg",
      "save c.jpg",
    ]);
    expect(t.mostAtOnce()).toBe(1); // one decoded photo in memory at a time
    expect(t.released).toEqual(["a.jpg", "b.jpg", "c.jpg"]);
  });

  it("names each file from the template and the size actually written", async () => {
    const t = setup({ saved: (name) => (name === "b.jpg" ? { width: 400, height: 300 } : {}) });
    const { items } = await runBatch(
      [file("a.jpg"), file("b.jpg")],
      settings({ template: "{name}_{size}_{date}" }),
      t.deps,
    );
    expect(saved(items).map((i) => (i.status === "saved" ? i.fileName : ""))).toEqual([
      "a_800x600_2026-12-10.jpg",
      "b_400x300_2026-12-10.jpg",
    ]);
  });

  it("never lets two photos with the same name overwrite each other", async () => {
    const t = setup();
    const { items } = await runBatch(
      [file("IMG_1.jpg"), file("img_1.JPG"), file("IMG_1.jpg")],
      settings(),
      t.deps,
    );
    expect(items.map((i) => (i.status === "saved" ? i.fileName : ""))).toEqual([
      "IMG_1-pictoe.jpg",
      "img_1-pictoe-2.jpg",
      "IMG_1-pictoe-3.jpg",
    ]);
  });

  it("reports a photo that can't be opened and carries on with the rest", async () => {
    const t = setup({
      loadFails: {
        "huge.jpg": new ImageLoadError(
          "This photo is 150 MP, which is larger than Pictoe can open.",
        ),
      },
    });
    const { items } = await runBatch(
      [file("a.jpg"), file("huge.jpg"), file("c.jpg")],
      settings(),
      t.deps,
    );
    expect(items.map((i) => i.status)).toEqual(["saved", "skipped", "saved"]);
    expect(items[1]).toEqual({
      status: "skipped",
      sourceName: "huge.jpg",
      reason: "This photo is 150 MP, which is larger than Pictoe can open.",
    });
  });

  it("reports a photo the browser can't save, in plain words, and carries on", async () => {
    const t = setup({
      saveFails: { "b.jpg": new Error("encode-failed"), "c.jpg": new Error("boom") },
    });
    const { items } = await runBatch(
      [file("a.jpg"), file("b.jpg"), file("c.jpg"), file("d.jpg")],
      settings(),
      t.deps,
    );
    expect(items.map((i) => i.status)).toEqual(["saved", "skipped", "skipped", "saved"]);
    expect(items[1]).toMatchObject({
      reason: "Pictoe couldn't save this photo, even at a smaller size.",
    });
    expect(items[2]).toMatchObject({ reason: "Pictoe couldn't process this photo." }); // no jargon leaks
    expect(t.released).toEqual(
      ["b.jpg", "c.jpg", "d.jpg", "a.jpg"].sort(
        (x, y) => "abcd".indexOf(x[0]!) - "abcd".indexOf(y[0]!),
      ),
    );
  });

  it("frees a photo's memory even when saving it failed", async () => {
    const t = setup({ saveFails: { "a.jpg": new Error("boom") } });
    await runBatch([file("a.jpg")], settings(), t.deps);
    expect(t.released).toEqual(["a.jpg"]);
  });

  it("tells the person when a photo came out smaller, or in another format", async () => {
    const t = setup({
      saved: (name) =>
        name === "small.jpg"
          ? { width: 4500, height: 3000, scaled: true, requested: { width: 6000, height: 4000 } }
          : name === "png.jpg"
            ? { blob: new Blob(["png"], { type: "image/png" }) }
            : {},
    });
    const { items } = await runBatch(
      [file("plain.jpg"), file("small.jpg"), file("png.jpg")],
      settings(),
      t.deps,
    );
    const notes = items.map((i) => (i.status === "saved" ? i.notes : []));
    expect(notes[0]).toEqual([]);
    expect(notes[1]).toHaveLength(1);
    expect(notes[1]![0]).toContain("Saved at 4,500 × 3,000 instead of 6,000 × 4,000");
    expect(notes[2]![0]).toContain("saved a PNG instead");
    // and the file is named for what it really is
    expect(items[2]).toMatchObject({ fileName: "png-pictoe.png" });
  });

  it("tags every saved PNG as sRGB, like a single export does", async () => {
    const untagged = canvasPng();
    expect((await findPngColour(bytesReader(untagged))).srgb).toBe(false); // the stand-in isn't tagged
    const t = setup({
      saved: () => ({ blob: new Blob([untagged as BlobPart], { type: "image/png" }) }),
    });
    const { items } = await runBatch([file("a.jpg")], settings({ format: "image/png" }), t.deps);
    const item = items[0]!;
    if (item.status !== "saved") throw new Error("expected a saved photo");
    const bytes = new Uint8Array(await item.blob.arrayBuffer());
    expect((await findPngColour(bytesReader(bytes))).srgb).toBe(true);
  });

  it("hands over the settings it was given, untouched", async () => {
    const savePhoto = vi.fn(setup().deps.savePhoto);
    const t = setup();
    const size = { mode: "longEdge", pixels: 2048 } as const;
    await runBatch([file("a.jpg")], settings({ size, quality: 0.6, format: "image/webp" }), {
      ...t.deps,
      savePhoto,
    });
    expect(savePhoto.mock.calls[0]![2]).toMatchObject({ size, quality: 0.6, format: "image/webp" });
  });

  describe("progress and cancelling", () => {
    it("counts finished photos, whether saved or skipped, and names the current one", async () => {
      const t = setup({ loadFails: { "b.jpg": new ImageLoadError("no") } });
      const seen: string[] = [];
      await runBatch([file("a.jpg"), file("b.jpg")], settings(), t.deps, {
        onProgress: (p) => seen.push(`${p.done}/${p.total} ${p.current ?? "-"}`),
      });
      expect(seen).toEqual(["0/2 -", "0/2 a.jpg", "1/2 -", "1/2 b.jpg", "2/2 -"]);
    });

    it("reports each photo as soon as it is finished", async () => {
      const t = setup();
      const names: string[] = [];
      await runBatch([file("a.jpg"), file("b.jpg")], settings(), t.deps, {
        onItem: (i) => names.push(i.sourceName),
      });
      expect(names).toEqual(["a.jpg", "b.jpg"]);
    });

    it("stops between photos when cancelled, keeping what is already done", async () => {
      const t = setup();
      const controller = new AbortController();
      const { items, cancelled, remaining } = await runBatch(
        [file("a.jpg"), file("b.jpg"), file("c.jpg")],
        settings(),
        t.deps,
        { signal: controller.signal, onItem: () => controller.abort() },
      );
      expect(items.map((i) => i.sourceName)).toEqual(["a.jpg"]);
      expect(cancelled).toBe(true);
      expect(remaining).toBe(2);
      expect(t.log).not.toContain("load b.jpg");
    });

    it("doesn't spend time saving a photo it was cancelled while opening", async () => {
      const t = setup();
      const controller = new AbortController();
      const loadImage = t.deps.loadImage;
      const { items, cancelled, remaining } = await runBatch(
        [file("a.jpg"), file("b.jpg")],
        settings(),
        {
          ...t.deps,
          loadImage: async (f) => {
            const source = await loadImage(f);
            controller.abort();
            return source;
          },
        },
        { signal: controller.signal },
      );
      expect(items).toEqual([]);
      expect(cancelled).toBe(true);
      expect(remaining).toBe(2);
      expect(t.log).toEqual(["load a.jpg"]); // never saved
      expect(t.released).toEqual(["a.jpg"]); // but its memory was given back
    });

    it("does nothing when it is cancelled before it starts", async () => {
      const t = setup();
      const controller = new AbortController();
      controller.abort();
      const outcome = await runBatch([file("a.jpg")], settings(), t.deps, {
        signal: controller.signal,
      });
      expect(outcome).toEqual({ items: [], cancelled: true, remaining: 1 });
      expect(t.log).toEqual([]);
    });
  });

  it("copes with an empty list", async () => {
    const t = setup();
    expect(await runBatch([], settings(), t.deps)).toEqual({
      items: [],
      cancelled: false,
      remaining: 0,
    });
  });
});
