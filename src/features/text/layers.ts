/** Pure changes to the list of text layers. The last one in the list is drawn on top. */
import { MAX_OVERLAYS, type TextOverlay } from "@/types/editor";

export function newTextLayer(id: string): TextOverlay {
  return {
    id,
    kind: "text",
    x: 0.5,
    y: 0.5,
    angle: 0,
    opacity: 100,
    blend: "normal",
    text: "Your text",
    font: "sans",
    size: 0.08,
    color: "#ffffff",
    bold: false,
    align: "center",
    shadow: true,
  };
}

// Not crypto.randomUUID: it is missing on plain http, as when testing over a local network.
export const newLayerId = () =>
  `text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const addLayer = (layers: TextOverlay[], layer: TextOverlay) =>
  layers.length >= MAX_OVERLAYS ? layers : [...layers, layer];

export const updateLayer = (layers: TextOverlay[], id: string, patch: Partial<TextOverlay>) =>
  layers.map((l) => (l.id === id ? { ...l, ...patch } : l));

export const removeLayer = (layers: TextOverlay[], id: string) => layers.filter((l) => l.id !== id);

/** Moves a layer one step: 1 towards the top, -1 towards the bottom. */
export function moveLayer(layers: TextOverlay[], id: string, step: 1 | -1) {
  const from = layers.findIndex((l) => l.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= layers.length) return layers;
  const next = [...layers];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The new centre after a move, kept inside the picture. */
export const nudged = (layer: TextOverlay, dx: number, dy: number) => ({
  x: clamp01(layer.x + dx),
  y: clamp01(layer.y + dy),
});
