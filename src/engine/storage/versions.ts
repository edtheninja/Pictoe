import type { EditState, MaskLayer } from "@/types/editor";
import { normalizeSession, SESSION_SCHEMA_VERSION } from "./sessionSchema";

/** A named copy of one photo's work, kept apart from the undo history (PRD R10). */
export type Version = {
  id: string;
  name: string;
  edit: EditState;
  maskLayers: MaskLayer[];
};

export const MAX_VERSIONS = 20;

/** Reads what was stored, dropping anything that isn't a usable version. */
export function normalizeVersions(raw: unknown): Version[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item: unknown) => {
    const v = item as Partial<Version> | null;
    if (!v || typeof v.id !== "string" || typeof v.name !== "string") return [];
    const session = normalizeSession({
      schemaVersion: SESSION_SCHEMA_VERSION,
      maskSpace: "source",
      edit: v.edit,
      maskLayers: v.maskLayers,
    });
    return session
      ? [{ id: v.id, name: v.name, edit: session.edit, maskLayers: session.maskLayers }]
      : [];
  });
}

/** Whether two edits frame the photo differently, so a switch between them moves the picture. */
export function framingDiffers(a: EditState, b: EditState): boolean {
  const framing = (e: EditState) =>
    [
      e.crop.x,
      e.crop.y,
      e.crop.width,
      e.crop.height,
      e.rotation,
      e.flipH,
      e.straighten,
      e.perspectiveV,
      e.perspectiveH,
    ].join();
  return framing(a) !== framing(b);
}
