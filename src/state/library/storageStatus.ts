/**
 * What the person is told about whether their photos are being kept (docs/filmstrip-design.md,
 * section 4.4). Photos are stored in the browser, which has a limit and may refuse to store them
 * at all (a private window, a full disk). The editor keeps working from memory when that happens;
 * this is the plain, non-blocking note that says so. Pure, so the wording and the rules are tested.
 */
import type { SaveResult } from "@/engine/storage/library";

/** About how much stored photo data is worth a warning, before the browser itself refuses. */
export const NEARLY_FULL_BYTES = 400 * 1024 * 1024;
/** Or this share of the room the browser gives the site. */
export const NEARLY_FULL_RATIO = 0.8;

export type StorageStatus = {
  /** The last save of a photo failed, and why. Null when saves are working. */
  failure: "quota" | "failed" | null;
  /** The stored photos take up a lot of the room there is. */
  nearlyFull: boolean;
  /** How much photo data is stored, for the note. */
  photoBytes: number;
};

export const INITIAL_STORAGE_STATUS: StorageStatus = {
  failure: null,
  nearlyFull: false,
  photoBytes: 0,
};

/**
 * Takes in the result of a save. A failure always counts. A success clears the failure only when
 * `clears` is set, which is for saving a photo itself: a small write (an index, a thumbnail)
 * succeeding says nothing about whether the photo would fit.
 */
export function afterSave(
  status: StorageStatus,
  result: SaveResult,
  clears: boolean,
): StorageStatus {
  if (!result.ok) {
    return status.failure === result.reason ? status : { ...status, failure: result.reason };
  }
  return clears && status.failure !== null ? { ...status, failure: null } : status;
}

/** Whether to warn that storage is getting full. Missing numbers from the browser count for nothing. */
export function isNearlyFull(args: {
  photoBytes: number;
  usage?: number | undefined;
  quota?: number | undefined;
}): boolean {
  const { photoBytes, usage, quota } = args;
  if (photoBytes >= NEARLY_FULL_BYTES) return true;
  return !!usage && !!quota && quota > 0 && usage / quota >= NEARLY_FULL_RATIO;
}

export function afterRoomCheck(
  status: StorageStatus,
  room: { nearlyFull: boolean; photoBytes: number },
): StorageStatus {
  return status.nearlyFull === room.nearlyFull && status.photoBytes === room.photoBytes
    ? status
    : { ...status, ...room };
}

const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));

/** The note to show, or null when there is nothing to say. A failure outranks a warning. */
export function storageNote(status: StorageStatus): string | null {
  if (status.failure === "quota") {
    return "This browser's storage for Pictoe is full, so your photos won't be kept after you close this tab. Remove a photo you're finished with to make room.";
  }
  if (status.failure === "failed") {
    return "This browser isn't keeping your photos, so they won't be here after you close this tab.";
  }
  if (status.nearlyFull) {
    return status.photoBytes >= NEARLY_FULL_BYTES
      ? `Your photos take up about ${mb(status.photoBytes)} MB in this browser. Remove ones you're finished with so Pictoe can keep saving.`
      : "This browser's storage is nearly full. Remove photos you're finished with so Pictoe can keep saving.";
  }
  return null;
}
