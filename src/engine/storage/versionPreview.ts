import type { Version } from "./versions";

/** The version being looked at in place of the current work. A view setting, never saved. */
let current: Version | null = null;
const listeners = new Set<() => void>();

export const versionPreview = {
  get: () => current,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  set(next: Version | null) {
    current = next;
    listeners.forEach((listener) => listener());
  },
};
