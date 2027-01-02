import { getAsset, registerAsset } from "@/engine/image/overlayAssets";
import { loadAssets, openAssets } from "@/engine/storage/library";
import type { EditState } from "@/types/editor";

export const pictureIds = (edits: readonly EditState[]) => [
  ...new Set(
    edits.flatMap((e) => (e.overlays ?? []).flatMap((l) => (l.kind === "image" ? l.assetId : []))),
  ),
];

async function register(blobs: Map<string, Blob>) {
  for (const [id, blob] of blobs) {
    if (getAsset(id)) continue;
    const image = await createImageBitmap(blob).catch(() => null);
    if (image) registerAsset(id, image);
  }
}

/** For the photo being opened: loads its pictures and deletes the ones nothing points to. */
export async function openPictures(photoId: string, edits: readonly EditState[]) {
  const ids = pictureIds(edits);
  const opened = openAssets(photoId, ids).then(register);
  // A photo with no picture layer must not wait for storage to open; its tidying can follow.
  if (ids.length > 0) await opened;
}

/** For a photo that is only being exported: loads, and deletes nothing. */
export async function loadPictures(photoId: string, edit: EditState) {
  const missing = pictureIds([edit]).filter((id) => !getAsset(id));
  if (missing.length > 0) await register(await loadAssets(photoId, missing));
}
