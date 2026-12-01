/**
 * What a preset thumbnail shows, decided without touching the DOM.
 *
 * A thumbnail is the photo you are editing with the preset's look applied, drawn by the real
 * render pipeline at a small size. It is the preview of what clicking the preset does, so it
 * follows the same rules as applying one (presetLook.ts): the preset replaces the adjustments, and
 * replaces the curves only if it defines them.
 *
 * It keeps the photo's own crop, rotation and flip, so it matches what you see, and leaves out
 * healing strokes and local areas: those aren't part of a look, and healing is the one costly step.
 *
 * Pure: no React and no DOM.
 */
import type { CurvesState, EditState, PresetAdjustments } from "@/types/editor";
import { presetEdit } from "./presetLook";

/** The long edge, in pixels, of the small copy of the photo every thumbnail is drawn from. Twice
 *  the size it is shown at, so it stays sharp on a high-density screen. */
export const THUMBNAIL_LONG_EDGE = 128;

type PresetLike = { adjustments: PresetAdjustments; curves?: CurvesState };

/** The size of the whole photo when its long edge is `edge`; never bigger than the photo. */
export function fitLongEdge(width: number, height: number, edge: number) {
  const scale = Math.min(1, edge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** The edit to render for this preset's thumbnail: the photo's geometry, the preset's look. */
export function thumbnailEdit(edit: EditState, preset: PresetLike): EditState {
  return {
    ...edit,
    ...presetEdit(preset),
    healStrokes: [],
  } as EditState;
}

/**
 * Changes whenever the thumbnail would look different, and not otherwise, so the picture is drawn
 * again only when it has to be. Moving a slider changes nothing here: applying a preset replaces
 * the adjustments, so the photo's current ones never show in a thumbnail.
 */
export function thumbnailKey(edit: EditState, preset: PresetLike): string {
  return JSON.stringify([
    edit.crop,
    edit.rotation,
    edit.flipH,
    // The photo's own curves matter only for a preset that doesn't define curves.
    preset.curves ? null : edit.curves,
    preset.adjustments,
    preset.curves ?? null,
  ]);
}
