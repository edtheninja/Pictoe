/** Pure changes to the list of text layers. The last one in the list is drawn on top. */
import { MAX_OVERLAYS, type ImageOverlay, type Overlay, type TextOverlay } from "@/types/editor";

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

export const addLayer = (layers: Overlay[], layer: Overlay) =>
  layers.length >= MAX_OVERLAYS ? layers : [...layers, layer];

export type LayerPatch = Partial<TextOverlay> | Partial<ImageOverlay>;

export const updateLayer = (layers: Overlay[], id: string, patch: LayerPatch) =>
  layers.map((l) => (l.id === id ? ({ ...l, ...patch } as Overlay) : l));

/** One picture per photo: a new one takes the old one's place, position and size. */
export function putPicture(layers: Overlay[], id: string, assetId: string, aspect: number) {
  const old = layers.find((l) => l.kind === "image");
  if (old) return { id: old.id, layers: updateLayer(layers, old.id, { assetId, aspect }) };
  const layer: ImageOverlay = {
    id,
    kind: "image",
    assetId,
    aspect,
    x: 0.5,
    y: 0.5,
    angle: 0,
    opacity: 100,
    blend: "normal",
    size: 0.3,
  };
  return { id, layers: addLayer(layers, layer) };
}

export const removeLayer = (layers: Overlay[], id: string) => layers.filter((l) => l.id !== id);

/** Moves a layer one step: 1 towards the top, -1 towards the bottom. */
export function moveLayer(layers: Overlay[], id: string, step: 1 | -1) {
  const from = layers.findIndex((l) => l.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= layers.length) return layers;
  const next = [...layers];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The new centre after a move, kept inside the picture. */
export const nudged = (layer: Overlay, dx: number, dy: number) => ({
  x: clamp01(layer.x + dx),
  y: clamp01(layer.y + dy),
});
