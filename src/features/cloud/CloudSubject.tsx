import { useEditor } from "@/state/editor/EditorContext";
import { CloudConsentDialog } from "./CloudConsentDialog";
import { useCloudCutout } from "./CloudCutoutContext";
import { CloudSubjectControl } from "./CloudSubjectControl";

/** The cloud "Select subject" control and its consent dialog, wired to the editor. */
export function CloudSubject() {
  const { state } = useEditor();
  const cloud = useCloudCutout();
  return (
    <>
      <CloudSubjectControl
        availability={cloud.availability}
        hasPhoto={state.source !== null}
        cutout={cloud.cutout}
        onSelect={cloud.selectSubject}
        onCancel={cloud.cancel}
        onDismiss={cloud.dismissError}
        onAbout={cloud.openAbout}
      />
      <CloudConsentDialog />
    </>
  );
}
