/** The rules of the filmstrip's keyboard and spoken text, apart from React so they can be tested. */

export type MoveKey = "ArrowLeft" | "ArrowRight" | "Home" | "End";

export const MOVE_KEYS: readonly string[] = ["ArrowLeft", "ArrowRight", "Home", "End"];

/** Where focus goes from `from` when `key` is pressed. It stops at the ends rather than wrapping. */
export function moveFocus(ids: readonly string[], from: string, key: MoveKey): string {
  if (ids.length === 0) return from;
  const at = Math.max(0, ids.indexOf(from));
  const to =
    key === "Home"
      ? 0
      : key === "End"
        ? ids.length - 1
        : Math.min(ids.length - 1, Math.max(0, at + (key === "ArrowRight" ? 1 : -1)));
  return ids[to]!;
}

/** What a screen reader says when another photo opens. `index` counts from 0. */
export function openedAnnouncement(name: string, index: number, total: number): string {
  return `Opened ${name}, ${index + 1} of ${total}`;
}

/** A photo's accessible name in the strip: its file name, and whether it has been edited. */
export function photoLabel(photo: { name: string; edited: boolean }): string {
  return photo.edited ? `${photo.name}, edited` : photo.name;
}

/** What a screen reader says after a photo is moved. `index` counts from 0. */
export function movedAnnouncement(name: string, index: number, total: number): string {
  return `Moved ${name} to position ${index + 1} of ${total}`;
}
