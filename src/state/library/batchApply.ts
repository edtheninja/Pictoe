/** Applying one photo's look to others, and taking it back (PRD R14). Pure. */
import { normalizeEdit } from "@/engine/storage/sessionSchema";
import { pasteGroups, type CopiedLook, type PasteGroup } from "@/engine/image/editClipboard";
import type { EditState } from "@/types/editor";

const KEY = "pictoe.lastBatch";

const sorted = (value: unknown) =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );

/** The last batch, kept so it can still be undone after a reload. Best effort. */
export function saveBatch(batch: readonly BatchRecord[]): void {
  try {
    if (batch.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(batch));
  } catch {
    // Without storage the batch can be undone until the page is closed.
  }
}

export function loadBatch(): BatchRecord[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((r: Partial<BatchRecord> | null) =>
      r && typeof r.id === "string" && r.before && r.after
        ? [{ id: r.id, before: normalizeEdit(r.before), after: normalizeEdit(r.after) }]
        : [],
    );
  } catch {
    return [];
  }
}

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
    const untouched = sorted(now) === sorted(record.after);
    (untouched || overwrite ? restore : changed).push(record);
  }
  return { restore, changed };
}
