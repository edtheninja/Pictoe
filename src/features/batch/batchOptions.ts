/**
 * The choices in the Batch dialog, and the plain-language text it shows. Pure: no React.
 */
import type { SizeSetting } from "@/engine/image/exportSize";
import { ORIGINAL_SIZE, parseWholeNumber } from "@/engine/image/exportSize";
import type { BatchItem } from "./batchRun";

export type BatchSizeChoice = "original" | "75" | "50" | "25" | "longEdge";

export const BATCH_SIZE_CHOICES: { key: BatchSizeChoice; label: string }[] = [
  { key: "original", label: "Original" },
  { key: "75", label: "75%" },
  { key: "50", label: "50%" },
  { key: "25", label: "25%" },
  { key: "longEdge", label: "Longest side" },
];

/**
 * The size to save at, or null while a typed "longest side" isn't a usable whole number (so the
 * dialog can hold back the Start button instead of saving at some size nobody asked for). Photos
 * that are already smaller are left alone: a batch never enlarges.
 */
export function batchSizeSetting(
  choice: BatchSizeChoice,
  longEdgeText: string,
): SizeSetting | null {
  if (choice === "original") return ORIGINAL_SIZE;
  if (choice !== "longEdge") return { mode: "percent", percent: Number(choice) };
  const pixels = parseWholeNumber(longEdgeText);
  return pixels && pixels > 0 ? { mode: "longEdge", pixels } : null;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One line about how the batch went. */
export function summarizeBatch(
  items: readonly BatchItem[],
  cancelled: boolean,
  remaining: number,
): string {
  const saved = items.filter((i) => i.status === "saved").length;
  const skipped = items.length - saved;
  const parts = [`${plural(saved, "photo", "photos")} saved`];
  if (skipped > 0) parts.push(`${skipped} skipped`);
  const counts = parts.join(", ");
  if (!cancelled) return `${counts}.`;
  return `Stopped. ${counts}; ${plural(remaining, "photo wasn't", "photos weren't")} started.`;
}

/** "pictoe-batch-2026-12-11.zip": the date in local time, year first, so files sort by date. */
export function batchZipName(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `pictoe-batch-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.zip`;
}
