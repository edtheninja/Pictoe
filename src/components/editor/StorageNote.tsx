import { useEditor } from "@/state/editor/EditorContext";

/**
 * Says so when the person's photos are not being kept, or the room for them is running out. It does
 * not block anything: the editor keeps working from memory. Nothing is shown when all is well.
 */
export function StorageNote() {
  const { storageNote, storageBytes } = useEditor();
  const mb = Math.max(1, Math.round(storageBytes / (1024 * 1024)));
  if (!storageNote) return null;
  return (
    <div
      role="status"
      className="border-b border-border bg-surface px-4 py-2 text-center text-sm text-text-primary"
    >
      {storageNote}
      <span className="block text-xs text-text-secondary">
        {storageBytes > 0 && `Photos here use about ${mb} MB. `}
        Export anything you want to keep before removing it.
      </span>
    </div>
  );
}
