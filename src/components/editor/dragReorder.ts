/** The maths of dragging a thumbnail to a new place in the strip, apart from the page. */

/** How far the pointer must move before a press becomes a drag (below this it is a click). */
export const DRAG_START_PX = 6;

/**
 * Where a dragged photo would land: its position among the others, given the horizontal centre of
 * each of the OTHER photos, in order, and where the pointer is. It lands after every photo whose
 * centre the pointer has passed.
 */
export function dropIndexFor(otherCentres: readonly number[], pointerX: number): number {
  let index = 0;
  for (const centre of otherCentres) if (pointerX > centre) index++;
  return index;
}

/**
 * How far (in tile steps) a photo that is NOT being dragged moves aside to make room, as the
 * dragged one moves from `from` to `to`. A photo the dragged one passes slides one step the other way.
 */
export function shiftFor(index: number, from: number, to: number): -1 | 0 | 1 {
  if (from < to && index > from && index <= to) return -1;
  if (from > to && index >= to && index < from) return 1;
  return 0;
}
