/** Applying one photo's look to others, and taking it back (PRD R14). Pure. */
import { pasteGroups, type CopiedLook, type PasteGroup } from "@/engine/image/editClipboard";
import type { EditState } from "@/types/editor";

export type BatchRecord = { id: string; before: EditState; after: EditState };

/** The edit a target would get, or null when the chosen groups would change nothing. */
export function editWithLook(
  edit: EditState,
  look: CopiedLook,
  groups: readonly PasteGroup[],
): EditState | null {
  const next = pasteGroups(edit, look, groups);
  const same =
    JSON.stringify(next) ===
    JSON.stringify(
      pasteGroups(edit, { adjustments: edit.adjustments, curves: edit.curves }, groups),
    );
  return same ? null : { ...edit, ...next };
}

/**
 * Splits a batch into the photos that can go back as they are and those edited since, which are
 * only overwritten when asked. Photos no longer in the workspace are dropped.
 */
export function planUndo(
  batch: readonly BatchRecord[],
  currentEdit: (id: string) => EditState | null,
  overwrite: boolean,
): { restore: BatchRecord[]; changed: BatchRecord[] } {
  const restore: BatchRecord[] = [];
  const changed: BatchRecord[] = [];
  for (const record of batch) {
    const now = currentEdit(record.id);
    if (!now) continue;
    const untouched = JSON.stringify(now) === JSON.stringify(record.after);
    (untouched || overwrite ? restore : changed).push(record);
  }
  return { restore, changed };
}
