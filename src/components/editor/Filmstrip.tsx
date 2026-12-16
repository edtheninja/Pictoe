import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEditor } from "@/state/editor/EditorContext";
import { PhotoThumb } from "@/components/editor/PhotoThumb";
import { useRemovePhoto } from "@/components/editor/useRemovePhoto";
import { DRAG_START_PX, dropIndexFor, shiftFor } from "@/components/editor/dragReorder";
import {
  MOVE_KEYS,
  movedAnnouncement,
  moveFocus,
  photoLabel,
  type MoveKey,
} from "@/components/editor/filmstripKeys";

/** One thumbnail, as laid out: 56 px wide with an 8 px gap. Measured from the page when dragging. */
const FALLBACK_STEP = 64;

type Drag = { id: string; from: number; to: number; dx: number; step: number };

/**
 * The photos in the library, as a strip of thumbnails under the canvas (tablet and desktop; on a
 * phone the same photos are in the sheet behind the header's Photos button). Shown only when there
 * are two or more, so a single photo looks exactly as it always has.
 *
 * A listbox: one stop in the Tab order, the arrow keys, Home and End move between photos, Enter or
 * Space opens the one that has focus, and Delete removes it (asking first if it has edits).
 * Shift with Left or Right moves it along the strip. A mouse can also drag a thumbnail to a new
 * place; a touch screen has the two buttons beside the strip instead (dragging is never the only
 * way to move a photo). There is no remove button on each thumbnail: a button inside an option is
 * not allowed, and "Close photo" in the header removes the open photo.
 */
export function Filmstrip() {
  const { photos, switching, switchPhoto, reorderPhoto, movePhoto } = useEditor();
  const { request, dialog } = useRemovePhoto();
  const items = useRef(new Map<string, HTMLDivElement>());
  const [focusId, setFocusId] = useState<string | null>(null);
  const [spoken, setSpoken] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  /** A press that may become a drag, with the other photos' centres as they were when it began. */
  const press = useRef<{
    id: string;
    startX: number;
    dragging: boolean;
    centres: number[];
    from: number;
    step: number;
    /** Where it would land now, kept here (not read back from state, which can lag a frame). */
    to: number;
  } | null>(null);
  /** The click that ends a drag must not also open the photo. */
  const suppressClick = useRef(false);

  const open = photos.find((p) => p.active);
  const openIndex = photos.findIndex((p) => p.active);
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

  const announceMove = (id: string, position: number | null) => {
    const photo = photos.find((p) => p.id === id);
    if (photo && position !== null)
      setSpoken(movedAnnouncement(photo.name, position, photos.length));
  };

  /** Moves a photo one place, keeping focus on it (the browser drops focus when a node moves). */
  const moveBy = (id: string, delta: -1 | 1) => {
    announceMove(id, movePhoto(id, delta));
    requestAnimationFrame(() => items.current.get(id)?.focus());
  };

  const onKeyDown = (event: KeyboardEvent, id: string) => {
    if (event.key === "Escape" && press.current?.dragging) {
      press.current = null;
      suppressClick.current = true;
      setDrag(null);
    } else if (event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      moveBy(id, event.key === "ArrowRight" ? 1 : -1);
    } else if (MOVE_KEYS.includes(event.key)) {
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

  // Dragging is for a mouse or a pen. A finger on a strip is scrolling it, so a touch screen uses
  // the move buttons instead.
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>, id: string) => {
    if (event.pointerType === "touch" || event.button !== 0) return;
    const from = photos.findIndex((p) => p.id === id);
    const rect = (photoId: string) => items.current.get(photoId)?.getBoundingClientRect();
    const centres = photos
      .filter((p) => p.id !== id)
      .map((p) => {
        const r = rect(p.id);
        return r ? r.left + r.width / 2 : 0;
      });
    const a = rect(photos[0]!.id);
    const b = rect(photos[1]!.id);
    const step = a && b ? b.left - a.left : FALLBACK_STEP;
    press.current = { id, startX: event.clientX, dragging: false, centres, from, step, to: from };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p) return;
    const dx = event.clientX - p.startX;
    if (!p.dragging && Math.abs(dx) < DRAG_START_PX) return;
    p.dragging = true;
    p.to = dropIndexFor(p.centres, event.clientX);
    setDrag({ id: p.id, from: p.from, to: p.to, dx, step: p.step });
  };

  const onPointerUp = () => {
    const p = press.current;
    press.current = null;
    if (!p?.dragging) return; // a plain click: the click handler opens the photo
    suppressClick.current = true;
    window.setTimeout(() => (suppressClick.current = false), 0);
    const target = p.to;
    setDrag(null);
    if (target !== p.from) {
      announceMove(p.id, reorderPhoto(p.id, target));
      setFocusId(p.id);
      requestAnimationFrame(() => items.current.get(p.id)?.focus());
    }
  };

  const onPointerCancel = () => {
    press.current = null;
    setDrag(null);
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
        {photos.map((photo, index) => {
          const dragged = drag?.id === photo.id;
          const shift = drag && !dragged ? shiftFor(index, drag.from, drag.to) * drag.step : 0;
          return (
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
                if (suppressClick.current) {
                  suppressClick.current = false;
                  return;
                }
                setFocusId(photo.id);
                switchPhoto(photo.id);
              }}
              onKeyDown={(event) => onKeyDown(event, photo.id)}
              onPointerDown={(event) => onPointerDown(event, photo.id)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              style={{
                transform: dragged
                  ? `translateX(${drag.dx}px)`
                  : shift
                    ? `translateX(${shift}px)`
                    : undefined,
              }}
              className={[
                "relative shrink-0 cursor-pointer select-none overflow-hidden rounded-md",
                dragged
                  ? "z-10 opacity-90 shadow-lg"
                  : "transition-transform duration-150 motion-reduce:transition-none",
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
          );
        })}
      </div>
      {open && (
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-label={`Move ${open.name} earlier`}
            disabled={openIndex === 0}
            onClick={() => moveBy(open.id, -1)}
            className="flex h-11 w-11 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface hover:text-text-primary disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Move ${open.name} later`}
            disabled={openIndex === photos.length - 1}
            onClick={() => moveBy(open.id, 1)}
            className="flex h-11 w-11 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface hover:text-text-primary disabled:opacity-40"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
      {switching && (
        <span className="shrink-0 text-xs text-text-muted" aria-hidden="true">
          Opening…
        </span>
      )}
      <div role="status" className="sr-only">
        {spoken}
      </div>
      {dialog}
    </section>
  );
}
