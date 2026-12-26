import type { EditState, MaskLayer } from "@/types/editor";
import type { QuickAction } from "./quickActions";

/** A quick action being tried out. A view setting: nothing is saved until Apply. */
export type QuickPreview = {
  action: QuickAction;
  strength: number;
  layerId: string | null;
  /** The work the preview was made from. */
  from: Work;
} | null;

type Work = { edit: EditState; maskLayers: MaskLayer[] };

/** True once anything has been edited since the preview began (PRD R11). */
export const isStale = (preview: NonNullable<QuickPreview>, now: Work) =>
  preview.from.edit !== now.edit || preview.from.maskLayers !== now.maskLayers;

let current: QuickPreview = null;
const listeners = new Set<() => void>();

export const quickPreview = {
  get: () => current,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  set(next: QuickPreview) {
    current = next;
    listeners.forEach((listener) => listener());
  },
};
