import { useState } from "react";
import { ADJUSTMENT_DEFS } from "@/types/editor";
import { AdjustmentSlider } from "@/components/controls/AdjustmentSlider";
import { ColorMixer } from "./ColorMixer";
import { ColorGrading } from "./ColorGrading";

/**
 * Progressive disclosure: basic controls first, advanced revealed on demand.
 */
export function AdjustmentGroup({ group }: { group: "light" | "color" | "detail" | "effects" }) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const defs = ADJUSTMENT_DEFS.filter((d) => d.group === group);
  const basic = defs.filter((d) => d.level === "basic");
  const advanced = defs.filter((d) => d.level === "advanced");
  // The Color group also holds the colour mixer and colour grading, two more advanced controls.
  const hasMixer = group === "color";
  const advancedCount = advanced.length + (hasMixer ? 2 : 0);

  return (
    <div className="min-w-0">
      {basic.map((def) => (
        <AdjustmentSlider key={def.key} def={def} />
      ))}
      {showAdvanced && advanced.map((def) => <AdjustmentSlider key={def.key} def={def} />)}
      {showAdvanced && hasMixer && (
        <>
          <ColorMixer />
          <ColorGrading />
        </>
      )}
      {advancedCount > 0 && (
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="mt-xs text-[12px] text-text-muted transition-colors duration-150 hover:text-accent"
          aria-expanded={showAdvanced}
        >
          {showAdvanced ? "Fewer controls" : `More controls (${advancedCount})`}
        </button>
      )}
    </div>
  );
}
