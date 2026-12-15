import { useState } from "react";
import { X } from "lucide-react";
import { useEditor } from "@/state/editor/EditorContext";
import type { PhotoSummary } from "@/state/library/usePhotoLibrary";
import { ConfirmRemovePhoto } from "@/components/editor/ConfirmRemovePhoto";

/**
 * A plain list of the photos in the library, shown only when there is more than one, so a single
 * photo looks exactly as it always has. It is the working version for slice 2 of the filmstrip
 * (docs/filmstrip-design.md); slice 3 replaces it with the strip of thumbnails.
 */
export function PhotoList() {
  const { photos, switching, switchPhoto, removePhoto } = useEditor();
  const [asking, setAsking] = useState<PhotoSummary | null>(null);
  if (photos.length < 2) return null;

  const remove = (photo: PhotoSummary) => (photo.edited ? setAsking(photo) : removePhoto(photo.id));

  return (
    <>
      <nav
        aria-label="Photos"
        aria-busy={switching}
        className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-border bg-canvas px-4 py-2 text-xs sm:px-6"
      >
        <ul className="flex items-center gap-2">
          {photos.map((photo) => (
            <li
              key={photo.id}
              className={[
                "flex items-center rounded-md border",
                photo.active ? "border-accent" : "border-border",
              ].join(" ")}
            >
              <button
                type="button"
                onClick={() => switchPhoto(photo.id)}
                aria-current={photo.active ? "true" : undefined}
                className="max-w-40 truncate px-2 py-1.5 text-text-primary"
              >
                {photo.name}
                {photo.edited && (
                  <>
                    <span aria-hidden="true"> •</span>
                    <span className="sr-only"> (edited)</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => remove(photo)}
                aria-label={`Remove ${photo.name}`}
                className="rounded-r-md p-1.5 text-text-muted hover:text-text-primary"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        {switching && (
          <span role="status" className="text-text-muted">
            Opening…
          </span>
        )}
      </nav>
      <ConfirmRemovePhoto
        photo={asking}
        onConfirm={(id) => {
          setAsking(null);
          removePhoto(id);
        }}
        onCancel={() => setAsking(null)}
      />
    </>
  );
}
