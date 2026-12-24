import type { QuickAction } from "./quickActions";

/** A quick action being tried out. A view setting: nothing is saved until Apply. */
export type QuickPreview = { action: QuickAction; strength: number; layerId: string | null } | null;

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
