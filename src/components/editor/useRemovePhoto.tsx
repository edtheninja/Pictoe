import { useCallback, useState, type ReactNode } from "react";
import { useEditor } from "@/state/editor/EditorContext";
import type { PhotoSummary } from "@/state/library/usePhotoLibrary";
import { ConfirmRemovePhoto } from "@/components/editor/ConfirmRemovePhoto";

/**
 * Removing a photo from wherever the person asks (the header, the strip, the phone sheet): a photo
 * with edits is asked about first, because removing deletes it and its edits for good; a photo with
 * none is removed at once. Render `dialog` once, next to the controls that call `request`.
 */
export function useRemovePhoto(): { request: (photo: PhotoSummary) => void; dialog: ReactNode } {
  const { removePhoto } = useEditor();
  const [asking, setAsking] = useState<PhotoSummary | null>(null);

  const request = useCallback(
    (photo: PhotoSummary) => (photo.edited ? setAsking(photo) : removePhoto(photo.id)),
    [removePhoto],
  );

  const dialog = (
    <ConfirmRemovePhoto
      photo={asking}
      onConfirm={(id) => {
        setAsking(null);
        removePhoto(id);
      }}
      onCancel={() => setAsking(null)}
    />
  );
  return { request, dialog };
}
