import { describe, expect, it } from "vitest";
import {
  DEFAULT_ADJUSTMENTS,
  DEFAULT_EDIT_STATE,
  type EditState,
  type MaskLayer,
  type SourceImage,
} from "@/types/editor";
import { ORIGINAL_SIZE } from "@/engine/image/exportSize";
import {
  runSessionBatch,
  type BatchDeps,
  type ExportSettings,
  type SessionPhoto,
} from "./batchRun";

/**
 * Exporting every photo in the session, each with its own edit (docs/filmstrip-design.md, D8).
 * The browser is replaced by stand-ins that record what each photo was written with.
 */

const settings: ExportSettings = {
  format: "image/jpeg",
  quality: 0.9,
  size: ORIGINAL_SIZE,
  template: "{name}-pictoe",
};

const editWith = (exposure: number): EditState => ({
  ...DEFAULT_EDIT_STATE,
  adjustments: { ...DEFAULT_ADJUSTMENTS, exposure },
});

const layer = (id: string): MaskLayer => ({ id, name: id }) as unknown as MaskLayer;

const photo = (name: string, exposure: number, layers: MaskLayer[] = []): SessionPhoto => ({
  name,
  type: "image/jpeg",
  blob: new Blob([name], { type: "image/jpeg" }),
  edit: editWith(exposure),
  maskLayers: layers,
});

function setup(opts: { loadFails?: string[]; abortAfter?: number } = {}) {
  const written: { name: string; exposure: number; layers: string[] | undefined }[] = [];
  const loadedFiles: File[] = [];
  const abort = new AbortController();
  const deps: BatchDeps = {
    loadImage: async (file) => {
      loadedFiles.push(file);
      if (opts.loadFails?.includes(file.name)) throw new Error("no");
      return {
        element: {} as HTMLImageElement,
        width: 800,
        height: 600,
        name: file.name,
        type: file.type,
        blob: file,
      } as SourceImage;
    },
    savePhoto: async (source, edit, _settings, maskLayers) => {
      written.push({
        name: source.name,
        exposure: edit.adjustments.exposure,
        layers: maskLayers?.map((l) => l.id),
      });
      if (opts.abortAfter !== undefined && written.length >= opts.abortAfter) abort.abort();
      return {
        blob: new Blob(["jpeg"], { type: "image/jpeg" }),
        width: 800,
        height: 600,
        scaled: false,
        requested: { width: 800, height: 600 },
      };
    },
    release: () => {},
    yieldToPage: async () => {},
    now: () => new Date(2026, 11, 10, 9, 30, 0),
  };
  return { deps, written, loadedFiles, abort };
}

describe("runSessionBatch", () => {
  it("writes every photo with its own edit, not one look for all", async () => {
    const { deps, written } = setup();
    const outcome = await runSessionBatch(
      [photo("a.jpg", 10), photo("b.jpg", -40), photo("c.jpg", 0)],
      settings,
      deps,
    );
    expect(outcome.items.map((i) => i.status)).toEqual(["saved", "saved", "saved"]);
    expect(written.map((w) => [w.name, w.exposure])).toEqual([
      ["a.jpg", 10],
      ["b.jpg", -40],
      ["c.jpg", 0],
    ]);
  });

  it("hands each photo's own local areas to the writer", async () => {
    const { deps, written } = setup();
    await runSessionBatch(
      [
        photo("a.jpg", 0, [layer("sky")]),
        photo("b.jpg", 0),
        photo("c.jpg", 0, [layer("x"), layer("y")]),
      ],
      settings,
      deps,
    );
    expect(written.map((w) => w.layers)).toEqual([["sky"], [], ["x", "y"]]);
  });

  it("opens each photo from its saved picture, under its own name and type", async () => {
    const { deps, loadedFiles } = setup();
    const a = photo("beach.png", 0);
    await runSessionBatch([{ ...a, type: "image/png" }], settings, deps);
    expect(loadedFiles).toHaveLength(1);
    expect(loadedFiles[0]!.name).toBe("beach.png");
    expect(loadedFiles[0]!.type).toBe("image/png");
    expect(loadedFiles[0]!.size).toBe(a.blob.size);
  });

  it("names each file from its own photo's name, and keeps names that clash apart", async () => {
    const { deps } = setup();
    const outcome = await runSessionBatch(
      [photo("a.jpg", 0), photo("a.jpg", 5), photo("b.jpg", 0)],
      settings,
      deps,
    );
    const names = outcome.items.map((i) => (i.status === "saved" ? i.fileName : null));
    expect(names).toHaveLength(3);
    expect(new Set(names).size).toBe(3);
    expect(names[0]).toContain("a-pictoe");
    expect(names[2]).toContain("b-pictoe");
  });

  it("skips a photo that can't be opened and still writes the rest", async () => {
    const { deps, written } = setup({ loadFails: ["b.jpg"] });
    const outcome = await runSessionBatch(
      [photo("a.jpg", 1), photo("b.jpg", 2), photo("c.jpg", 3)],
      settings,
      deps,
    );
    expect(outcome.items.map((i) => i.status)).toEqual(["saved", "skipped", "saved"]);
    expect(written.map((w) => w.name)).toEqual(["a.jpg", "c.jpg"]);
  });

  it("stops when cancelled, saying how many were left", async () => {
    const { deps, written, abort } = setup({ abortAfter: 1 });
    const outcome = await runSessionBatch(
      [photo("a.jpg", 1), photo("b.jpg", 2), photo("c.jpg", 3)],
      settings,
      deps,
      { signal: abort.signal },
    );
    expect(outcome.cancelled).toBe(true);
    expect(outcome.remaining).toBe(2);
    expect(written.map((w) => w.name)).toEqual(["a.jpg"]);
  });

  it("reports progress as photos finish", async () => {
    const { deps } = setup();
    const seen: number[] = [];
    await runSessionBatch([photo("a.jpg", 0), photo("b.jpg", 0)], settings, deps, {
      onProgress: (p) => seen.push(p.done),
    });
    expect(seen[0]).toBe(0);
    expect(seen.at(-1)).toBe(2);
  });

  it("does nothing for an empty session", async () => {
    const { deps, written } = setup();
    const outcome = await runSessionBatch([], settings, deps);
    expect(outcome).toEqual({ items: [], cancelled: false, remaining: 0 });
    expect(written).toEqual([]);
  });
});
