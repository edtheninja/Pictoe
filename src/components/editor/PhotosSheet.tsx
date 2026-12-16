import { useState } from "react";
import { Images, X } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useEditor } from "@/state/editor/EditorContext";
import { PhotoThumb } from "@/components/editor/PhotoThumb";
import { useRemovePhoto } from "@/components/editor/useRemovePhoto";
import { movedAnnouncement, photoLabel } from "@/components/editor/filmstripKeys";

/**
 * On a phone the photos are not a strip (the screen is already a header, the photo, the tool
 * controls and the tool dock). A "Photos (3)" button in the header opens this sheet instead: a grid
 * of thumbnails, large enough to touch. Choosing one opens it and closes the sheet. Each thumbnail
 * has its own remove button, which asks first when the photo has edits.
 */
export function PhotosSheet() {
  const { photos, switchPhoto, movePhoto } = useEditor();
  const { request, dialog } = useRemovePhoto();
  const [open, setOpen] = useState(false);
  const [spoken, setSpoken] = useState("");

  if (photos.length < 2) return null;

  const current = photos.find((p) => p.active);
  const currentIndex = photos.findIndex((p) => p.active);
  const move = (delta: -1 | 1) => {
    if (!current) return;
    const position = movePhoto(current.id, delta);
    if (position !== null) setSpoken(movedAnnouncement(current.name, position, photos.length));
  };
  const moveButton =
    "min-h-11 flex-1 rounded-md border border-border px-3 text-sm text-text-primary transition-colors hover:bg-surface disabled:opacity-40";

  return (
    <>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <button
            type="button"
            aria-label={`Photos (${photos.length})`}
            className="flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md px-2 text-xs text-text-secondary transition-colors hover:bg-surface hover:text-text-primary md:hidden"
          >
            <Images className="h-4 w-4" aria-hidden="true" />
            <span aria-hidden="true">{photos.length}</span>
          </button>
        </SheetTrigger>
        <SheetContent side="bottom" className="max-h-[75vh] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Photos ({photos.length})</SheetTitle>
            <SheetDescription>Choose a photo to edit.</SheetDescription>
          </SheetHeader>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              disabled={currentIndex === 0}
              onClick={() => move(-1)}
              className={moveButton}
            >
              Move open photo earlier
            </button>
            <button
              type="button"
              disabled={currentIndex === photos.length - 1}
              onClick={() => move(1)}
              className={moveButton}
            >
              Move open photo later
            </button>
          </div>
          <div role="status" className="sr-only">
            {spoken}
          </div>
          <ul className="mt-4 grid grid-cols-3 gap-3">
            {photos.map((photo) => (
              <li key={photo.id} className="relative">
                <button
                  type="button"
                  aria-label={photoLabel(photo)}
                  aria-current={photo.active ? "true" : undefined}
                  onClick={() => {
                    switchPhoto(photo.id);
                    setOpen(false);
                  }}
                  className={[
                    "relative block w-full overflow-hidden rounded-md",
                    photo.active ? "ring-2 ring-accent" : "ring-1 ring-border",
                  ].join(" ")}
                >
                  <PhotoThumb blob={photo.thumbnail} className="aspect-square w-full" />
                  {photo.edited && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1 left-1 h-2.5 w-2.5 rounded-full bg-accent ring-1 ring-canvas"
                    />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${photo.name}`}
                  onClick={() => request(photo)}
                  className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-text-primary"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-canvas/80">
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </SheetContent>
      </Sheet>
      {dialog}
    </>
  );
}
