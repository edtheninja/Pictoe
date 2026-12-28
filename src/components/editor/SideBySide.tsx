import { useEffect, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { renderImage } from "@/engine/image/render";
import type { Version } from "@/engine/storage/versions";
import { useEditor } from "@/state/editor/EditorContext";
import type { EditState, MaskLayer } from "@/types/editor";

/** Enough to judge a picture at half a screen's width. */
const SIZE = 1400;

function Pane({
  label,
  edit,
  maskLayers,
}: {
  label: string;
  edit: EditState;
  maskLayers: MaskLayer[];
}) {
  const { state } = useEditor();
  const canvas = useRef<HTMLCanvasElement>(null);
  const { source } = state;

  useEffect(() => {
    if (!source || !canvas.current) return;
    renderImage(
      source.element,
      source.width,
      source.height,
      edit,
      canvas.current,
      SIZE,
      maskLayers,
    );
  }, [source, edit, maskLayers]);

  return (
    <figure className="flex min-h-0 min-w-0 flex-1 flex-col items-center gap-1">
      <canvas
        ref={canvas}
        role="img"
        aria-label={label}
        className="min-h-0 max-h-[60vh] max-w-full object-contain"
      />
      <figcaption className="max-w-full truncate text-[13px]">{label}</figcaption>
    </figure>
  );
}

/** A version and the current work, each fitted whole (PRD R10). Nothing is changed. */
export function SideBySide({ version, onClose }: { version: Version; onClose: () => void }) {
  const { state } = useEditor();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] w-[95vw] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Side by side</DialogTitle>
          <DialogDescription>
            These are framed differently, so each is shown whole and they may not be at the same
            scale.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-md sm:flex-row sm:items-end">
          <Pane label="Current edit" edit={state.edit} maskLayers={state.maskLayers} />
          <Pane label={version.name} edit={version.edit} maskLayers={version.maskLayers} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
