import { FlipHorizontal, RotateCcw, RotateCw } from "lucide-react";
import * as Slider from "@radix-ui/react-slider";
import { straightenZoom } from "@/engine/image/maskSpace";
import { useEditor } from "@/state/editor/EditorContext";
import { DEFAULT_CROP } from "@/types/editor";

const RATIOS: { label: string; value: number | null }[] = [
  { label: "Original", value: null },
  { label: "1:1", value: 1 },
  { label: "4:5", value: 4 / 5 },
  { label: "3:2", value: 3 / 2 },
  { label: "16:9", value: 16 / 9 },
];

export function CropTool() {
  const { state, applyEdit, applyEditLive, beginInteraction, endInteraction } = useEditor();
  const { source, edit } = state;
  if (!source) return null;

  const rot = ((edit.rotation % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const baseW = swap ? source.height : source.width;
  const baseH = swap ? source.width : source.height;
  const zoom = straightenZoom(baseW, baseH, edit.straighten);

  const applyRatio = (ratio: number | null) => {
    if (ratio === null) {
      applyEdit({ crop: { ...DEFAULT_CROP } });
      return;
    }
    const imageRatio = baseW / baseH;
    let width = 1;
    let height = 1;
    if (imageRatio > ratio) width = ratio / imageRatio;
    else height = imageRatio / ratio;
    applyEdit({
      crop: { x: (1 - width) / 2, y: (1 - height) / 2, width, height },
    });
  };

  const rotate = (delta: number) =>
    applyEdit({ rotation: (edit.rotation + delta + 360) % 360, crop: { ...DEFAULT_CROP } });

  return (
    <div className="flex flex-wrap items-center gap-md lg:flex-col lg:items-stretch lg:gap-sm">
      <div className="flex flex-wrap items-center gap-xs">
        {RATIOS.map((r) => (
          <button
            key={r.label}
            type="button"
            onClick={() => applyRatio(r.value)}
            className="rounded-md border border-border px-md py-1.5 text-[12px] text-text-secondary transition-colors duration-150 hover:border-border-strong hover:text-text-primary"
          >
            {r.label}
          </button>
        ))}
      </div>
      <div className="flex w-full items-center gap-sm">
        <span className="text-[13px] text-text-secondary">Straighten</span>
        <Slider.Root
          className="relative flex h-4 min-w-24 flex-1 touch-none select-none items-center"
          min={-45}
          max={45}
          step={0.1}
          value={[edit.straighten]}
          onPointerDown={beginInteraction}
          onPointerUp={endInteraction}
          onKeyDown={beginInteraction}
          onKeyUp={endInteraction}
          onValueChange={([v]) => applyEditLive({ straighten: Math.round((v ?? 0) * 10) / 10 })}
        >
          <Slider.Track className="relative h-[3px] w-full grow rounded-full bg-border-strong">
            <Slider.Range className="absolute h-full" />
          </Slider.Track>
          <Slider.Thumb
            aria-label="Straighten"
            className="block h-3.5 w-3.5 rounded-full border border-accent bg-surface-elevated shadow-subtle"
          />
        </Slider.Root>
        <button
          type="button"
          aria-label="Reset straighten"
          disabled={!edit.straighten}
          onClick={() => applyEdit({ straighten: 0 })}
          className="w-12 text-right text-[12px] tabular-nums text-text-muted enabled:hover:text-text-primary"
        >
          {edit.straighten.toFixed(1)}°
        </button>
      </div>
      <div className="h-5 w-px bg-border lg:h-px lg:w-full" />
      <div className="flex items-center gap-xs">
        <button
          type="button"
          aria-label="Rotate left"
          onClick={() => rotate(-90)}
          className="grid h-8 w-8 place-items-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text-primary"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Rotate right"
          onClick={() => rotate(90)}
          className="grid h-8 w-8 place-items-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text-primary"
        >
          <RotateCw className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Flip horizontally"
          aria-pressed={edit.flipH}
          onClick={() => applyEdit({ flipH: !edit.flipH, straighten: -edit.straighten || 0 })}
          className={`grid h-8 w-8 place-items-center rounded-md transition-colors duration-150 hover:bg-surface-elevated ${edit.flipH ? "text-accent" : "text-text-secondary hover:text-text-primary"}`}
        >
          <FlipHorizontal className="h-4 w-4" />
        </button>
      </div>
      <span className="text-[12px] tabular-nums text-text-muted">
        {Math.round((baseW / zoom) * edit.crop.width)} ×{" "}
        {Math.round((baseH / zoom) * edit.crop.height)} px
      </span>
    </div>
  );
}
