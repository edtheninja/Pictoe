import { useSyncExternalStore } from "react";
import { autoTone } from "@/engine/image/autoTone";
import { computeHistogram } from "@/engine/image/histogram";
import { histogramStore } from "@/engine/image/histogramStore";
import { renderImage } from "@/engine/image/render";
import { useEditor } from "@/state/editor/EditorContext";
import { DEFAULT_ADJUSTMENTS, identityCurves } from "@/types/editor";

export function HistogramPanel() {
  const { state, applyAdjustments } = useEditor();
  const { source, edit } = state;
  const histogram = useSyncExternalStore(histogramStore.subscribe, histogramStore.get, () => null);

  const runAuto = () => {
    if (!source) return;
    const canvas = document.createElement("canvas");
    const tone = autoTone((candidate) => {
      renderImage(
        source.element,
        source.width,
        source.height,
        {
          ...edit,
          adjustments: { ...DEFAULT_ADJUSTMENTS, ...candidate },
          curves: identityCurves(),
          healStrokes: [],
          overlays: [],
        },
        canvas,
        256,
      );
      const ctx = canvas.getContext("2d")!;
      return computeHistogram(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
    });
    applyAdjustments(tone);
  };

  const peak = histogram ? Math.max(1, ...histogram.bins.slice(1, 255)) : 1;
  const path = histogram
    ? `M0 100 ${histogram.bins.map((n, x) => `L${x} ${100 - Math.min(1, n / peak) * 100}`).join(" ")} L255 100 Z`
    : "";
  const clip = (label: string, share: number) => (
    <span className={share >= 0.005 ? "font-medium text-foreground" : undefined}>
      {label} clipped: {Math.round(share * 100)}%
    </span>
  );

  return (
    <div className="mb-3 space-y-1.5">
      <svg
        viewBox="0 0 255 100"
        preserveAspectRatio="none"
        role="img"
        aria-label="Brightness histogram"
        className="h-14 w-full rounded-md bg-muted text-muted-foreground"
      >
        <path d={path} fill="currentColor" />
      </svg>
      {histogram && (
        <div className="flex justify-between text-xs text-muted-foreground">
          {clip("Shadows", histogram.shadows)}
          {clip("Highlights", histogram.highlights)}
        </div>
      )}
      <button
        type="button"
        onClick={runAuto}
        className="w-full rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted"
      >
        Auto tone
      </button>
    </div>
  );
}
