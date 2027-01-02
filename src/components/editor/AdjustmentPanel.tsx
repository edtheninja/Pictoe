import { TextPanel } from "@/features/text/TextPanel";
import { PerspectiveTool } from "@/features/crop/PerspectiveTool";
import { QuickActions } from "./QuickActions";
import { HistogramPanel } from "./HistogramPanel";
import { useEditor } from "@/state/editor/EditorContext";
import { AdjustmentGroup } from "@/features/adjustments/AdjustmentGroup";
import { CropTool } from "@/features/crop/CropTool";
import { IntentBar } from "@/features/intent/IntentBar";
import { HealPanel } from "@/features/heal/HealPanel";
import { PresetsPanel } from "@/features/presets/PresetsPanel";
import { MaskPanel } from "@/features/masks/MaskPanel";
import { CurvesPanel } from "@/features/curves/CurvesPanel";
import { BeforeAfter } from "./BeforeAfter";

const TITLES: Record<string, string> = {
  adjust: "Light",
  color: "Color",
  detail: "Detail",
  effects: "Effects",
  perspective: "Perspective",
  curves: "Curves",
  crop: "Crop & rotate",
  heal: "Heal",
  text: "Layers",
  intent: "Intent",
  presets: "Presets",
  mask: "Local areas",
};

/** Contextual panel — only visible while a tool is active. */
export function AdjustmentPanel() {
  const { state, resetAll, isEdited, switching } = useEditor();
  const tool = state.activeTool;
  if (!tool) return null;

  return (
    <section
      aria-label={`${TITLES[tool]} controls`}
      className="animate-in fade-in slide-in-from-bottom-4 lg:slide-in-from-bottom-0 lg:slide-in-from-right-4 relative shrink-0 rounded-t-2xl border-t border-border bg-surface/95 px-4 py-3 shadow-strong backdrop-blur-md duration-200 lg:flex lg:h-full lg:w-[360px] lg:shrink-0 lg:flex-col lg:rounded-none lg:border-l lg:border-t-0 lg:px-5 lg:py-4"
    >
      <header className="mb-sm grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-md">
        <h2 className="truncate text-[11px] font-medium uppercase tracking-[0.14em] text-text-muted">
          {TITLES[tool]}
        </h2>
        <div className="flex shrink-0 items-center gap-sm">
          <BeforeAfter />
          {isEdited && (
            <button
              type="button"
              onClick={resetAll}
              className="text-[12px] text-text-muted transition-colors duration-150 hover:text-danger"
            >
              Reset all
            </button>
          )}
        </div>
      </header>

      {/* While another photo loads, the old one is still shown: nothing here should change it. */}
      <div
        inert={switching}
        aria-busy={switching}
        className="max-h-[32vh] overflow-y-auto aria-busy:opacity-60 lg:max-h-none lg:flex-1"
      >
        {tool === "adjust" && <QuickActions layerId={null} />}
        {tool === "adjust" && <HistogramPanel />}
        {tool === "adjust" && <AdjustmentGroup group="light" />}
        {tool === "color" && <AdjustmentGroup group="color" />}
        {tool === "detail" && <AdjustmentGroup group="detail" />}
        {tool === "effects" && <AdjustmentGroup group="effects" />}
        {tool === "curves" && <CurvesPanel />}
        {tool === "crop" && <CropTool />}
        {tool === "perspective" && <PerspectiveTool />}
        {tool === "intent" && <IntentBar />}
        {tool === "presets" && <PresetsPanel />}
        {tool === "mask" && <MaskPanel />}
        {tool === "heal" && <HealPanel />}
        {tool === "text" && <TextPanel />}
      </div>
    </section>
  );
}
