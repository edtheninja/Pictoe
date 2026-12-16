/**
 * Which photo needs a thumbnail made next. Photos added, or saved by an earlier version that had no
 * thumbnails, arrive without one; they are filled in one at a time so the browser is never asked
 * to decode many photos at once. The photo that is open comes first, then the others in order.
 */
export function nextMissingThumbnail(
  photos: readonly { id: string; thumbnail: Blob | null }[],
  activeId: string | null,
  skip: ReadonlySet<string>,
): string | null {
  const missing = photos.filter((p) => !p.thumbnail && !skip.has(p.id));
  return (missing.find((p) => p.id === activeId) ?? missing[0])?.id ?? null;
}
