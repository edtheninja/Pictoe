/**
 * Plain-language names for the steps of the history, and which of them the History panel shows.
 *
 * A step is named by comparing the moment before it with the moment after: the main edit first
 * ("Exposure +12", "Crop / rotate", "Heal"), and if that didn't change, the local areas ("Painted
 * Area 2", "Moved Gradient 1 up", "Inverted Area 3"). Nothing is stored with each step: the name
 * is always worked out from the two snapshots, so it can't disagree with what changed.
 *
 * Pure: no React and no DOM.
 */
import {
  ADJUSTMENT_DEFS,
  LOCAL_ADJUSTMENT_DEFS,
  healChangeLabel,
  type AdjustmentKey,
  type EditState,
  type LocalAdjustments,
  type MaskLayer,
} from "@/types/editor";
import type { HistorySnapshot } from "./editorReducer";

export const NO_CHANGE = "No change";

/** What changed in the main edit between two moments. */
export function summarizeEditChange(prev: EditState, next: EditState): string {
  if (JSON.stringify(prev.overlays) !== JSON.stringify(next.overlays)) {
    const change = (next.overlays?.length ?? 0) - (prev.overlays?.length ?? 0);
    const pictures = (e: EditState) =>
      JSON.stringify(e.overlays?.filter((l) => l.kind === "image"));
    const what = pictures(prev) === pictures(next) ? "text" : "picture";
    return `${change > 0 ? "Added" : change < 0 ? "Deleted" : "Edited"} ${what}`;
  }
  if (prev.perspectiveV !== next.perspectiveV || prev.perspectiveH !== next.perspectiveH) {
    return "Perspective";
  }
  if (prev.straighten !== next.straighten) return "Straighten";

  if (
    JSON.stringify(prev.crop) !== JSON.stringify(next.crop) ||
    prev.rotation !== next.rotation ||
    prev.flipH !== next.flipH
  ) {
    return "Crop / rotate";
  }

  if (prev.healStrokes?.length !== next.healStrokes?.length) {
    return healChangeLabel(prev.healStrokes ?? [], next.healStrokes ?? []);
  }

  const curvesChanged = JSON.stringify(prev.curves) !== JSON.stringify(next.curves);

  const changed = (Object.keys(next.adjustments) as AdjustmentKey[])
    .filter((k) => next.adjustments[k] !== prev.adjustments[k])
    .map((k) => ({ key: k, delta: next.adjustments[k] - prev.adjustments[k] }));

  if (changed.length === 0) return curvesChanged ? "Curves" : NO_CHANGE;

  const sorted = [...changed].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const top = sorted[0]!;
  const label = ADJUSTMENT_DEFS.find((d) => d.key === top.key)?.label ?? top.key;
  const sign = top.delta > 0 ? "+" : "";
  const extra =
    changed.length + (curvesChanged ? 1 : 0) > 1
      ? ` +${changed.length - 1 + (curvesChanged ? 1 : 0)} more`
      : "";
  return `${label} ${sign}${Math.round(top.delta)}${extra}`;
}

/** The moved layer, if the two orders differ only by one layer having moved. */
function movedLayer(
  prev: MaskLayer[],
  next: MaskLayer[],
): { layer: MaskLayer; up: boolean } | null {
  const without = (list: MaskLayer[], id: string) =>
    list.filter((l) => l.id !== id).map((l) => l.id);
  for (let i = 0; i < prev.length; i++) {
    if (prev[i]!.id === next[i]!.id) continue;
    for (const candidate of [prev[i]!, next[i]!]) {
      const a = without(prev, candidate.id);
      const b = without(next, candidate.id);
      if (a.every((id, k) => id === b[k])) {
        const from = prev.findIndex((l) => l.id === candidate.id);
        const to = next.findIndex((l) => l.id === candidate.id);
        return { layer: candidate, up: to < from }; // earlier areas are applied first
      }
    }
    return null;
  }
  return null;
}

