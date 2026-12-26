import { useEffect, useSyncExternalStore } from "react";
import { QUICK_ACTIONS, quickValue } from "@/engine/image/quickActions";
import { isStale, quickPreview } from "@/engine/image/quickPreview";
import { useEditor } from "@/state/editor/EditorContext";

/** `layerId` is the area the actions change; null means the whole photo. */
export function QuickActions({ layerId }: { layerId: string | null }) {
  const { state, applyAdjustments, recordMaskHistory, setMaskLayerAdjustment } = useEditor();
  const preview = useSyncExternalStore(quickPreview.subscribe, quickPreview.get, () => null);
  const layer = state.maskLayers.find((l) => l.id === layerId);
  const target = layer ? layer.name : "Whole photo";

  // Leaving the panel, the area or the photo drops an unapplied preview.
  useEffect(() => () => quickPreview.set(null), [layerId, state.source]);

  const active = preview && preview.layerId === layerId ? preview : null;
  const before = active
    ? (layer ? layer.adjustments : state.edit.adjustments)[active.action.key]
    : 0;
  const stale = active ? isStale(active, state) : false;
  const from = { edit: state.edit, maskLayers: state.maskLayers };
  const after = active ? quickValue(active.action, before, active.strength) : 0;

  const apply = () => {
    if (!active || stale) return;
    if (layer) {
      recordMaskHistory();
      setMaskLayerAdjustment(layer.id, active.action.key, after);
    } else {
      applyAdjustments({ [active.action.key]: after });
    }
    quickPreview.set(null);
  };

  return (
    <div className="mb-3 space-y-2">
      <p className="text-xs text-muted-foreground">Quick actions · {target}</p>
      <div className="flex flex-wrap gap-1.5">
        {QUICK_ACTIONS.map((action) => (
          <button
            key={action.id}
            type="button"
            aria-pressed={active?.action.id === action.id}
            onClick={() => quickPreview.set({ action, strength: 100, layerId, from })}
            className="rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-muted aria-pressed:border-accent"
          >
            {action.label}
          </button>
        ))}
      </div>
      {active && stale && (
        <div role="status" className="space-y-2 rounded-md bg-muted p-2 text-xs">
          <p>Your edit changed, so this preview is out of date.</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => quickPreview.set({ ...active, from })}
              className="flex-1 rounded-md border border-accent py-1.5 font-medium"
            >
              Recompute
            </button>
            <button
              type="button"
              onClick={() => quickPreview.set(null)}
              className="flex-1 rounded-md border border-border py-1.5"
            >
              Discard
            </button>
          </div>
        </div>
      )}
      {active && !stale && (
        <div className="space-y-2 rounded-md bg-muted p-2 text-xs">
          <label className="flex items-center gap-2">
            Strength
            <input
              type="range"
              min={0}
              max={100}
              value={active.strength}
              onChange={(e) => quickPreview.set({ ...active, strength: Number(e.target.value) })}
              className="flex-1 accent-accent"
            />
            <span className="w-8 text-right tabular-nums">{active.strength}</span>
          </label>
          <p className="capitalize">
            {active.action.key}: {before} → {after}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={apply}
              disabled={after === before}
              className="flex-1 rounded-md border border-accent py-1.5 font-medium disabled:opacity-50"
            >
              Apply
            </button>
            <button
              type="button"
              onClick={() => quickPreview.set(null)}
              className="flex-1 rounded-md border border-border py-1.5"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
