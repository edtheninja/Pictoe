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

/** How long a finger must stay still on a thumbnail before it is picked up (less is a scroll or a tap). */
export const LONG_PRESS_MS = 450;
/** How far a finger may drift during the long press before it counts as scrolling the strip instead. */
export const LONG_PRESS_SLOP_PX = 10;

/** The band at each end of the strip where a drag scrolls it, in pixels. */
export const EDGE_ZONE_PX = 56;
/** The fastest the strip scrolls during a drag, in pixels per frame. */
export const EDGE_MAX_SPEED = 16;

/**
 * How fast (and which way: negative is left) the strip should scroll for a drag at `pointerX`, when
 * the strip spans `left` to `right` on the page. Nothing in the middle; faster the nearer an end,
 * and fastest at or beyond it. A strip too narrow to have a middle scrolls from its centre outwards.
 */
export function edgeScrollSpeed(pointerX: number, left: number, right: number): number {
  const zone = Math.min(EDGE_ZONE_PX, Math.max(0, (right - left) / 2));
  if (zone === 0) return 0;
  if (pointerX < left + zone) {
    return -Math.round(EDGE_MAX_SPEED * Math.min(1, (left + zone - pointerX) / zone));
  }
  if (pointerX > right - zone) {
    return Math.round(EDGE_MAX_SPEED * Math.min(1, (pointerX - (right - zone)) / zone));
  }
  return 0;
}
