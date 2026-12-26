/**
 * Applies one look to many photos and saves each as a finished file.
 *
 * What a batch does and does not do (decided, see ROADMAP M10): it applies the look's adjustments
 * and curves and nothing else. Each photo keeps its own framing (no crop, no rotation is added),
 * and no local areas are involved. Saved files carry no photo info or location, and are tagged as
 * sRGB like every other export.
 *
 * One photo at a time, so memory holds a single decoded photo however long the list. A photo that
 * can't be opened or saved is reported and skipped; it never stops the rest. Everything that
 * touches the browser is passed in, so the logic is testable without one.
 */
import {
  DEFAULT_EDIT_STATE,
  type EditState,
  type MaskLayer,
  type SourceImage,
} from "@/types/editor";
import { presetEdit } from "@/features/presets/presetLook";
import { ImageLoadError, loadImageFile } from "@/engine/image/load";
import { buildFilename } from "@/engine/image/exportFilename";
import { resolveExportOutcome } from "@/engine/image/exportFormat";
import { describeScaledExport } from "@/engine/image/exportFallback";
import { withSrgbTag } from "@/engine/image/colourProfile";
import { exportImageSafely } from "@/engine/image/render";
import type { SizeSetting } from "@/engine/image/exportSize";
import { uniqueFileName } from "./batchPlan";

type Look = Parameters<typeof presetEdit>[0];

/** How the photos are written, whichever way they were chosen. */
export type ExportSettings = Omit<BatchSettings, "look">;

export type BatchSettings = {
  look: Look;
  /** "image/jpeg", "image/png" or "image/webp". */
  format: string;
  /** 0 to 1; ignored for PNG. */
  quality: number;
  size: SizeSetting;
  /** The file name template, as in the Export panel. */
  template: string;
};

export type BatchItem =
  | {
      status: "saved";
      sourceName: string;
      fileName: string;
      blob: Blob;
      width: number;
      height: number;
      /** Anything worth telling the person about this photo (a smaller size, another format). */
      notes: string[];
    }
  | { status: "skipped"; sourceName: string; reason: string };

export type BatchOutcome = {
  items: BatchItem[];
  cancelled: boolean;
  /** Photos never started because the batch was cancelled. */
  remaining: number;
};

export type SavedPhoto = {
  blob: Blob;
  width: number;
  height: number;
  scaled: boolean;
  /** The size asked for, so a smaller result can be explained. */
  requested: { width: number; height: number };
};

export type BatchDeps = {
  loadImage(file: File): Promise<SourceImage>;
  /** Renders `edit` over the photo and encodes it. May throw when the browser can't. */
  savePhoto(
    source: SourceImage,
    edit: EditState,
    settings: ExportSettings,
    maskLayers?: MaskLayer[],
  ): Promise<SavedPhoto>;
  /** Frees what loading the photo held on to. */
  release(source: SourceImage): void;
  /** Lets the page draw between photos, so progress is seen. */
  yieldToPage(): Promise<void>;
  now?: () => Date;
};

export type BatchProgress = {
  /** Photos finished so far, saved or skipped. */
  done: number;
  total: number;
  /** The photo being worked on, or null between photos and at the end. */
  current: string | null;
};

export type BatchRunOptions = {
  signal?: AbortSignal;
  onProgress?: (progress: BatchProgress) => void;
  onItem?: (item: BatchItem) => void;
  /** Names already written, so a retry doesn't reuse one. */
  takenNames?: readonly string[];
};

/** The edit a batch gives every photo: untouched, then the look on top. */
export function batchEdit(look: Look): EditState {
  return { ...DEFAULT_EDIT_STATE, ...presetEdit(look) };
}

function reasonFor(error: unknown): string {
  if (error instanceof ImageLoadError) return error.message;
  if (error instanceof Error && error.message === "encode-failed") {
    return "Pictoe couldn't save this photo, even at a smaller size.";
  }
  return "Pictoe couldn't process this photo.";
}

/** One photo to write: the file, and the edit (and local areas) to write it with. */
type Job = { file: File; edit: EditState; maskLayers?: MaskLayer[] };

