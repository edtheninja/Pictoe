import { useRef, useState } from "react";
import { ArrowLeft, ImagePlus, Redo2, Undo2, X } from "lucide-react";
import { useEditor } from "@/state/editor/EditorContext";
import { ConfirmRemovePhoto } from "@/components/editor/ConfirmRemovePhoto";
import { ExportControl } from "@/components/editor/ExportControl";
import { HistoryPanel } from "@/components/editor/HistoryPanel";
import type { PhotoSummary } from "@/state/library/usePhotoLibrary";

export function EditorHeader() {
  const { state, undo, redo, closeImage, canUndo, canRedo, photos, openPhotos, removePhoto } =
    useEditor();
  const addInput = useRef<HTMLInputElement>(null);
  const [asking, setAsking] = useState<PhotoSummary | null>(null);

  // With one photo the Pictoe button is the way back to the import screen, as it has always been.
  // With several it closes just this photo, and asks first if the photo has edits (a photo and
  // its edits are deleted for good), because "back" must never silently delete everything.
  const several = photos.length > 1;
  const current = photos.find((p) => p.active);
  const onPictoe = () => {
    if (!several || !current) return closeImage();
    if (current.edited) setAsking(current);
    else removePhoto(current.id);
  };

  return (
    <header className="flex h-14 shrink-0 items-center border-b border-border bg-canvas px-4 sm:px-6">
      <h1 className="sr-only">Editing {state.source?.name ?? "an image"} in Pictoe</h1>
      <button
        type="button"
        onClick={onPictoe}
        className="flex items-center gap-2 text-sm font-semibold tracking-wide text-text-primary transition-opacity hover:opacity-70"
        aria-label={several ? "Close this photo" : "Return to import screen"}
      >
        {several ? <X className="h-4 w-4" /> : <ArrowLeft className="h-4 w-4" />}
        {several ? "Close photo" : "Pictoe"}
      </button>

      <div className="ml-5 hidden min-w-0 flex-1 sm:block">
        <p className="truncate text-xs text-text-muted">{state.source?.name ?? "Untitled image"}</p>
      </div>

      <div className="ml-auto flex items-center gap-1">
        <button
          type="button"
          onClick={() => addInput.current?.click()}
          className="rounded-md p-2 text-text-secondary transition-colors hover:bg-surface hover:text-text-primary"
          aria-label="Add photos"
        >
          <ImagePlus className="h-4 w-4" />
        </button>
        <input
          ref={addInput}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          aria-label="Photos to add"
          tabIndex={-1}
          onChange={(event) => {
            // Chosen photos are kept beside the open one; the open one stays open.
            void openPhotos(Array.from(event.target.files ?? []));
            event.target.value = ""; // so choosing the same photo again still counts
          }}
        />

        <button
          type="button"
          onClick={undo}
          className="rounded-md p-2 text-text-secondary transition-colors hover:bg-surface hover:text-text-primary disabled:opacity-30"
          aria-label="Undo"
          disabled={!canUndo}
        >
          <Undo2 className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={redo}
          className="rounded-md p-2 text-text-secondary transition-colors hover:bg-surface hover:text-text-primary disabled:opacity-30"
          aria-label="Redo"
          disabled={!canRedo}
        >
          <Redo2 className="h-4 w-4" />
        </button>

        <HistoryPanel />

        <ExportControl />
      </div>

      <ConfirmRemovePhoto
        photo={asking}
        onConfirm={(id) => {
          setAsking(null);
          removePhoto(id);
        }}
        onCancel={() => setAsking(null)}
      />
    </header>
  );
}
