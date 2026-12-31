import { drawOverlays } from "./overlays";
import type { EditState, MaskLayer, Adjustments, CurvesState } from "@/types/editor";
import type { MaskShape, MaskStroke, RasterMask } from "@/types/editor";
import {
  applyFilterFallback,
  filterString,
  NO_FILTER,
  supportsCanvasFilter,
  type FilterParams,
} from "./canvasFilter";
import { createCanvas, get2dContext, type AnyCanvas, type AnyCtx2D } from "./canvasFactory";
import { applyColorStage, planColorStage } from "./colorStage";
import {
  ORIGINAL_SIZE,
  resolveExportSize,
  type ResolvedSize,
  type SizeSetting,
} from "./exportSize";
import { exportWithFallback, type ExportResult } from "./exportFallback";
import { reduceNoise } from "./denoise";
import { applyEffects } from "./effects";
import { isRangeShape, paintRangeMask } from "./rangeMask";
import { hasPerspective, warpPixels } from "./perspective";
import { healedSource } from "./healedSource";
import { MaskCache } from "./maskCache";
import { scaledSize } from "./outputScale";
import { buildLocalFilterParams, localStageAdjustments } from "./localAdjustments";
import { layerHasEffect, linearToPixels, radialToPixels } from "./maskShapes";
import { rasterToRgba, rasterTransform } from "./maskRaster";
import { timed } from "./profile";
import {
  frameOf,
  frameOutputSize,
  maskFrameKey,
  radiusToPixels,
  sourceToOutput,
  straightenZoom,
  type MaskFrame,
} from "./maskSpace";

/**
 * Pure rendering engine. Knows nothing about React.
 * The same pipeline drives the interactive preview (downscaled) and the
 * final export (full resolution), so what you see is what you get.
 */

export type RenderTarget = HTMLCanvasElement | OffscreenCanvas;

type Ctx2D = AnyCtx2D;

/** Size of the output for a given edit state and source dimensions. */
export function outputSize(srcW: number, srcH: number, edit: EditState) {
  const swap =
    ((edit.rotation % 360) + 360) % 360 === 90 || ((edit.rotation % 360) + 360) % 360 === 270;
  const baseW = swap ? srcH : srcW;
  const baseH = swap ? srcW : srcH;
  // Straightening enlarges the photo, so fewer of its pixels are left in the frame.
  const zoom = straightenZoom(baseW, baseH, edit.straighten);
  return {
    width: Math.max(1, Math.round((baseW / zoom) * edit.crop.width)),
    height: Math.max(1, Math.round((baseH / zoom) * edit.crop.height)),
  };
}