async function runJobs(
  jobs: readonly Job[],
  settings: ExportSettings,
  deps: BatchDeps,
  options: BatchRunOptions,
): Promise<BatchOutcome> {
  const { signal, onProgress, onItem } = options;
  const items: BatchItem[] = [];
  const usedNames = new Set<string>();
  for (const name of options.takenNames ?? []) uniqueFileName(name, usedNames);
  const total = jobs.length;
  let cancelled = false;

  const finish = (item: BatchItem) => {
    items.push(item);
    onItem?.(item);
    onProgress?.({ done: items.length, total, current: null });
  };

  onProgress?.({ done: 0, total, current: null });
  for (const { file, edit, maskLayers } of jobs) {
    if (signal?.aborted) {
      cancelled = true;
      break;
    }
    onProgress?.({ done: items.length, total, current: file.name });
    let source: SourceImage | null = null;
    try {
      source = await deps.loadImage(file);
      if (signal?.aborted) {
        cancelled = true;
        break;
      }
      const saved = await deps.savePhoto(source, edit, settings, maskLayers);
      const outcome = resolveExportOutcome(settings.format, saved.blob);
      const blob = await withSrgbTag(saved.blob);
      const fileName = uniqueFileName(
        buildFilename(settings.template, {
          originalName: file.name,
          // The size actually written, which is smaller than asked if the browser had to step down.
          width: saved.width,
          height: saved.height,
          extension: outcome.extension,
          ...(deps.now ? { now: deps.now() } : {}),
        }),
        usedNames,
      );
      finish({
        status: "saved",
        sourceName: file.name,
        fileName,
        blob,
        width: saved.width,
        height: saved.height,
        notes: [
          outcome.message,
          saved.scaled ? describeScaledExport(saved.requested, saved) : null,
        ].filter((note): note is string => note !== null),
      });
    } catch (error) {
      finish({ status: "skipped", sourceName: file.name, reason: reasonFor(error) });
    } finally {
      if (source) deps.release(source);
    }
    await deps.yieldToPage();
  }

  return { items, cancelled, remaining: total - items.length };
}

/** The real thing: decode with the browser, render and encode on a canvas. */
/** Applies one look to the chosen photos. */
export function runBatch(
  files: readonly File[],
  settings: BatchSettings,
  deps: BatchDeps,
  options: BatchRunOptions = {},
): Promise<BatchOutcome> {
  const edit = batchEdit(settings.look);
  return runJobs(
    files.map((file) => ({ file, edit })),
    settings,
    deps,
    options,
  );
}

/** A photo from the session, with the edit and local areas it has now. */
export type SessionPhoto = {
  name: string;
  type: string;
  blob: Blob;
  edit: EditState;
  maskLayers: MaskLayer[];
};

/** Writes every photo in the session, each with its own edit (no look is applied). */
export function runSessionBatch(
  photos: readonly SessionPhoto[],
  settings: ExportSettings,
  deps: BatchDeps,
  options: BatchRunOptions = {},
): Promise<BatchOutcome> {
  return runJobs(
    photos.map((photo) => ({
      file: new File([photo.blob], photo.name, { type: photo.type }),
      edit: photo.edit,
      maskLayers: photo.maskLayers,
    })),
    settings,
    deps,
    options,
  );
}

export function browserBatchDeps(): BatchDeps {
  return {
    loadImage: loadImageFile,
    savePhoto: async (source, edit, settings, maskLayers) => {
      const result = await exportImageSafely(
        source.element,
        source.width,
        source.height,
        edit,
        settings.format,
        settings.quality,
        maskLayers,
        settings.size,
        null, // the editor's Worker holds the open photo, not this one: render on this thread
      );
      return {
        blob: result.blob,
        width: result.width,
        height: result.height,
        scaled: result.scaled,
        requested: result.requested,
      };
    },
    release: (source) => {
      // loadImageFile points the image at an object URL; give the memory behind it back.
      URL.revokeObjectURL(source.element.src);
      source.element.removeAttribute("src");
    },
    yieldToPage: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}
