import type { SourceImage } from "@/types/editor";
import { newPhotoId } from "@/engine/storage/library";

/**
 * Each open photo has a stable id, the key its saved record lives under. It is kept beside the
 * photo (not inside the SourceImage type) because only the library and the saver care about it.
 */
const ids = new WeakMap<SourceImage, string>();

export function idFor(source: SourceImage): string {
  let id = ids.get(source);
  if (!id) {
    id = newPhotoId();
    ids.set(source, id);
  }
  return id;
}

/** Records the id a photo was saved under, when it is opened from the library. */
export function rememberId(source: SourceImage, id: string): void {
  ids.set(source, id);
}
