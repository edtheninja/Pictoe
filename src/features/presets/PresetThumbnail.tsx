import { useEffect, useRef } from "react";
import { renderImage } from "@/engine/image/render";
import type { CurvesState, EditState, PresetAdjustments } from "@/types/editor";
import type { ThumbnailBase } from "./useThumbnailBase";
import { thumbnailEdit, thumbnailKey } from "./thumbnails";

/**
 * One preset's look on this photo, small. Drawn by the real pipeline, so it matches what clicking
 * the preset does. Redrawn only when the picture would change (see thumbnailKey).
 */
export function PresetThumbnail({
  preset,
  base,
  edit,
}: {
  preset: { adjustments: PresetAdjustments; curves?: CurvesState };
  base: ThumbnailBase | null;
  edit: EditState;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = thumbnailKey(edit, preset);

  useEffect(() => {
    const target = ref.current;
    if (!target || !base) return;
    try {
      renderImage(base.canvas, base.width, base.height, thumbnailEdit(edit, preset), target);
    } catch {
      target.width = 0; // nothing drawn; the tile still shows the preset's name
    }
    // `key` stands for everything in `edit` and `preset` that changes the picture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, key]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="h-full w-full object-cover"
      data-testid="preset-thumbnail"
    />
  );
}
