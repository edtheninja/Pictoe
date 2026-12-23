import * as Slider from "@radix-ui/react-slider";
import { useEditor } from "@/state/editor/EditorContext";

const AXES = [
  { key: "perspectiveV", label: "Vertical" },
  { key: "perspectiveH", label: "Horizontal" },
] as const;

export function PerspectiveTool() {
  const { state, applyEdit, applyEditLive, beginInteraction, endInteraction } = useEditor();
  if (!state.source) return null;

  return (
    <div className="space-y-sm">
      {AXES.map(({ key, label }) => (
        <div key={key} className="flex items-center gap-sm">
          <span className="w-20 text-[13px] text-text-secondary">{label}</span>
          <Slider.Root
            className="relative flex h-4 flex-1 touch-none select-none items-center"
            min={-100}
            max={100}
            step={1}
            value={[state.edit[key]]}
            onPointerDown={beginInteraction}
            onPointerUp={endInteraction}
            onKeyDown={beginInteraction}
            onKeyUp={endInteraction}
            onValueChange={([v]) => applyEditLive({ [key]: v ?? 0 })}
          >
            <Slider.Track className="relative h-[3px] w-full grow rounded-full bg-border-strong" />
            <Slider.Thumb
              aria-label={`${label} perspective`}
              className="block h-3.5 w-3.5 rounded-full border border-accent bg-surface-elevated shadow-subtle"
            />
          </Slider.Root>
          <button
            type="button"
            aria-label={`Reset ${label.toLowerCase()} perspective`}
            disabled={!state.edit[key]}
            onClick={() => applyEdit({ [key]: 0 })}
            className="w-10 text-right text-[12px] tabular-nums text-text-muted enabled:hover:text-text-primary"
          >
            {state.edit[key]}
          </button>
        </div>
      ))}
    </div>
  );
}
