import { useEffect, useRef, useState } from "react";
import { versionPreview } from "@/engine/storage/versionPreview";
import type { StoredPreset } from "@/engine/storage/presets";
import { useEditor } from "@/state/editor/EditorContext";
import { presetEdit } from "./presetLook";

type Preset = Pick<StoredPreset, "name" | "adjustments" | "curves">;

/**
 * Trying a preset on the photo without applying it (PRD R07). The canvas draws the preview; the
 * edit and its history are never touched, so Cancel has nothing to restore.
 */
export function usePresetPreview() {
  const { state, applyEdit } = useEditor();
  /** A preset tapped on a touch screen, waiting for Apply or Cancel. */
  const [pending, setPending] = useState<Preset | null>(null);
  const touched = useRef(false);

  const show = (preset: Preset) =>
    versionPreview.set({
      id: `preset:${preset.name}`,
      name: preset.name,
      edit: { ...state.edit, ...presetEdit(preset) },
      maskLayers: state.maskLayers,
    });
  const clear = () => {
    setPending(null);
    versionPreview.set(null);
  };

  // A preview never outlives the work it was made from, or the panel.
  useEffect(() => {
    setPending(null);
    versionPreview.set(null);
    return () => versionPreview.set(null);
  }, [state.edit, state.maskLayers, state.source]);

  const apply = (preset: Preset) => {
    clear();
    applyEdit(presetEdit(preset));
  };

  return {
    pending,
    cancel: clear,
    confirm: () => pending && apply(pending),
    /** The handlers for one preset's button. */
    handlers: (preset: Preset) => ({
      onPointerDown: (e: { pointerType: string }) => {
        touched.current = e.pointerType === "touch";
      },
      onPointerEnter: (e: { pointerType: string }) => {
        if (e.pointerType === "mouse" && !pending) show(preset);
      },
      onPointerLeave: (e: { pointerType: string }) => {
        if (e.pointerType === "mouse" && !pending) versionPreview.set(null);
      },
      onFocus: (e: { currentTarget: Element }) => {
        if (!pending && e.currentTarget.matches(":focus-visible")) show(preset);
      },
      onBlur: () => {
        if (!pending) versionPreview.set(null);
      },
      onClick: () => {
        const tapped = touched.current;
        touched.current = false;
        if (!tapped) return apply(preset);
        setPending(preset);
        show(preset);
      },
    }),
  };
}