/** What changed inside one area, as short phrases (usually one). */
function describeLayer(prev: MaskLayer, next: MaskLayer): string[] {
  const out: string[] = [];
  if (prev.name !== next.name) out.push(`Renamed ${prev.name} to ${next.name}`);
  if (Boolean(prev.invert) !== Boolean(next.invert)) {
    out.push(`${next.invert ? "Inverted" : "Un-inverted"} ${next.name}`);
  }
  if ((prev.visible !== false) !== (next.visible !== false)) {
    out.push(`${next.visible === false ? "Hid" : "Showed"} ${next.name}`);
  }
  if (prev.strokes !== next.strokes) {
    if (next.strokes.length > prev.strokes.length) {
      const added = next.strokes.slice(prev.strokes.length);
      out.push(
        added.every((s) => s.mode === "erase") ? `Erased in ${next.name}` : `Painted ${next.name}`,
      );
    } else {
      out.push(`Edited ${next.name}`);
    }
  }
  if (JSON.stringify(prev.shape) !== JSON.stringify(next.shape)) out.push(`Reshaped ${next.name}`);
  if (prev.adjustments !== next.adjustments) {
    const changed = (Object.keys(next.adjustments) as (keyof LocalAdjustments)[])
      .filter((k) => next.adjustments[k] !== prev.adjustments[k])
      .map((k) => ({ key: k, delta: next.adjustments[k] - prev.adjustments[k] }))
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    if (changed.length > 0) {
      const top = changed[0]!;
      const label = LOCAL_ADJUSTMENT_DEFS.find((d) => d.key === top.key)?.label ?? top.key;
      const more = changed.length > 1 ? ` +${changed.length - 1} more` : "";
      out.push(`${next.name}: ${label} ${top.delta > 0 ? "+" : ""}${Math.round(top.delta)}${more}`);
    }
  }
  return out;
}

/** What changed in the local areas between two moments. */
export function summarizeAreaChange(prev: MaskLayer[], next: MaskLayer[]): string {
  if (prev === next) return NO_CHANGE;
  const prevIds = new Set(prev.map((l) => l.id));
  const nextIds = new Set(next.map((l) => l.id));
  const added = next.filter((l) => !prevIds.has(l.id));
  const removed = prev.filter((l) => !nextIds.has(l.id));

  if (added.length === 1 && removed.length === 0) return `Added ${added[0]!.name}`;
  if (removed.length === 1 && added.length === 0) return `Deleted ${removed[0]!.name}`;
  if (added.length + removed.length > 0) return `Changed ${added.length + removed.length} areas`;

  if (prev.some((l, i) => l.id !== next[i]!.id)) {
    const moved = movedLayer(prev, next);
    return moved ? `Moved ${moved.layer.name} ${moved.up ? "up" : "down"}` : "Reordered areas";
  }

  const phrases: string[] = [];
  for (let i = 0; i < prev.length; i++) {
    if (prev[i] !== next[i]) phrases.push(...describeLayer(prev[i]!, next[i]!));
  }
  if (phrases.length === 0) return NO_CHANGE;
  return phrases.length === 1 ? phrases[0]! : `${phrases[0]} +${phrases.length - 1} more`;
}

/** The name of the step that took `prev` to `next`: the main edit if it changed, else the areas. */
export function describeStep(prev: HistorySnapshot, next: HistorySnapshot): string {
  const edit = prev.edit === next.edit ? NO_CHANGE : summarizeEditChange(prev.edit, next.edit);
  const areas = summarizeAreaChange(prev.maskLayers, next.maskLayers);
  if (edit !== NO_CHANGE && areas !== NO_CHANGE) return `${edit}, ${areas}`;
  return edit !== NO_CHANGE ? edit : areas;
}

export type HistoryRow = { index: number; label: string; current: boolean };

/**
 * The rows of the History panel. Steps that changed nothing (a brush gesture that painted nothing,
 * say) are left out, so every row is something you can see. `index` is the position in the whole
 * timeline, which is what jumping needs; the current row is the last one at or before the present.
 */
export function historyRows(
  past: readonly HistorySnapshot[],
  present: HistorySnapshot,
  future: readonly HistorySnapshot[],
): HistoryRow[] {
  const timeline = [...past, present, ...future];
  const currentIndex = past.length;
  const rows: HistoryRow[] = [];
  timeline.forEach((entry, i) => {
    const label = i === 0 ? "Original" : describeStep(timeline[i - 1]!, entry);
    if (i === 0 || label !== NO_CHANGE) rows.push({ index: i, label, current: false });
  });
  let current = 0;
  rows.forEach((r, k) => {
    if (r.index <= currentIndex) current = k;
  });
  rows[current]!.current = true;
  return rows;
}
