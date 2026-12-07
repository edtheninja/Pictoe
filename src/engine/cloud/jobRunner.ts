import type { Job } from "@/api";
import { sanitizeRaster } from "@/engine/image/maskRaster";
import type { RasterMask } from "@/types/editor";
import type { CloudClient } from "./client";
import { CloudError } from "./errors";

/** What a person is waiting on, for a progress display. */
export type CloudPhase =
  { phase: "uploading" } | { phase: "processing"; status: "queued" | "running" };

export type SubjectCutoutOptions = {
  client: CloudClient;
  /** The prepared photo, base64. */
  photo: string;
  /** Aborting cancels the job on the service too, then rejects with an `aborted` error. */
  signal: AbortSignal;
  onPhase?: (phase: CloudPhase) => void;
  /** Gives up after this long in total (default 90 s, longer than the service's own limit). */
  deadlineMs?: number;
  /** Time, injectable so tests don't wait. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
};

export type SubjectCutout = { jobId: string; raster: RasterMask };

/** Waits between status checks: quick at first, then steady. */
const POLL_DELAYS_MS = [400, 600, 800, 1000, 1500, 2000];
/** Failed status checks in a row that are put up with before giving up (a blip on a phone). */
const MAX_POLL_FAILURES = 3;
const DEFAULT_DEADLINE_MS = 90_000;

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new CloudError("aborted"));
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CloudError("aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Cuts out the photo's main subject in the cloud: upload, wait, fetch the mask. The result is a
 * bitmap mask the editor can add as an area. Nothing here touches the user's edits, so every way
 * this can fail (no network, a refusal, a timeout, a cancel) leaves them exactly as they were.
 *
 * Cancelling, running out of time, or losing contact while it may still be running also asks the
 * service to stop the job, so no further provider call is paid for. (A cancel that arrives before
 * the service has answered the upload can't name the job yet; that one job runs to its end, which
 * the service's own timeout and daily cap bound.)
 */
export async function requestSubjectCutout(options: SubjectCutoutOptions): Promise<SubjectCutout> {
  const { client, photo, signal } = options;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const deadline = now() + (options.deadlineMs ?? DEFAULT_DEADLINE_MS);
  let jobId: string | null = null;
  // Could the service still be working on it? Only then is there anything to stop.
  let mayBeRunning = false;

  try {
    options.onPhase?.({ phase: "uploading" });
    let job = await client.startJob({ operation: "segment_subject", photo }, signal);
    jobId = job.id;
    mayBeRunning = isActive(job);

    let polls = 0;
    let failures = 0;
    while (isActive(job)) {
      options.onPhase?.({ phase: "processing", status: job.status });
      if (now() >= deadline) throw new CloudError("timed_out");
      await sleep(POLL_DELAYS_MS[Math.min(polls, POLL_DELAYS_MS.length - 1)]!, signal);
      polls += 1;
      try {
        job = await client.getJob(jobId, signal);
        mayBeRunning = isActive(job);
        failures = 0;
      } catch (error) {
        // A job the service no longer knows about, or the person cancelling, ends it at once;
        // a passing problem (no network, a slow answer) is retried a few times.
        if (!(error instanceof CloudError) || !isPassingTrouble(error)) throw error;
        failures += 1;
        if (failures >= MAX_POLL_FAILURES) throw error;
      }
    }

    return { jobId, raster: await finished(client, job, signal) };
  } catch (error) {
    if (jobId !== null && mayBeRunning && !isForgotten(error)) await client.cancelJob(jobId);
    throw error instanceof CloudError ? error : new CloudError("unexpected_response");
  }
}

/** A status check that failed for a reason that may pass: no network, or no answer in time. */
function isPassingTrouble(error: CloudError): boolean {
  return error.code === "network" || error.code === "timed_out";
}

const isActive = (job: Job): job is Job & { status: "queued" | "running" } =>
  job.status === "queued" || job.status === "running";

/** The service says it has no such job, so there is nothing left to cancel. */
function isForgotten(error: unknown): boolean {
  return error instanceof CloudError && error.code === "job_not_found";
}

async function finished(client: CloudClient, job: Job, signal: AbortSignal): Promise<RasterMask> {
  if (job.status === "failed") {
    throw new CloudError(job.error?.code ?? "unexpected_response");
  }
  if (job.status === "cancelled") throw new CloudError("aborted");
  if (!job.result) throw new CloudError("unexpected_response");

  const data = await client.getResult(job.id, signal);
  // The key is the job's id: unique per result, which is what the renderer's cache needs.
  const raster = sanitizeRaster({
    key: job.id,
    width: job.result.width,
    height: job.result.height,
    data,
  });
  if (!raster) throw new CloudError("unexpected_response");
  return raster;
}
