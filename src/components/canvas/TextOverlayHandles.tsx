import { useRef } from "react";
import { useEditor } from "@/state/editor/EditorContext";
import { frameOf, frameOutputSize } from "@/engine/image/maskSpace";
import { overlayBox } from "@/engine/image/overlays";
import { nudged, updateLayer } from "@/features/text/layers";
import { leaveField } from "@/features/text/leaveField";
import type { Overlay } from "@/types/editor";

const STEP = 0.005;
const BIG_STEP = 0.05;
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

type Drag = { pointer: number; x: number; y: number; layer: Overlay };

/**
 * A handle over each text layer: drag it, or focus it and use the arrow keys. The lettering
 * itself is drawn on the canvas underneath. One drag is one undo step, and a second finger
 * (a pinch) puts the layer back.
 */
export function TextOverlayHandles() {
  const {
    state,
    applyEdit,
    applyEditLive,
    setActiveOverlay,
    beginInteraction,
    endInteraction,
    cancelInteraction,
  } = useEditor();
  const containerRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const { source, edit } = state;
  if (!source) return null;

  const size = frameOutputSize(frameOf(source.width, source.height, edit));

  const move = (layer: Overlay, dx: number, dy: number) => ({
    overlays: updateLayer(edit.overlays, layer.id, nudged(layer, dx, dy)),
  });

  return (
    <div
      ref={containerRef}
      className="pointer-events-none absolute inset-0"
      onPointerDownCapture={(e) => {
        if (drag.current && e.pointerId !== drag.current.pointer) {
          drag.current = null;
          cancelInteraction();
        }
      }}
    >
      {edit.overlays.map((layer) => {
        if (layer.visible === false) return null;
        const box = overlayBox(layer, size.width, size.height);
        const selected = layer.id === state.activeOverlayId;
        const finish = () => {
          if (!drag.current) return;
          drag.current = null;
          endInteraction();
        };
        return (
          <button
            key={layer.id}
            type="button"
            data-text-handle
            aria-label={
              layer.kind === "image" ? "Move picture" : `Move text: ${layer.text.trim() || "empty"}`
            }
            aria-pressed={selected}
            className={`pointer-events-auto absolute min-h-6 min-w-6 cursor-move touch-none border ${
              selected ? "border-dashed border-accent" : "border-transparent"
            }`}
            style={{
              left: `${layer.x * 100}%`,
              top: `${layer.y * 100}%`,
              width: `${(box.width / size.width) * 100}%`,
              height: `${(box.height / size.height) * 100}%`,
              transform: `translate(-50%, -50%) rotate(${layer.angle}deg)`,
            }}
            onFocus={() => setActiveOverlay(layer.id)}
            onPointerDown={(e) => {
              if (drag.current) return;
              leaveField();
              setActiveOverlay(layer.id);
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, layer };
              beginInteraction();
            }}
            onPointerMove={(e) => {
              const from = drag.current;
              const rect = containerRef.current?.getBoundingClientRect();
              if (!from || from.pointer !== e.pointerId || !rect) return;
              const dx = (e.clientX - from.x) / rect.width;
              const dy = (e.clientY - from.y) / rect.height;
              applyEditLive(move(from.layer, dx, dy));
            }}
            onPointerUp={finish}
            onPointerCancel={finish}
            onKeyDown={(e) => {
              const arrow = ARROWS[e.key];
              if (!arrow) return;
              e.preventDefault();
              e.stopPropagation();
              const step = e.shiftKey ? BIG_STEP : STEP;
              applyEdit(move(layer, arrow[0] * step, arrow[1] * step));
            }}
          />
        );
      })}
    </div>
  );
}
