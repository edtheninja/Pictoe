import type { ApiErrorCode, Job } from "@/api";
import { MAX_RASTER_MASK_SIDE } from "@/types/editor";
import { CloudError } from "./errors";

/** The only operation the editor asks for so far. */
export type CloudOperation = "segment_subject";

/** Largest mask the editor accepts: one byte a pixel at the biggest allowed size. */
const MAX_RESULT_BYTES = MAX_RASTER_MASK_SIDE * MAX_RASTER_MASK_SIDE;

const JOB_STATUSES = new Set(["queued", "running", "done", "failed", "cancelled"]);
const JOB_ID = /^[0-9a-fA-F-]{36}$/;

const START_TIMEOUT_MS = 60_000; // the photo is uploaded in this request
const POLL_TIMEOUT_MS = 10_000;
const RESULT_TIMEOUT_MS = 30_000;
const CANCEL_TIMEOUT_MS = 5_000;

export type CloudClient = {
  health(signal?: AbortSignal): Promise<boolean>;
  startJob(
    request: { operation: CloudOperation; photo: string },
    signal?: AbortSignal,
  ): Promise<Job>;
  getJob(id: string, signal?: AbortSignal): Promise<Job>;
  /** The mask bytes of a finished job. */
  getResult(id: string, signal?: AbortSignal): Promise<Uint8Array>;
  /** Best effort: an already finished or forgotten job is fine, and any other failure is ignored. */
  cancelJob(id: string): Promise<void>;
};

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** An abort signal that fires when `parent` does or after `timeoutMs`, and says which. */
function withTimeout(parent: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const onParent = () => controller.abort();
  if (parent?.aborted) controller.abort();
  else parent?.addEventListener("abort", onParent, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    done: () => {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onParent);
    },
  };
}

function retryAfter(response: Response): number | undefined {
  const raw = response.headers.get("retry-after");
  if (!raw || !/^\d{1,6}$/.test(raw.trim())) return undefined;
  return Number(raw.trim());
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Accepts only what the contract promises. A server (or anything in between) that sends
 *  something else gets `unexpected_response`, never a half-trusted object. */
export function parseJob(value: unknown): Job {
  if (!isRecord(value)) throw new CloudError("unexpected_response");
  const { id, status, result, error } = value;
  if (typeof id !== "string" || !JOB_ID.test(id)) throw new CloudError("unexpected_response");
  if (typeof status !== "string" || !JOB_STATUSES.has(status)) {
    throw new CloudError("unexpected_response");
  }
  const job: Job = { id, status: status as Job["status"] };

  if (result !== undefined && result !== null) {
    const side = (n: unknown): n is number =>
      typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_RASTER_MASK_SIDE;
    if (!isRecord(result) || result["kind"] !== "mask") throw new CloudError("unexpected_response");
    const { width, height } = result;
    if (!side(width) || !side(height)) throw new CloudError("unexpected_response");
    job.result = { kind: "mask", width, height };
  }
  if (error !== undefined && error !== null) {
    if (!isRecord(error) || typeof error["code"] !== "string") {
      throw new CloudError("unexpected_response");
    }
    // Only the code is kept. The message shown to a person is the editor's own for that code.
    job.error = { code: error["code"] as ApiErrorCode, message: "" };
  }
  return job;
}

export function createCloudClient(options: { baseUrl: string; fetch?: FetchLike }): CloudClient {
  const base = options.baseUrl.replace(/\/+$/, "");
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));

  /** One request: always without cookies, referrer or caching, with a timeout, and with every
   *  failure turned into a CloudError. */
  async function request(
    path: string,
    init: RequestInit,
    timeoutMs: number,
    signal: AbortSignal | undefined,
  ): Promise<Response> {
    if (signal?.aborted) throw new CloudError("aborted"); // nothing is sent for a cancelled call
    const guard = withTimeout(signal, timeoutMs);
    try {
      let response: Response;
      try {
        response = await doFetch(`${base}${path}`, {
          ...init,
          signal: guard.signal,
          credentials: "omit",
          cache: "no-store",
          referrerPolicy: "no-referrer",
        });
      } catch {
        if (signal?.aborted) throw new CloudError("aborted");
        throw new CloudError(guard.timedOut() ? "timed_out" : "network");
      }
      if (!response.ok) throw await errorFrom(response);
      return response;
    } finally {
      guard.done();
    }
  }

  async function errorFrom(response: Response): Promise<CloudError> {
    const status = response.status;
    const wait = retryAfter(response);
    let code: unknown;
    try {
      const body: unknown = await response.json();
      if (isRecord(body) && isRecord(body["error"])) code = body["error"]["code"];
    } catch {
      /* not JSON: a proxy's error page, say */
    }
    if (typeof code !== "string" || code === "") {
      return new CloudError("unexpected_response", {
        status,
        ...(wait !== undefined ? { retryAfterSecs: wait } : {}),
      });
    }
    return new CloudError(code, {
      status,
      ...(wait !== undefined ? { retryAfterSecs: wait } : {}),
    });
  }

  async function json(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      throw new CloudError("unexpected_response");
    }
  }

  const jobPath = (id: string) => {
    if (!JOB_ID.test(id)) throw new CloudError("unexpected_response");
    return `/jobs/${id}`;
  };

  return {
    async health(signal) {
      try {
        const response = await request("/health", { method: "GET" }, 5_000, signal);
        const body = await json(response);
        return isRecord(body) && body["status"] === "ok";
      } catch {
        return false;
      }
    },

    async startJob({ operation, photo }, signal) {
      const response = await request(
        "/jobs",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ operation, photo }),
        },
        START_TIMEOUT_MS,
        signal,
      );
      return parseJob(await json(response));
    },

    async getJob(id, signal) {
      const response = await request(jobPath(id), { method: "GET" }, POLL_TIMEOUT_MS, signal);
      return parseJob(await json(response));
    },

    async getResult(id, signal) {
      const response = await request(
        `${jobPath(id)}/result`,
        { method: "GET" },
        RESULT_TIMEOUT_MS,
        signal,
      );
      if (!(response.headers.get("content-type") ?? "").includes("application/octet-stream")) {
        throw new CloudError("unexpected_response");
      }
      const declared = Number(response.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > MAX_RESULT_BYTES) {
        throw new CloudError("unexpected_response");
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length === 0 || bytes.length > MAX_RESULT_BYTES) {
        throw new CloudError("unexpected_response");
      }
      return bytes;
    },

    async cancelJob(id) {
      try {
        await request(jobPath(id), { method: "DELETE" }, CANCEL_TIMEOUT_MS, undefined);
      } catch {
        /* already finished, already forgotten, or unreachable: nothing more to do */
      }
    },
  };
}
