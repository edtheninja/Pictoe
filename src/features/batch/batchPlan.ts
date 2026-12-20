/**
 * Which of the chosen files a batch will take, and what to call each saved file.
 *
 * Pure: no React, no DOM. A batch is built in the browser's memory (every finished photo is held
 * until the zip is made), so it has a ceiling, and the ceiling is said out loud rather than the
 * tab being left to run out of memory.
 */
import { ACCEPTED_TYPES } from "@/engine/image/load";

/** The most photos one batch takes. */
export const MAX_BATCH_PHOTOS = 50;

/** Above this much in total, the batch still runs, but the person is warned it may be heavy. */
export const LARGE_BATCH_BYTES = 400 * 1024 * 1024;

type FileLike = { name: string; type: string; size: number };

export type BatchPlan<T extends FileLike> = {
  accepted: T[];
  /** Files left out, each with a reason a person can read. */
  skipped: { name: string; reason: string }[];
  /** Said before starting when the batch is big enough that it may be slow or run out of memory. */
  warning: string | null;
};

const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024));

export function planBatch<T extends FileLike>(files: readonly T[]): BatchPlan<T> {
  const accepted: T[] = [];
  const skipped: BatchPlan<T>["skipped"] = [];
  for (const file of files) {
    if (!ACCEPTED_TYPES.includes(file.type)) {
      skipped.push({ name: file.name, reason: "Not a JPG, PNG, WebP or AVIF photo." });
    } else if (accepted.length >= MAX_BATCH_PHOTOS) {
      skipped.push({
        name: file.name,
        reason: `A batch takes up to ${MAX_BATCH_PHOTOS} photos at a time. Run this one in the next batch.`,
      });
    } else {
      accepted.push(file);
    }
  }
  const total = accepted.reduce((sum, f) => sum + f.size, 0);
  return {
    accepted,
    skipped,
    warning:
      total > LARGE_BATCH_BYTES
        ? `These photos add up to ${megabytes(total)} MB. Pictoe keeps the finished photos in memory until the zip is made, so a batch this size may be slow or may not finish. Splitting it into two batches is safer.`
        : null,
  };
}

/**
 * `name` if it isn't taken yet, otherwise `name-2`, `name-3` and so on (before the extension),
 * and records the choice in `used`. Case is ignored, because the computer the zip is opened on
 * may not tell "A.jpg" from "a.jpg" and would overwrite one with the other.
 */
export function uniqueFileName(name: string, used: Set<string>): string {
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  let candidate = name;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base}-${n}${extension}`;
  used.add(candidate.toLowerCase());
  return candidate;
}