function buildFilterParams(a: Adjustments, scale: number): FilterParams {
  const brightness = 1 + (a.exposure / 100) * 0.55 + (a.brightness / 100) * 0.4;
  const contrast = 1 + (a.contrast / 100) * 0.6 + (a.clarity / 100) * 0.25;
  const saturate = Math.max(0, 1 + a.saturation / 100 + (a.vibrance / 100) * 0.5);
  return {
    brightness: clamp(brightness, 0.05, 4),
    contrast: clamp(contrast, 0.05, 4),
    saturate,
    blurPx: (a.blur / 100) * 24 * scale,
  };
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

function clampByte(v: number) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Real unsharp-mask sharpening: blur a copy of the current canvas, then push
 * each pixel away from its blurred neighbor. Operates on whatever's already
 * been drawn, so it runs after the base image and tone layers are composited.
 */
/** `scale` is this render's size as a share of the full-size export, so a preview matches it. */
function sharpen(
  ctx: Ctx2D,
  target: RenderTarget,
  w: number,
  h: number,
  amount: number,
  scale: number,
) {
  if (amount <= 0) return;

  const original = ctx.getImageData(0, 0, w, h);

  const blurCtx = get2dContext(createCanvas(w, h));
  if (!blurCtx) return;

  const wanted = (1 + (amount / 100) * 3) * scale;
  const nativeBlur = supportsCanvasFilter();
  // The stand-in blur can't go below about a pixel, so there the strength is turned down instead.
  const radius = nativeBlur ? wanted : Math.max(1, wanted);
  if (nativeBlur) blurCtx.filter = `blur(${radius.toFixed(2)}px)`;
  blurCtx.drawImage(target as CanvasImageSource, 0, 0, w, h);
  if (!nativeBlur) applyFilterFallback(blurCtx, w, h, { ...NO_FILTER, blurPx: radius });
  const blurred = blurCtx.getImageData(0, 0, w, h);

  const strength = (amount / 100) * 1.4 * (wanted / radius);
  const o = original.data;
  const b = blurred.data;
  for (let i = 0; i < o.length; i += 4) {
    o[i] = clampByte(o[i]! + strength * (o[i]! - b[i]!));
    o[i + 1] = clampByte(o[i + 1]! + strength * (o[i + 1]! - b[i + 1]!));
    o[i + 2] = clampByte(o[i + 2]! + strength * (o[i + 2]! - b[i + 2]!));
  }

  ctx.putImageData(original, 0, 0);
}

function tone(ctx: Ctx2D, w: number, h: number, a: Adjustments) {
  const layer = (color: string, alpha: number, mode: GlobalCompositeOperation) => {
    if (alpha <= 0.001) return;
    ctx.save();
    ctx.globalCompositeOperation = mode;
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  };

  // Highlights, shadows, whites and blacks are luminosity-weighted and live in the colour stage
  // (tonal.ts); only the colour casts below are still blend layers.
  layer("#ff9a3c", (Math.max(0, a.temperature) / 100) * 0.35, "soft-light");
  layer("#3ca5ff", (Math.max(0, -a.temperature) / 100) * 0.35, "soft-light");
  layer("#ff3cf0", (Math.max(0, a.tint) / 100) * 0.25, "soft-light");
  layer("#54ff3c", (Math.max(0, -a.tint) / 100) * 0.25, "soft-light");
}

/** All per-pixel colour work in one read and one write; skipped entirely when nothing is active. */
function applyColorStagePass(
  ctx: Ctx2D,
  w: number,
  h: number,
  a: Adjustments,
  curves?: CurvesState,
) {
  const plan = planColorStage(a, curves);
  if (!plan) return;
  const imageData = ctx.getImageData(0, 0, w, h);
  applyColorStage(imageData.data, plan);
  ctx.putImageData(imageData, 0, 0);
}

function createMaskCanvas(w: number, h: number): AnyCanvas {
  return createCanvas(w, h);
}

/** Draws brush strokes (normalized to the output frame) onto a mask canvas.
 *  Strokes are composited in order, so drawing only new strokes onto an
 *  existing canvas gives the same result as redrawing all of them. */
function drawMaskStrokes(
  canvas: AnyCanvas,
  w: number,
  h: number,
  strokes: readonly MaskStroke[],
  frame: MaskFrame,
) {
  const mctx = get2dContext(canvas)!;
  const scale = w / frameOutputSize(frame).width;

  for (const stroke of strokes) {
    const p = sourceToOutput(stroke, frame);
    const cx = p.x * w;
    const cy = p.y * h;
    const r = radiusToPixels(stroke.radius, frame, scale);

    const softness = Math.max(0, Math.min(100, stroke.softness ?? 30));

    mctx.save();

    mctx.globalCompositeOperation = stroke.mode === "erase" ? "destination-out" : "source-over";

    if (softness === 0) {
      mctx.fillStyle = "rgba(255,255,255,1)";
    } else {
      const grad = mctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      const innerStop = 1 - softness / 100;

      grad.addColorStop(0, "rgba(255,255,255,1)");
      grad.addColorStop(innerStop, "rgba(255,255,255,1)");
      grad.addColorStop(1, "rgba(255,255,255,0)");

      mctx.fillStyle = grad;
    }

    mctx.beginPath();
    mctx.arc(cx, cy, r, 0, Math.PI * 2);
    mctx.fill();

    mctx.restore();
  }
}

/** Draws a gradient mask (white, fading to transparent) filling the whole canvas.
 *  Cheap enough (one gradient fill) that it is redrawn every render, not cached. */
function drawMaskShape(
  canvas: AnyCanvas,
  w: number,
  h: number,
  shape: MaskShape,
  frame: MaskFrame,
) {
  const mctx = get2dContext(canvas)!;
  if (isRangeShape(shape)) return; // painted from the pixels in applyMaskLayer

  if (shape.kind === "linear") {
    const { from, to } = linearToPixels(shape, frame, w, h);
    const grad = mctx.createLinearGradient(from.x, from.y, to.x, to.y);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    mctx.fillStyle = grad;
    mctx.fillRect(0, 0, w, h);
    return;
  }

  const { centre, axisX, axisY, innerStop } = radialToPixels(shape, frame, w, h);
  mctx.save();
  // Draw a unit circle, then let the transform stretch it into the ellipse (any rotation or
  // flip is already in the axis vectors).
  mctx.setTransform(axisX.x, axisX.y, axisY.x, axisY.y, centre.x, centre.y);
  if (innerStop >= 1) {
    mctx.fillStyle = "rgba(255,255,255,1)";
  } else {
    const grad = mctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(innerStop, "rgba(255,255,255,1)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    mctx.fillStyle = grad;
  }
  mctx.beginPath();
  mctx.arc(0, 0, 1, 0, Math.PI * 2);
  mctx.fill();
  mctx.restore();
}

/** Preview masks are cached per layer. Exports skip the cache so a full-resolution
 *  mask isn't kept in memory afterwards. Resolution-independent either way. */
const previewMaskCache = new MaskCache<AnyCanvas, MaskFrame>(
  createMaskCanvas,
  drawMaskStrokes,
  maskFrameKey,
);

/** The small canvas holding a bitmap mask's pixels, kept per layer for previews while the mask's
 *  key and size are unchanged. Exports skip the cache, like brush masks. */
const previewRasterCache = new Map<
  string,
  { key: string; width: number; height: number; canvas: AnyCanvas }
>();

function rasterPixelsCanvas(layerId: string, raster: RasterMask, cached: boolean): AnyCanvas {
  const hit = cached ? previewRasterCache.get(layerId) : undefined;
  if (hit && hit.key === raster.key && hit.width === raster.width && hit.height === raster.height) {
    return hit.canvas;
  }
  const canvas = createCanvas(raster.width, raster.height);
  get2dContext(canvas)!.putImageData(
    new ImageData(rasterToRgba(raster), raster.width, raster.height),
    0,
    0,
  );
  if (cached) {
    previewRasterCache.set(layerId, {
      key: raster.key,
      width: raster.width,
      height: raster.height,
      canvas,
    });
  }
  return canvas;
}

/** Stretches a bitmap mask over the whole source image, as seen through the current crop,
 *  rotation and flip, onto an output-sized mask canvas. */
function drawMaskRaster(
  canvas: AnyCanvas,
  w: number,
  h: number,
  layer: MaskLayer & { raster: RasterMask },
  frame: MaskFrame,
  cached: boolean,
) {
  const mctx = get2dContext(canvas)!;
  const [a, b, c, d, e, f] = rasterTransform(layer.raster, frame, w, h);
  mctx.imageSmoothingEnabled = true;
  mctx.imageSmoothingQuality = "high";
  mctx.setTransform(a, b, c, d, e, f);
  mctx.drawImage(rasterPixelsCanvas(layer.id, layer.raster, cached) as CanvasImageSource, 0, 0);
}

function rasterizeMask(
  w: number,
  h: number,
  strokes: readonly MaskStroke[],
  frame: MaskFrame,
): AnyCanvas {
  const canvas = createMaskCanvas(w, h);
  drawMaskStrokes(canvas, w, h, strokes, frame);
  return canvas;
}

/**
 * Applies one local (masked) layer: re-draws the already-rendered image
 * through that layer's own filter (so local edits stack on top of the
 * global edit, not a separately-graded version), cuts it down to the
 * painted area via destination-in compositing, then composites the result
 * back onto the main render target.
 */
function applyMaskLayer(
  ctx: Ctx2D,
  target: RenderTarget,
  w: number,
  h: number,
  layer: MaskLayer,
  cached: boolean,
  frame: MaskFrame,
  scale: number,
) {
  if (!layer.highlight && !layerHasEffect(layer)) return;

  const temp = createCanvas(w, h);
  const tctx = get2dContext(temp);
  if (!tctx) return;

  const localFilter = buildLocalFilterParams(layer.adjustments);
  const nativeLocal = supportsCanvasFilter();
  if (nativeLocal) tctx.filter = filterString(localFilter);
  tctx.drawImage(target as CanvasImageSource, 0, 0, w, h);
  if (nativeLocal) tctx.filter = "none";
  else applyFilterFallback(tctx, w, h, localFilter);

  // Colour casts, the same blend layers as the global temperature and tint sliders.
  const cast = (color: string, amount: number, strength: number) => {
    if (amount < 0.5) return;
    tctx.save();
    tctx.globalCompositeOperation = "soft-light";
    tctx.globalAlpha = clamp(amount / 100, 0, 1) * strength;
    tctx.fillStyle = color;
    tctx.fillRect(0, 0, w, h);
    tctx.restore();
  };
  const adj = layer.adjustments;
  cast("#ff9a3c", Math.max(0, adj.temperature), 0.35);
  cast("#3ca5ff", Math.max(0, -adj.temperature), 0.35);
  cast("#ff3cf0", Math.max(0, adj.tint), 0.25);
  cast("#54ff3c", Math.max(0, -adj.tint), 0.25);

  // Highlights and shadows: the colour stage, run on this area's scratch canvas only.
  applyColorStagePass(tctx, w, h, localStageAdjustments(adj));

  // Sharpness: unsharp mask on the scratch canvas, so only the masked part is sharpened.
  sharpen(tctx, temp as RenderTarget, w, h, adj.sharpness, scale);

  let mask: AnyCanvas;
  if (layer.shape && isRangeShape(layer.shape)) {
    // Read from the picture as it stands, before this area's own changes.
    mask = createMaskCanvas(w, h);
    const mctx = get2dContext(mask)!;
    const selection = mctx.createImageData(w, h);
    paintRangeMask(layer.shape, ctx.getImageData(0, 0, w, h).data, selection.data);
    mctx.putImageData(selection, 0, 0);
    if (layer.highlight) {
      tctx.fillStyle = "rgb(255, 40, 40)";
      tctx.globalAlpha = 0.65;
      tctx.fillRect(0, 0, w, h);
      tctx.globalAlpha = 1;
    }
  } else if (layer.shape) {
    mask = createMaskCanvas(w, h);
    drawMaskShape(mask, w, h, layer.shape, frame);
  } else if (layer.raster) {
    mask = createMaskCanvas(w, h);
    drawMaskRaster(mask, w, h, { ...layer, raster: layer.raster }, frame, cached);
  } else {
    mask = cached
      ? previewMaskCache.get(layer.id, layer.strokes, w, h, frame)
      : rasterizeMask(w, h, layer.strokes, frame);
  }
  // Keep the filtered copy where the mask is (destination-in), or everywhere except where
  // the mask is when the layer is inverted (destination-out).
  tctx.globalCompositeOperation = layer.invert ? "destination-out" : "destination-in";
  tctx.drawImage(mask, 0, 0);

  ctx.drawImage(temp, 0, 0);
}

/**
 * Renders the source image through the edit state onto `target`.
 * `maxDimension` downscales for fast interactive previews; omit for export quality.
 * `maskLayers` (optional) are applied last, each stacking on top of everything above.
 * `cacheMasks` says whether mask pixels may come from, and go into, the preview caches. By default
 * only sized (preview) renders use them; an export passes false so no full-size mask stays behind.
 */
export function renderImage(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  edit: EditState,
  target: RenderTarget,
  maxDimension?: number,
  maskLayers?: MaskLayer[],
  cacheMasks?: boolean,
) {
  return timed("total", () =>
    renderPipeline(source, srcW, srcH, edit, target, maxDimension, maskLayers, cacheMasks),
  );
}

function renderPipeline(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  edit: EditState,
  target: RenderTarget,
  maxDimension: number | undefined,
  maskLayers: MaskLayer[] | undefined,
  cacheMasks: boolean | undefined,
) {
  const out = outputSize(srcW, srcH, edit);
  // Clone strokes are applied to a cached copy of the source, before crop, rotation and filters.
  const drawSource = edit.healStrokes?.length
    ? healedSource.get(source, srcW, srcH, edit.healStrokes)
    : source;
  const { width: w, height: h, scale } = scaledSize(out.width, out.height, maxDimension);
  target.width = w;
  target.height = h;

  const ctx = target.getContext("2d") as Ctx2D | null;
  if (!ctx) throw new Error("no-2d-context");

  ctx.clearRect(0, 0, w, h);
  ctx.save();

  const rot = (((edit.rotation % 360) + 360) % 360) as number;
  const swap = rot === 90 || rot === 270;
  const rotW = (swap ? srcH : srcW) * (w / out.width);
  const rotH = (swap ? srcW : srcH) * (h / out.height);

  // The frame that crop is measured against; smaller than the photo when it is straightened.
  const zoom = straightenZoom(rotW, rotH, edit.straighten);
  const frameW = rotW / zoom;
  const frameH = rotH / zoom;
  ctx.translate(-edit.crop.x * frameW, -edit.crop.y * frameH);

  const filterParams = buildFilterParams(
    edit.adjustments,
    Math.max(w, h) / Math.max(out.width, out.height),
  );
  const nativeFilter = supportsCanvasFilter();
  if (nativeFilter) ctx.filter = filterString(filterParams);
  (ctx as CanvasRenderingContext2D).imageSmoothingQuality = "high";

  ctx.translate(frameW / 2, frameH / 2);
  if (edit.straighten) ctx.rotate((edit.straighten * Math.PI) / 180);
  ctx.rotate((rot * Math.PI) / 180);
  if (edit.flipH) ctx.scale(-1, 1);
  const dw = swap ? rotH : rotW;
  const dh = swap ? rotW : rotH;
  timed("draw (+native filter)", () => ctx.drawImage(drawSource, -dw / 2, -dh / 2, dw, dh));
  ctx.restore();
  // Safari/iOS ignore ctx.filter, so apply the same chain with pixel maths instead.
  if (!nativeFilter) {
    timed("filter fallback (pixels)", () => applyFilterFallback(ctx, w, h, filterParams));
  }

  ctx.save();
  ctx.filter = "none";
  timed("tone layers", () => tone(ctx, w, h, edit.adjustments));
  ctx.restore();

  timed("colour stage", () => applyColorStagePass(ctx, w, h, edit.adjustments, edit.curves));

  // Before sharpening, so that noise isn't sharpened first.
  const { noise, colorNoise } = edit.adjustments;
  if (noise || colorNoise) {
    timed("denoise", () => {
      const pixels = ctx.getImageData(0, 0, w, h);
      reduceNoise(pixels.data, w, h, noise, colorNoise);
      ctx.putImageData(pixels, 0, 0);
    });
  }

  const fullScale = Math.min(1, w / outputSize(srcW, srcH, edit).width);
  timed("sharpen", () => sharpen(ctx, target, w, h, edit.adjustments.sharpness, fullScale));

  if (maskLayers) {
    // Only interactive previews (which pass maxDimension) use the cache, unless told otherwise.
    const cached = cacheMasks ?? maxDimension !== undefined;
    // Masks are drawn on the uncorrected frame and warped together with the photo below.
    const frame = { ...frameOf(srcW, srcH, edit), perspective: undefined };
    // Prune only when masks are actually supplied, so holding "compare with
    // original" (which passes none) doesn't throw the cache away.
    if (cached) {
      const live = maskLayers.map((l) => l.id);
      previewMaskCache.prune(live);
      for (const id of previewRasterCache.keys()) {
        if (!live.includes(id)) previewRasterCache.delete(id);
      }
    }
    timed("local masks", () => {
      for (const layer of maskLayers) {
        applyMaskLayer(ctx, target, w, h, layer, cached, frame, fullScale);
      }
    });
  }

  const perspective = { vertical: edit.perspectiveV, horizontal: edit.perspectiveH };
  if (hasPerspective(perspective)) {
    timed("perspective", () => {
      const pixels = ctx.getImageData(0, 0, w, h);
      pixels.data.set(warpPixels(pixels.data, w, h, perspective));
      ctx.putImageData(pixels, 0, 0);
    });
  }

  const { dehaze, texture, vignette, grain } = edit.adjustments;
  if (dehaze || texture || vignette || grain) {
    timed("effects", () => {
      const pixels = ctx.getImageData(0, 0, w, h);
      applyEffects(pixels.data, w, h, { dehaze, texture, vignette, grain });
      ctx.putImageData(pixels, 0, 0);
    });
  }

  // Last, so effects and perspective leave the lettering alone.
  if (edit.overlays?.length) timed("text layers", () => drawOverlays(ctx, w, h, edit.overlays));

  return { width: w, height: h };
}

/**
 * Where an export can be rendered and encoded off the main thread (see renderClient.ts). Kept as
 * a small interface so this file doesn't depend on the Worker plumbing.
 *
 * `exportBlob` resolves `"unavailable"` when it can't take the job at all (no Worker, the image
 * isn't loaded there, the Worker died), and the export then runs here on the main thread.
 * Otherwise it resolves with what the Worker made; a null blob means the browser couldn't
 * encode an image that large, and the caller tries a smaller one, exactly as it does here.
 */
export type ExportOffload = {
  exportBlob(
    source: CanvasImageSource,
    request: {
      edit: EditState;
      maskLayers: MaskLayer[] | undefined;
      format: string;
      quality: number;
      maxDimension: number;
    },
  ): Promise<{ blob: Blob | null; width: number; height: number } | "unavailable">;
};

/**
 * Renders the edit at full size and encodes it. If the browser can't make a canvas that large
 * (or runs out of memory), it steps down to the largest size that works and says so in the result.
 * With `offload`, the rendering and encoding happen in the Worker so the page stays responsive
 * during a large export; anything the Worker can't do falls back to this thread.
 */
export async function exportImageSafely(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  edit: EditState,
  format: string,
  quality: number,
  maskLayers?: MaskLayer[],
  size: SizeSetting = ORIGINAL_SIZE,
  offload?: ExportOffload | null,
): Promise<ExportResult & { full: { width: number; height: number }; requested: ResolvedSize }> {
  const full = outputSize(srcW, srcH, edit);
  // The size asked for. The browser-limit fallback steps down from here, not from the full size,
  // so a file is only ever "scaled" (smaller than asked) when the browser could not make it.
  const requested = resolveExportSize(size, full.width, full.height);
  const result = await exportWithFallback(
    requested.width,
    requested.height,
    async (maxDimension) => {
      if (offload) {
        const made = await offload.exportBlob(source, {
          edit,
          maskLayers,
          format,
          quality,
          maxDimension,
        });
        // A file of another type means the Worker's encoder can't make this format (Safari's
        // OffscreenCanvas quietly writes PNG for WebP). The page's own encoder may still manage.
        if (made !== "unavailable" && (made.blob === null || made.blob.type === format)) {
          return made;
        }
      }
      const canvas = document.createElement("canvas");
      try {
        const { width, height } = renderImage(
          source,
          srcW,
          srcH,
          edit,
          canvas,
          maxDimension,
          maskLayers,
          false,
        );
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, format, quality),
        );
        return { blob, width, height };
      } finally {
        canvas.width = 0; // give the pixel memory back before a smaller retry
        canvas.height = 0;
      }
    },
  );
  return { ...result, full, requested };
}

export async function exportImage(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  edit: EditState,
  format: string,
  quality: number,
  maskLayers?: MaskLayer[],
): Promise<Blob> {
  return (await exportImageSafely(source, srcW, srcH, edit, format, quality, maskLayers)).blob;
}
