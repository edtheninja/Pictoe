import { describe, expect, it, vi } from "vitest";
import type { Job } from "@/api";
import type { CloudClient } from "./client";
import { CloudError } from "./errors";
import { requestSubjectCutout, type CloudPhase } from "./jobRunner";

const ID = "7d1f1f6e-6a58-4a5e-9a6b-0d5b0f8d3c11";
const running: Job = { id: ID, status: "running" };
const queued: Job = { id: ID, status: "queued" };
const done = (width = 2, height = 2): Job => ({
  id: ID,
  status: "done",
  result: { kind: "mask", width, height },
});

type Script = {
  start?: Job | CloudError | Error;
  /** What each status check returns, in order; the last one repeats. */
  polls?: Array<Job | CloudError | Error>;
  result?: Uint8Array | CloudError;
};

function harness(script: Script) {
  let polls = 0;
  let clock = 0;
  const log: string[] = [];
  const sleeps: number[] = [];
  const phases: CloudPhase[] = [];
  const settle = <T>(value: T | Error): Promise<T> =>
    value instanceof Error ? Promise.reject(value) : Promise.resolve(value);

  const client: CloudClient = {
    health: vi.fn(async () => true),
    startJob: vi.fn(async () => {
      log.push("start");
      return settle<Job>(script.start ?? queued);
    }),
    getJob: vi.fn(async () => {
      log.push("poll");
      const list = script.polls ?? [done()];
      const next = list[Math.min(polls, list.length - 1)]!;
      polls += 1;
      return settle<Job>(next);
    }),
    getResult: vi.fn(async () => {
      log.push("result");
      return settle<Uint8Array>(script.result ?? new Uint8Array([1, 2, 3, 4]));
    }),
    cancelJob: vi.fn(async () => {
      log.push("cancel");
    }),
  };

  const run = (extra: { signal?: AbortSignal; deadlineMs?: number } = {}) =>
    requestSubjectCutout({
      client,
      photo: "PHOTO",
      signal: extra.signal ?? new AbortController().signal,
      ...(extra.deadlineMs !== undefined ? { deadlineMs: extra.deadlineMs } : {}),
      onPhase: (p) => phases.push(p),
      sleep: async (ms, signal) => {
        if (signal.aborted) throw new CloudError("aborted");
        sleeps.push(ms);
        clock += ms;
      },
      now: () => clock,
    });
  return { client, run, log, sleeps, phases };
}

async function failure(promise: Promise<unknown>): Promise<CloudError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(CloudError);
    return error as CloudError;
  }
  throw new Error("expected a failure");
}

describe("a cut-out that works", () => {
  it("uploads, waits with growing pauses, then returns the mask keyed by the job", async () => {
    const h = harness({ polls: [running, running, done(2, 2)] });
    const { jobId, raster } = await h.run();
    expect(jobId).toBe(ID);
    expect(raster).toEqual({ key: ID, width: 2, height: 2, data: new Uint8Array([1, 2, 3, 4]) });
    expect(h.log).toEqual(["start", "poll", "poll", "poll", "result"]);
    expect(h.sleeps).toEqual([400, 600, 800]);
    expect(h.client.startJob).toHaveBeenCalledWith(
      { operation: "segment_subject", photo: "PHOTO" },
      expect.any(AbortSignal),
    );
    expect(h.client.cancelJob).not.toHaveBeenCalled();
  });

  it("reports what the person is waiting on", async () => {
    const h = harness({ start: queued, polls: [running, done()] });
    await h.run();
    expect(h.phases).toEqual([
      { phase: "uploading" },
      { phase: "processing", status: "queued" },
      { phase: "processing", status: "running" },
    ]);
  });

  it("needs no waiting at all when the job is already done", async () => {
    const h = harness({ start: done() });
    await h.run();
    expect(h.log).toEqual(["start", "result"]);
    expect(h.sleeps).toEqual([]);
  });

  it("settles at a steady pause however long it takes", async () => {
    const h = harness({ polls: [...Array(10).fill(running), done()] });
    await h.run();
    expect(h.sleeps.slice(-4)).toEqual([2000, 2000, 2000, 2000]);
  });
});

