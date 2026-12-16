import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useEditor } from "@/state/editor/EditorContext";
import { PhotoThumb } from "@/components/editor/PhotoThumb";
import { useRemovePhoto } from "@/components/editor/useRemovePhoto";
import { MOVE_KEYS, moveFocus, photoLabel, type MoveKey } from "@/components/editor/filmstripKeys";

/**
 * The photos in the library, as a strip of thumbnails under the canvas (tablet and desktop; on a
 * phone the same photos are in the sheet behind the header's Photos button). Shown only when there
 * are two or more, so a single photo looks exactly as it always has.
 *
 * A listbox: one stop in the Tab order, the arrow keys, Home and End move between photos, Enter or
 * Space opens the one that has focus, and Delete removes it (asking first if it has edits).
 * There is no remove button on each thumbnail: a button inside an option is not allowed, and
 * "Close photo" in the header removes the open photo.
 */
export function Filmstrip() {
  const { photos, switching, switchPhoto } = useEditor();
  const { request, dialog } = useRemovePhoto();
  const items = useRef(new Map<string, HTMLDivElement>());
  const [focusId, setFocusId] = useState<string | null>(null);

  const open = photos.find((p) => p.active);
  const ids = photos.map((p) => p.id);
  // The one stop in the Tab order: the photo last moved to, or else the open one.
  const stop = focusId && ids.includes(focusId) ? focusId : (open?.id ?? ids[0]);

  // When another photo opens, the strip's stop follows it and the photo is kept in view.
  const openId = open?.id;
  useEffect(() => {
    setFocusId(null);
    if (openId)
      items.current.get(openId)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [openId]);

  if (photos.length < 2) return null;

  const onKeyDown = (event: KeyboardEvent, id: string) => {
    if (MOVE_KEYS.includes(event.key)) {
      event.preventDefault();
      const to = moveFocus(ids, id, event.key as MoveKey);
      setFocusId(to);
      items.current.get(to)?.focus();
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      switchPhoto(id);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      const photo = photos.find((p) => p.id === id);
      if (photo) request(photo);
    }
  };

  return (
    <section
      aria-label="Photo strip"
      aria-busy={switching}
      className="hidden shrink-0 items-center gap-3 border-t border-border bg-canvas px-4 py-2 md:flex"
    >
      <div
        role="listbox"
        aria-label="Photos"
        aria-orientation="horizontal"
        className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1"
      >
        {photos.map((photo, index) => (
          <div
            key={photo.id}
            ref={(node) => {
              if (node) items.current.set(photo.id, node);
              else items.current.delete(photo.id);
            }}
            role="option"
            aria-selected={photo.active}
            aria-label={photoLabel(photo)}
            aria-posinset={index + 1}
            aria-setsize={photos.length}
            tabIndex={photo.id === stop ? 0 : -1}
            onClick={() => {
              setFocusId(photo.id);
              switchPhoto(photo.id);
            }}
            onKeyDown={(event) => onKeyDown(event, photo.id)}
            className={[
              "relative shrink-0 cursor-pointer overflow-hidden rounded-md",
              photo.active ? "ring-2 ring-accent" : "ring-1 ring-border hover:ring-border-strong",
            ].join(" ")}
          >
            <PhotoThumb blob={photo.thumbnail} className="h-14 w-14" />
            {photo.edited && (
              <span
                aria-hidden="true"
                className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent ring-1 ring-canvas"
              />
            )}
          </div>
        ))}
      </div>
      {switching && (
        <span className="shrink-0 text-xs text-text-muted" aria-hidden="true">
          Opening…
        </span>
      )}
      {dialog}
    </section>
  );
}
