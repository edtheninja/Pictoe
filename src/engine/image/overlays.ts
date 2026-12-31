/**
 * Draws text layers on top of the finished picture: after crop, perspective and effects, so
 * nothing bends or dims the lettering. Positions and sizes are relative to the output frame, so
 * a small preview and a full-size export match.
 */
import type { OverlayFont, TextOverlay } from "@/types/editor";
import type { AnyCtx2D } from "./canvasFactory";

export const FONT_STACKS: Record<OverlayFont, string> = {
  sans: "sans-serif",
  serif: "serif",
  mono: "monospace",
};

const LINE_HEIGHT = 1.2;
const SHADOW_BLUR = 0.15; // of the font size

export function drawOverlays(
  ctx: AnyCtx2D,
  w: number,
  h: number,
  overlays: readonly TextOverlay[],
) {
  for (const layer of overlays) {
    if (layer.visible === false || layer.opacity <= 0 || !layer.text.trim()) continue;
    const size = layer.size * Math.min(w, h);
    const lines = layer.text.split("\n");

    ctx.save();
    ctx.filter = "none";
    ctx.globalAlpha = layer.opacity / 100;
    ctx.globalCompositeOperation = layer.blend === "normal" ? "source-over" : layer.blend;
    ctx.translate(layer.x * w, layer.y * h);
    ctx.rotate((layer.angle * Math.PI) / 180);
    ctx.font = `${layer.bold ? 700 : 400} ${size}px ${FONT_STACKS[layer.font]}`;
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
