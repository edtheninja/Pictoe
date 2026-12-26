/** Showing file names before a run, and putting a retry's results back in place (PRD R15). Pure. */
import { buildFilename } from "@/engine/image/exportFilename";
import type { BatchItem } from "./batchRun";
import { uniqueFileName } from "./batchPlan";

/**
 * The names a run is expected to write. A photo's size isn't known until it is opened, so those
 * parts show as "width" and "height".
 */
export function predictNames(
  sourceNames: readonly string[],
  template: string,
  format: string,
  now: Date = new Date(),
): string[] {
  const extension = format === "image/jpeg" ? "jpg" : format.replace("image/", "");
  const shown = template.replace(/\{\s*(width|height)\s*\}/gi, (_, part: string) =>
    part.toLowerCase(),
  );
  const used = new Set<string>();
  return sourceNames.map((originalName) =>
    uniqueFileName(
      buildFilename(shown, { originalName, width: 0, height: 0, extension, now }),
      used,
    ),
  );
}

/** Where the photos that failed are, in run order. */
export const failedPositions = (items: readonly BatchItem[]): number[] =>
  items.flatMap((item, i) => (item.status === "skipped" ? [i] : []));

/** The first run's results with the retried ones replaced; anything not reached stays as it was. */
export function mergeRetry(
  previous: readonly BatchItem[],
  positions: readonly number[],
  retried: readonly BatchItem[],
): BatchItem[] {
  const merged = [...previous];
  retried.forEach((item, i) => {
    merged[positions[i]!] = item;
  });
  return merged;
}
