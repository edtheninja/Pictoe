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
import { useCloudCutout } from "./CloudCutoutContext";
import {
  CONSENT_AGREE,
  CONSENT_CLOSE,
  CONSENT_DECLINE,
  CONSENT_PARAGRAPHS,
  CONSENT_TITLE,
  CONSENT_WITHDRAW,
} from "./consentCopy";

/**
 * Asks before the first photo is sent, and can be reopened any time to read what is sent or to
 * withdraw consent. Closing it any other way than the agree button sends nothing. The safe
 * choice ("Not now" / "Close") is the one that has focus when it opens.
 */
export function CloudConsentDialog() {
  const { dialog, consented, agree, withdraw, closeDialog } = useCloudCutout();
  const asking = dialog === "ask";

  return (
    <AlertDialog open={dialog !== null} onOpenChange={(open) => !open && closeDialog()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{CONSENT_TITLE}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2 text-left">
              {CONSENT_PARAGRAPHS.map((text) => (
                <p key={text}>{text}</p>
              ))}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{asking ? CONSENT_DECLINE : CONSENT_CLOSE}</AlertDialogCancel>
          {asking && <AlertDialogAction onClick={agree}>{CONSENT_AGREE}</AlertDialogAction>}
          {!asking && consented && (
            <AlertDialogAction onClick={withdraw}>{CONSENT_WITHDRAW}</AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
