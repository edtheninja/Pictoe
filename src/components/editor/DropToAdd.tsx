import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { useEditor } from "@/state/editor/EditorContext";
import { carriesFiles } from "@/components/editor/dropFiles";

/**
 * Lets photos be dropped anywhere on the editing screen to add them to the library (the open photo
 * stays open). Only a drag of files reacts: dragging text or a link over the page does nothing, and
 * the browser's own behaviour (opening the file) is stopped only for files.
 */
export function DropToAdd({ className, children }: { className: string; children: ReactNode }) {
  const { openPhotos } = useEditor();
  const [over, setOver] = useState(false);
  // dragenter and dragleave fire for every element crossed; count them to know when the drag leaves.
  const depth = useRef(0);

  const onDragEnter = (event: DragEvent) => {
    if (!carriesFiles(event.dataTransfer?.types)) return;
    event.preventDefault();
    depth.current++;
    setOver(true);
  };
  const onDragOver = (event: DragEvent) => {
    if (!carriesFiles(event.dataTransfer?.types)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };
  const onDragLeave = (event: DragEvent) => {
    if (!carriesFiles(event.dataTransfer?.types)) return;
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setOver(false);
  };
  const onDrop = (event: DragEvent) => {
    if (!carriesFiles(event.dataTransfer?.types)) return;
    event.preventDefault();
    depth.current = 0;
    setOver(false);
    void openPhotos(Array.from(event.dataTransfer.files));
  };

  return (
    <div
      className={`relative ${className}`}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {children}
      {over && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 z-50 flex items-center justify-center rounded-lg border-2 border-dashed border-accent bg-canvas/80 text-sm font-medium text-text-primary"
        >
          Drop photos to add them
        </div>
      )}
    </div>
  );
}
