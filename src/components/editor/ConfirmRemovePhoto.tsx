import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { PhotoSummary } from "@/state/library/usePhotoLibrary";

/**
 * Asks before a photo with edits is taken out of the library, because that can't be undone: the
 * photo and everything done to it are deleted. The safe choice, keeping it, has focus when the
 * question opens. A photo with no edits is removed without asking.
 */
export function ConfirmRemovePhoto({
  photo,
  onConfirm,
  onCancel,
}: {
  photo: PhotoSummary | null;
  onConfirm: (id: string) => void;
  onCancel: () => void;
}) {
  return (
    <AlertDialog open={photo !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {photo?.name ?? "this photo"}?</AlertDialogTitle>
          <AlertDialogDescription>
            Its edits will be lost, and the photo will no longer be kept in Pictoe. This can't be
            undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep photo</AlertDialogCancel>
          <AlertDialogAction onClick={() => photo && onConfirm(photo.id)}>
            Remove photo
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
