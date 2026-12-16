import { useEffect, useRef, useState } from "react";
import { useEditor } from "@/state/editor/EditorContext";
import { openedAnnouncement } from "@/components/editor/filmstripKeys";

/**
 * Tells a screen reader which photo opened, when the open photo changes to another one:
 * "Opened beach.jpg, 2 of 5". It is always there (empty until then) so the announcement is heard,
 * and it says nothing when the first photo opens or when photos are only added.
 */
export function PhotoAnnouncer() {
  const { photos } = useEditor();
  const [text, setText] = useState("");
  const before = useRef<string | null>(null);

  const index = photos.findIndex((p) => p.active);
  const active = photos[index];
  const activeId = active?.id ?? null;
  const name = active?.name ?? "";
  const total = photos.length;

  useEffect(() => {
    if (before.current !== null && activeId !== null && activeId !== before.current) {
      setText(openedAnnouncement(name, index, total));
    }
    before.current = activeId;
  }, [activeId, name, index, total]);

  return (
    <div role="status" aria-live="polite" className="sr-only">
      {text}
    </div>
  );
}
