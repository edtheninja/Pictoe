/** Which range mask is being shown in red on the photo. A view setting, never saved. */
let current: string | null = null;
const listeners = new Set<() => void>();

export const rangeHighlight = {
  get: () => current,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  toggle(layerId: string) {
    current = current === layerId ? null : layerId;
    listeners.forEach((listener) => listener());
  },
};
