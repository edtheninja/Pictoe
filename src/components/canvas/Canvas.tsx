import { TextOverlayHandles } from "./TextOverlayHandles";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { quickValue } from "@/engine/image/quickActions";
import { isStale, quickPreview } from "@/engine/image/quickPreview";
import { versionPreview } from "@/engine/storage/versionPreview";
import { rangeHighlight } from "@/engine/image/rangeHighlight";
import { histogramStore } from "@/engine/image/histogramStore";
import { renderImage, outputSize } from "@/engine/image/render";
import { getRenderClient, type PreviewFrame } from "@/engine/image/renderClient";
import { useEditor } from "@/state/editor/EditorContext";
import { DEFAULT_ADJUSTMENTS, DEFAULT_CROP, identityCurves } from "@/types/editor";
import { CanvasControls } from "./CanvasControls";
import { CropOverlay } from "./CropOverlay";
import { HealOverlay } from "./HealOverlay";
import { MaskOverlay } from "./MaskOverlay";
import { PinchTracker } from "./pinch";

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;

export function Canvas() {
  const { state, setViewport, setError } = useEditor();
  const { source, viewport, showOriginal, activeTool } = state;
  // A saved version being compared is drawn in place of the current work.
  const compared = useSyncExternalStore(versionPreview.subscribe, versionPreview.get, () => null);
  const edit = compared?.edit ?? state.edit;
  const maskLayers = compared?.maskLayers ?? state.maskLayers;
  const containerRef = useRef<HTMLDivElement>(null);
  const highlighted = useSyncExternalStore(
    rangeHighlight.subscribe,
    rangeHighlight.get,
    () => null,
  );
  const asked = useSyncExternalStore(quickPreview.subscribe, quickPreview.get, () => null);
  // Out of date as soon as the work changes, and then it isn't drawn.
  const quick = asked && !isStale(asked, state) ? asked : null;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<number | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const pinch = useRef(new PinchTracker(MIN_ZOOM, MAX_ZOOM)).current;
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const isCropping = activeTool === "crop";
  const isMasking = activeTool === "mask";

  const out = useMemo(() => {
    if (!source) return { width: 1, height: 1 };
    const sizingEdit = isCropping ? { ...edit, crop: { ...DEFAULT_CROP } } : edit;
    return outputSize(source.width, source.height, sizingEdit);
  }, [source, edit, isCropping]);

  const fitScale = useMemo(() => {
    if (!box.width || !box.height) return 1;
    return Math.min((box.width - 64) / out.width, (box.height - 64) / out.height, 1.5);
  }, [box, out]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setBox({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Free the Worker's copy of the image when the editor is cleared.
  useEffect(() => {
    if (!source) getRenderClient()?.clearSource();
  }, [source]);

  // Preview render — downscaled to what the viewport can actually show. It runs in a Worker where
  // the browser supports that, so heavy edits don't freeze the page, and on the main thread
  // otherwise (or if the Worker ever fails).
  useEffect(() => {
    if (!source || !canvasRef.current) return;
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const maxDim = Math.min(
        2400,
        Math.max(640, Math.max(out.width, out.height) * fitScale * viewport.zoom * dpr),
      );
      // A quick action being tried out changes only what is drawn here.
      const tried = (current: number) => quickValue(quick!.action, current, quick!.strength);
      const shown =
        quick && !quick.layerId
          ? {
              ...edit.adjustments,
              [quick.action.key]: tried(edit.adjustments[quick.action.key]),
            }
          : edit.adjustments;
      const previewEdit = {
        ...edit,
        adjustments: showOriginal ? { ...DEFAULT_ADJUSTMENTS } : shown,
        healStrokes: showOriginal ? [] : edit.healStrokes,
        curves: showOriginal ? identityCurves() : edit.curves,
        // Text is placed on the cropped frame, so it is hidden while the whole photo shows.
        overlays: showOriginal || isCropping ? [] : edit.overlays,
        crop: isCropping ? { ...DEFAULT_CROP } : edit.crop,
        // The crop box is set on the uncorrected frame, so show that while cropping.
        ...(isCropping ? { perspectiveV: 0, perspectiveH: 0 } : {}),
      };
      const layers = showOriginal
        ? undefined
        : maskLayers.map((l) => ({
            ...l,
            ...(activeTool === "mask" && l.id === highlighted ? { highlight: true } : {}),
            ...(quick && quick.layerId === l.id
              ? {
                  adjustments: {
                    ...l.adjustments,
                    [quick.action.key]: tried(l.adjustments[quick.action.key]),
                  },
                }
              : {}),
          }));
      const failMessage =
        "Pictoe couldn't process this image. Try another image or check its format.";

      const renderOnMainThread = () => {
        if (!canvasRef.current) return;
        try {
          renderImage(
            source.element,
            source.width,
            source.height,
            previewEdit,
            canvasRef.current,
            maxDim,
            layers,
          );
          histogramStore.update(canvasRef.current);
        } catch {
          setError(failMessage);
        }
      };

      const drawFrame = (frame: PreviewFrame) => {
        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = frame.width;
          canvas.height = frame.height;
          canvas.getContext("2d")?.drawImage(frame.bitmap, 0, 0);
          histogramStore.update(canvas);
        }
        frame.bitmap.close();
      };

      const client = getRenderClient();
      if (!client || !client.usable()) {
        renderOnMainThread();
        return;
      }
      client.useSource(source.element, source.width, source.height);
      client.render(
        { edit: previewEdit, maxDimension: maxDim, maskLayers: layers },
        {
          done: drawFrame,
          error: () => setError(failMessage),
          unavailable: renderOnMainThread,
        },
      );
    });
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, [
    source,
    edit,
    showOriginal,
    isCropping,
    fitScale,
    viewport.zoom,
    out.width,
    out.height,
    setError,
    maskLayers,
    activeTool,
    highlighted,
    quick,
  ]);

  const zoomAt = useCallback(
    (nextZoom: number, px: number, py: number) => {
      const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom));
      const k = z / viewport.zoom;
      setViewport({
        zoom: z,
        panX: px - (px - viewport.panX) * k,
        panY: py - (py - viewport.panY) * k,
      });
    },
    [viewport, setViewport],
  );

  const zoomRef = useRef(zoomAt);
  zoomRef.current = zoomAt;
  const viewportZoomRef = useRef(viewport.zoom);
  viewportZoomRef.current = viewport.zoom;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left - rect.width / 2;
      const py = e.clientY - rect.top - rect.height / 2;
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1);
      zoomRef.current(viewportZoomRef.current * Math.exp(-dy * 0.0018), px, py);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // A finger can be lifted outside the canvas or the window can lose focus; don't keep phantom fingers.
  useEffect(() => {
    const release = (e: PointerEvent) => {
      pinch.up(e.pointerId);
    };
    const clear = () => pinch.reset();
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", clear);
    };
  }, [pinch]);

  /** Pointer position measured from the centre of the canvas, like the wheel zoom. */
  const fromCentre = (e: { clientX: number; clientY: number }) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left - rect.width / 2, y: e.clientY - rect.top - rect.height / 2 };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    // Two fingers always mean pinch-to-zoom and pan, whichever tool is active.
    if (pinch.down(e.pointerId, fromCentre(e), viewport)) {
      dragRef.current = null;
      return;
    }
    if (activeTool === "crop" || activeTool === "mask" || activeTool === "heal") return;
    // A text handle drags its layer, not the view.
    if ((e.target as HTMLElement).closest("[data-text-handle]")) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, panX: viewport.panX, panY: viewport.panY };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const pinched = pinch.move(e.pointerId, fromCentre(e));
    if (pinched) {
      setViewport(pinched);
      return;
    }
    const d = dragRef.current;
    if (!d) return;
    setViewport({ panX: d.panX + (e.clientX - d.x), panY: d.panY + (e.clientY - d.y) });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pinch.up(e.pointerId);
    dragRef.current = null;
  };

  if (!source) return null;

  const displayW = out.width * fitScale;
  const displayH = out.height * fitScale;

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-background"
      role="region"
      aria-label="Image canvas"
    >
      <div
        className="absolute inset-0 flex touch-none items-center justify-center"
        style={{
          cursor:
            activeTool === "crop" || activeTool === "mask" || activeTool === "heal"
              ? "default"
              : dragRef.current
                ? "grabbing"
                : "grab",
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div
          className="relative shadow-strong checker"
          style={{
            width: displayW,
            height: displayH,
            transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})`,
            transition:
              dragRef.current || pinch.active
                ? "none"
                : "transform 180ms cubic-bezier(0.22,1,0.36,1)",
          }}
        >
          <canvas
            ref={canvasRef}
            className="block h-full w-full select-none"
            aria-label={showOriginal ? "Original image" : "Edited image preview"}
          />
          {activeTool === "crop" && <CropOverlay />}
          {isMasking && <MaskOverlay />}
          {activeTool === "heal" && <HealOverlay />}
          {activeTool === "text" && !showOriginal && <TextOverlayHandles />}
        </div>
      </div>

      {showOriginal && (
        <div className="pointer-events-none absolute left-1/2 top-lg -translate-x-1/2 rounded-full bg-surface-elevated/90 px-md py-xs text-[12px] font-medium tracking-wide text-text-secondary backdrop-blur">
          Original
        </div>
      )}

      <CanvasControls />
    </div>
  );
}