describe("a cut-out that does not work", () => {
  it("fails with the service's reason when the job failed, and fetches and cancels nothing", async () => {
    const h = harness({
      polls: [{ id: ID, status: "failed", error: { code: "engine_failed", message: "" } }],
    });
    const error = await failure(h.run());
    expect(error.code).toBe("engine_failed");
    expect(error.message).toMatch(/Try again/);
    expect(h.log).toEqual(["start", "poll"]);
  });

  it("treats a job with no reason as an unexpected response", async () => {
    const h = harness({ polls: [{ id: ID, status: "failed" }] });
    expect((await failure(h.run())).code).toBe("unexpected_response");
  });

  it("treats a job cancelled by someone else as a cancellation", async () => {
    const h = harness({ polls: [{ id: ID, status: "cancelled" }] });
    expect((await failure(h.run())).code).toBe("aborted");
  });

  it("passes a refusal to start straight on, with its wait, and never polls", async () => {
    const refusal = new CloudError("rate_limited", { status: 429, retryAfterSecs: 45 });
    const h = harness({ start: refusal });
    const error = await failure(h.run());
    expect(error).toBe(refusal);
    expect(h.log).toEqual(["start"]);
  });

  it("rejects a done job that has no result", async () => {
    const h = harness({ start: { id: ID, status: "done" } });
    expect((await failure(h.run())).code).toBe("unexpected_response");
    expect(h.client.getResult).not.toHaveBeenCalled();
  });

  it("rejects bytes that don't match the size the job promised", async () => {
    for (const bytes of [new Uint8Array(3), new Uint8Array(5)]) {
      const h = harness({ start: done(2, 2), result: bytes });
      expect((await failure(h.run())).code).toBe("unexpected_response");
    }
  });

  it("passes on a refusal to hand over the result", async () => {
    const h = harness({ start: done(), result: new CloudError("result_not_available") });
    expect((await failure(h.run())).code).toBe("result_not_available");
  });

  it("turns a surprise from the client into an unexpected response rather than leaking it", async () => {
    const h = harness({ start: new TypeError("boom: secret internals") });
    const error = await failure(h.run());
    expect(error.code).toBe("unexpected_response");
    expect(error.message).not.toContain("secret");
  });
});

describe("when the person cancels", () => {
  it("stops the job on the service and rejects as a cancellation", async () => {
    const controller = new AbortController();
    const h = harness({ polls: [running] });
    const sleepAborts = requestSubjectCutout({
      client: h.client,
      photo: "P",
      signal: controller.signal,
      sleep: (_ms, signal) =>
        new Promise((_, reject) => {
          controller.abort();
          if (signal.aborted) reject(new CloudError("aborted"));
        }),
    });
    const error = await failure(sleepAborts);
    expect(error.isCancellation).toBe(true);
    expect(h.client.cancelJob).toHaveBeenCalledTimes(1);
    expect(h.client.cancelJob).toHaveBeenCalledWith(ID);
  });

  it("cancels when the abort lands on a status check", async () => {
    const controller = new AbortController();
    const h = harness({ polls: [new CloudError("aborted")] });
    const error = await failure(h.run({ signal: controller.signal }));
    expect(error.code).toBe("aborted");
    expect(h.client.cancelJob).toHaveBeenCalledWith(ID);
  });

  it("has no job to stop when it is cancelled before the service has named one", async () => {
    const h = harness({ start: new CloudError("aborted") });
    expect((await failure(h.run())).code).toBe("aborted");
    expect(h.client.cancelJob).not.toHaveBeenCalled();
  });
});

describe("when it takes too long", () => {
  it("gives up at the deadline and stops the job", async () => {
    const h = harness({ polls: [running] });
    const error = await failure(h.run({ deadlineMs: 5_000 }));
    expect(error.code).toBe("timed_out");
    expect(h.client.cancelJob).toHaveBeenCalledWith(ID);
    expect(h.sleeps.reduce((a, b) => a + b, 0)).toBeLessThan(5_000 + 2_000);
  });

  it("does not stop at the default deadline for a job that finishes just inside it", async () => {
    const polls = [...Array(40).fill(running), done()];
    const h = harness({ polls });
    await expect(h.run()).resolves.toBeDefined();
  });
});

describe("when the connection wobbles", () => {
  it("puts up with two failed status checks in a row", async () => {
    const h = harness({
      polls: [new CloudError("network"), new CloudError("timed_out"), done()],
    });
    await expect(h.run()).resolves.toBeDefined();
    expect(h.client.cancelJob).not.toHaveBeenCalled();
  });

  it("counts only failures in a row, so a long job survives scattered blips", async () => {
    const blip = new CloudError("network");
    const h = harness({ polls: [blip, running, blip, running, blip, running, done()] });
    await expect(h.run()).resolves.toBeDefined();
  });

  it("gives up after three in a row, and tries to stop a job that may still be running", async () => {
    const h = harness({ polls: [new CloudError("network")] });
    const error = await failure(h.run());
    expect(error.code).toBe("network");
    expect(h.log.filter((l) => l === "poll")).toHaveLength(3);
    expect(h.client.cancelJob).toHaveBeenCalledWith(ID);
  });

  it("ends at once, without retries or a cancel, when the service has forgotten the job", async () => {
    const h = harness({ polls: [new CloudError("job_not_found", { status: 404 })] });
    const error = await failure(h.run());
    expect(error.code).toBe("job_not_found");
    expect(h.log.filter((l) => l === "poll")).toHaveLength(1);
    expect(h.client.cancelJob).not.toHaveBeenCalled();
  });

  it("does not retry an answer that is wrong rather than late", async () => {
    const h = harness({ polls: [new CloudError("unexpected_response")] });
    expect((await failure(h.run())).code).toBe("unexpected_response");
    expect(h.log.filter((l) => l === "poll")).toHaveLength(1);
    expect(h.client.cancelJob).toHaveBeenCalledWith(ID); // it may still be running
  });
});
