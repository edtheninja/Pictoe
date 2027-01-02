/**
 * Draws text layers on top of the finished picture: after crop, perspective and effects, so
 * nothing bends or dims the lettering. Positions and sizes are relative to the output frame, so
 * a small preview and a full-size export match.
 */
import type { Overlay, OverlayFont, TextOverlay } from "@/types/editor";
import { getAsset } from "./overlayAssets";
import type { AnyCtx2D } from "./canvasFactory";

export const FONT_STACKS: Record<OverlayFont, string> = {
  sans: "sans-serif",
  serif: "serif",
  mono: "monospace",
};

const LINE_HEIGHT = 1.2;
const SHADOW_BLUR = 0.15; // of the font size

const fontOf = (layer: TextOverlay, size: number) =>
  `${layer.bold ? 700 : 400} ${size}px ${FONT_STACKS[layer.font]}`;

let measurer: CanvasRenderingContext2D | null = null;

/** The space a layer's block takes in a w by h frame, before rotation. */
export function overlayBox(layer: Overlay, w: number, h: number) {
  const size = layer.size * Math.min(w, h);
  if (layer.kind === "image") return { width: size, height: size / layer.aspect };
  const lines = layer.text.split("\n");
  measurer ??= document.createElement("canvas").getContext("2d");
  if (measurer) measurer.font = fontOf(layer, size);
  const widths = lines.map((line) => measurer?.measureText(line).width ?? 0);
  return { width: Math.max(...widths), height: lines.length * size * LINE_HEIGHT };
}

export function drawOverlays(ctx: AnyCtx2D, w: number, h: number, overlays: readonly Overlay[]) {
  for (const layer of overlays) {
    if (layer.visible === false || layer.opacity <= 0) continue;
    const size = layer.size * Math.min(w, h);
    // A picture that could not be loaded is left out; the panel says so.
    const picture = layer.kind === "image" ? getAsset(layer.assetId) : undefined;
    if (layer.kind === "image" ? !picture : !layer.text.trim()) continue;

    ctx.save();
    ctx.filter = "none";
    ctx.globalAlpha = layer.opacity / 100;
    ctx.globalCompositeOperation = layer.blend === "normal" ? "source-over" : layer.blend;
    ctx.translate(layer.x * w, layer.y * h);
    ctx.rotate((layer.angle * Math.PI) / 180);
    if (layer.kind === "image") {
      const height = size / layer.aspect;
      ctx.drawImage(picture!, -size / 2, -height / 2, size, height);
      ctx.restore();
      continue;
    }
    const lines = layer.text.split("\n");
    ctx.font = fontOf(layer, size);
    ctx.fillStyle = layer.color;
    ctx.textBaseline = "middle";
    ctx.textAlign = layer.align;
    if (layer.shadow) {
      ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
      ctx.shadowBlur = size * SHADOW_BLUR;
    }

    // The block is centred on (x, y); alignment only moves lines within it.
    const width = Math.max(...lines.map((line) => ctx.measureText(line).width));
    const x = layer.align === "left" ? -width / 2 : layer.align === "right" ? width / 2 : 0;
    const top = (-(lines.length - 1) * size * LINE_HEIGHT) / 2;
    lines.forEach((line, i) => ctx.fillText(line, x, top + i * size * LINE_HEIGHT));
    ctx.restore();
  }
}
