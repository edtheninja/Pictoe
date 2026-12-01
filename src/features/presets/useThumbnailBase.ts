import { useMemo } from "react";
import type { SourceImage } from "@/types/editor";
import { THUMBNAIL_LONG_EDGE, fitLongEdge } from "./thumbnails";

export type ThumbnailBase = { canvas: HTMLCanvasElement; width: number; height: number };

/**
 * The small copies already made, one per photo. The Presets panel is unmounted whenever another
 * tool is open, so without this every reopening would shrink a 24-megapixel photo again. Keyed by
 * the photo object, so a copy goes away with the photo.
 */
const made = new WeakMap<SourceImage, ThumbnailBase>();

function makeBase(source: SourceImage): ThumbnailBase | null {
  try {
    const { width, height } = fitLongEdge(source.width, source.height, THUMBNAIL_LONG_EDGE);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source.element, 0, 0, width, height);
    return { canvas, width, height };
  } catch {
    return null; // no thumbnails is better than a broken panel
  }
}

/**
 * A small copy of the photo that every thumbnail is drawn from, made once per photo. Drawing 128
 * pixels from a 24-megapixel photo for each preset would repeat the same costly shrink.
 */
export function useThumbnailBase(source: SourceImage | null): ThumbnailBase | null {
  return useMemo(() => {
    if (!source || typeof document === "undefined") return null;
    const cached = made.get(source);
    if (cached) return cached;
    const base = makeBase(source);
    if (base) made.set(source, base);
    return base;
  }, [source]);
}
