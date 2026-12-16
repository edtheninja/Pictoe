/**
 * A photo's thumbnail for the filmstrip: the photo as edited, drawn small by the real render
 * pipeline (the same one that draws the canvas and the preset thumbnails), as a JPEG a few
 * kilobytes in size.
 *
 * It keeps the photo's own crop, rotation, flip, colour and curves. It leaves out healing strokes
 * (the one costly step) and local areas, so making a thumbnail is quick enough to do while you edit.
 * That is also why a thumbnail can differ slightly from the photo: it is a picture to recognise
 * the photo by, not a preview to judge it with.
 */
import type { EditState } from "@/types/editor";
import { fitLongEdge } from "./fitLongEdge";
import { renderImage } from "./render";

/** The long edge, in pixels. Shown at about 64 px, so this stays sharp at 2.5x density. */
export const THUMB_LONG_EDGE = 160;
const THUMB_QUALITY = 0.8;

function toJpeg(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", THUMB_QUALITY),
  );
}

/** Draws `base` (already small) through the edit and encodes it. Never throws; null if it can't. */
async function render(
  base: CanvasImageSource,
  width: number,
  height: number,
  edit: EditState,
): Promise<Blob | null> {
  try {
    const target = document.createElement("canvas");
    renderImage(base, width, height, { ...edit, healStrokes: [] } as EditState, target);
    return await toJpeg(target);
  } catch {
    return null;
  }
}

/**
 * The thumbnail of a photo that is open (already decoded). Everything that reads the photo happens
 * before the first await, so a caller may let the photo go the moment this returns its promise.
 */
export function thumbnailFromElement(
  element: HTMLImageElement,
  width: number,
  height: number,
  edit: EditState,
): Promise<Blob | null> {
  try {
    const size = fitLongEdge(width, height, THUMB_LONG_EDGE);
    const base = document.createElement("canvas");
    base.width = size.width;
    base.height = size.height;
    const ctx = base.getContext("2d");
    if (!ctx) return Promise.resolve(null);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(element, 0, 0, size.width, size.height);
    return render(base, size.width, size.height, edit);
  } catch {
    return Promise.resolve(null);
  }
}

/**
 * The thumbnail of a photo that is only a Blob (not open). The browser decodes it at the small
 * size, so a 24-megapixel photo is never held in full to make a 160 px picture.
 */
export async function thumbnailFromBlob(blob: Blob, edit: EditState): Promise<Blob | null> {
  let bitmap: ImageBitmap | null = null;
  try {
    // Asking for a width alone keeps the shape; a tall photo then comes out too tall, so ask again.
    bitmap = await createImageBitmap(blob, {
      resizeWidth: THUMB_LONG_EDGE,
      resizeQuality: "medium",
    });
    if (bitmap.height > THUMB_LONG_EDGE) {
      bitmap.close();
      bitmap = await createImageBitmap(blob, {
        resizeHeight: THUMB_LONG_EDGE,
        resizeQuality: "medium",
      });
    }
    return await render(bitmap, bitmap.width, bitmap.height, edit);
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}
