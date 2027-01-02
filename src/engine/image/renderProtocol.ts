import type { EditState, MaskLayer } from "@/types/editor";

/** Messages between the main thread and the preview render Worker. */

export type ToWorker =
  /** Replaces the Worker's source image. The bitmap is transferred, not copied. */
  | { type: "setSource"; sourceId: number; bitmap: ImageBitmap; width: number; height: number }
  /** A picture an image layer points to. Sent once, before the first render that needs it. */
  | { type: "asset"; id: string; image: ImageBitmap }
  /** Frees the Worker's source image (the editor was cleared). */
  | { type: "clearSource" }
  | {
      type: "render";
      requestId: number;
      sourceId: number;
      edit: EditState;
      maxDimension: number;
      maskLayers: MaskLayer[] | undefined;
    }
  /**
   * Renders the edit at up to `maxDimension` (the longest side) and encodes it, off the main
   * thread. The size step-down for browsers that can't make a canvas that large stays with the
   * caller, which just asks again with a smaller `maxDimension`.
   */
  | {
      type: "export";
      requestId: number;
      sourceId: number;
      edit: EditState;
      maxDimension: number;
      maskLayers: MaskLayer[] | undefined;
      format: string;
      quality: number;
    };

export type FromWorker =
  | { type: "rendered"; requestId: number; bitmap: ImageBitmap; width: number; height: number }
  /** `blob` is null when the browser could not encode that image (the caller tries smaller). */
  | { type: "exported"; requestId: number; blob: Blob | null; width: number; height: number }
  | { type: "error"; requestId: number; message: string };
