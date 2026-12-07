import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiErrorMessage } from "@/api";
import { createCloudClient, parseJob } from "./client";
import { CloudError } from "./errors";

const ID = "7d1f1f6e-6a58-4a5e-9a6b-0d5b0f8d3c11";
const BASE = "https://api.pictoe.example";

type Call = { url: string; init: RequestInit };

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function setup(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const call = { url, init };
    calls.push(call);
    return respond(call);
  });
  return { client: createCloudClient({ baseUrl: `${BASE}/`, fetch }), calls, fetch };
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

describe("requests", () => {
  it("send the photo as JSON, with no cookies, no referrer and no caching", async () => {
    const { client, calls } = setup(() => json({ id: ID, status: "queued" }, 202));
    const job = await client.startJob({ operation: "segment_subject", photo: "AAAA" });
    expect(job).toEqual({ id: ID, status: "queued" });
    const { url, init } = calls[0]!;
    expect(url).toBe(`${BASE}/jobs`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      operation: "segment_subject",
      photo: "AAAA",
    });
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect([init.credentials, init.cache, init.referrerPolicy]).toEqual([
      "omit",
      "no-store",
      "no-referrer",
    ]);
  });

  it("use the same safe options for every other call too", async () => {
    const { client, calls } = setup((call) =>
      call.url.endsWith("/result")
        ? new Response(new Uint8Array([1, 2, 3, 4]), {
            headers: { "Content-Type": "application/octet-stream" },
          })
        : call.init.method === "DELETE"
          ? new Response(null, { status: 204 })
          : json({ id: ID, status: "running" }),
    );
    await client.getJob(ID);
    await client.getResult(ID);
    await client.cancelJob(ID);
    expect(calls.map((c) => [c.init.method, c.url.replace(BASE, "")])).toEqual([
      ["GET", `/jobs/${ID}`],
      ["GET", `/jobs/${ID}/result`],
      ["DELETE", `/jobs/${ID}`],
    ]);
    for (const { init } of calls) {
      expect([init.credentials, init.cache, init.referrerPolicy]).toEqual([
        "omit",
        "no-store",
        "no-referrer",
      ]);
    }
  });

  it("refuse a job id that isn't a plain id before anything is sent", async () => {
    const { client, fetch } = setup(() => json({}));
    for (const bad of ["../admin", "x", `${ID}/../..`, "", `${ID}?x=1`]) {
      expect((await failure(client.getJob(bad))).code).toBe("unexpected_response");
      expect((await failure(client.getResult(bad))).code).toBe("unexpected_response");
      await client.cancelJob(bad); // swallowed, like any cancel failure
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("answers the service gives", () => {
  it("turn into an error with the service's code, the status and the wait", async () => {
    const { client } = setup(() =>
      json({ error: { code: "rate_limited", message: "SERVER WORDING" } }, 429, {
        "Retry-After": "30",
      }),
    );
    const error = await failure(client.startJob({ operation: "segment_subject", photo: "A" }));
    expect([error.code, error.status, error.retryAfterSecs]).toEqual(["rate_limited", 429, 30]);
    // The person reads the editor's own copy, never the server's text.
    expect(error.message).toBe(apiErrorMessage("rate_limited"));
    expect(error.message).not.toContain("SERVER WORDING");
  });

  it("ignore a Retry-After that isn't a plain number of seconds", async () => {
    for (const value of ["soon", "-5", "1e9", "Wed, 21 Oct 2026 07:28:00 GMT", ""]) {
      const { client } = setup(() =>
        json({ error: { code: "too_many_jobs", message: "x" } }, 503, { "Retry-After": value }),
      );
      const error = await failure(client.startJob({ operation: "segment_subject", photo: "A" }));
      expect(error.retryAfterSecs, value).toBeUndefined();
    }
  });

  it("keep a code from a newer service and use the safe fallback copy", async () => {
    const { client } = setup(() => json({ error: { code: "brand_new_code", message: "x" } }, 400));
    const error = await failure(client.getJob(ID));
    expect(error.code).toBe("brand_new_code");
    expect(error.message).toMatch(/current edits remain safe/);
  });

  it("call an answer that isn't the service's error shape an unexpected response", async () => {
    for (const make of [
      () => new Response("<html>Bad gateway</html>", { status: 502 }),
      () => json({ oops: true }, 500),
      () => json({ error: { code: 7 } }, 500),
      () => json({ error: { code: "" } }, 500),
      () => json(null, 500),
    ]) {
      const { client } = setup(make);
      const error = await failure(client.getJob(ID));
      expect(error.code).toBe("unexpected_response");
      expect(error.status).toBeGreaterThanOrEqual(500);
    }
  });

  it("report no network when the request itself fails", async () => {
    const { client } = setup(() => Promise.reject(new TypeError("Failed to fetch")));
    expect((await failure(client.getJob(ID))).code).toBe("network");
  });

  it("report a success that isn't valid JSON as an unexpected response", async () => {
    const { client } = setup(() => new Response("nope", { status: 200 }));
    expect((await failure(client.getJob(ID))).code).toBe("unexpected_response");
  });
});

describe("waiting", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A request that never answers on its own and honours the abort signal, like fetch. */
  const hang = (call: Call) =>
    new Promise<Response>((_, reject) => {
      call.init.signal?.addEventListener("abort", () =>
        reject(new DOMException("x", "AbortError")),
      );
    });

  it("gives up on a status check that takes too long", async () => {
    const { client } = setup(hang);
    const pending = failure(client.getJob(ID));
    await vi.advanceTimersByTimeAsync(10_001);
    expect((await pending).code).toBe("timed_out");
  });

  it("allows the photo upload a longer time than a status check", async () => {
    const { client } = setup(hang);
    const pending = failure(client.startJob({ operation: "segment_subject", photo: "A" }));
    await vi.advanceTimersByTimeAsync(30_000);
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(30_001);
    expect((await pending).code).toBe("timed_out");
  });

  it("stops at once, as a cancellation, when the person aborts", async () => {
    const { client } = setup(hang);
    const controller = new AbortController();
    const pending = failure(client.getJob(ID, controller.signal));
    controller.abort();
    const error = await pending;
    expect(error.code).toBe("aborted");
    expect(error.isCancellation).toBe(true);
  });

  it("does not even send a request that was already aborted", async () => {
    const { client } = setup(hang);
    const controller = new AbortController();
    controller.abort();
    expect((await failure(client.getJob(ID, controller.signal))).code).toBe("aborted");
  });

  it("leaves no timer running once a request has finished", async () => {
    const { client } = setup(() => json({ id: ID, status: "done" }));
    await client.getJob(ID);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("parseJob", () => {
  const ok = { id: ID, status: "done", result: { kind: "mask", width: 8, height: 4 } };

  it("accepts every status and the optional result and error", () => {
    expect(parseJob(ok)).toEqual(ok);
    for (const status of ["queued", "running", "done", "failed", "cancelled"]) {
      expect(parseJob({ id: ID, status }).status).toBe(status);
    }
    expect(
      parseJob({ id: ID, status: "failed", error: { code: "engine_failed", message: "x" } }).error,
    ).toEqual({
      code: "engine_failed",
      message: "",
    });
    expect(parseJob({ id: ID, status: "done", result: null, error: null })).toEqual({
      id: ID,
      status: "done",
    });
  });

  it("refuses anything else", () => {
    const bad: unknown[] = [
      null,
      "job",
      [ok],
      {},
      { status: "done" },
      { id: ID },
      { id: 5, status: "done" },
      { id: "../etc/passwd", status: "done" },
      { id: `${ID}x`, status: "done" },
      { id: ID, status: "exploded" },
      { id: ID, status: 3 },
      { ...ok, result: "mask" },
      { ...ok, result: { kind: "image", width: 8, height: 4 } },
      { ...ok, result: { kind: "mask", width: 0, height: 4 } },
      { ...ok, result: { kind: "mask", width: 8, height: 1025 } },
      { ...ok, result: { kind: "mask", width: 8.5, height: 4 } },
      { ...ok, result: { kind: "mask", width: "8", height: 4 } },
      { ...ok, result: { kind: "mask" } },
      { id: ID, status: "failed", error: "engine_failed" },
      { id: ID, status: "failed", error: { message: "x" } },
    ];
    for (const value of bad) {
      expect(() => parseJob(value), JSON.stringify(value)).toThrow(CloudError);
    }
  });
});

describe("results", () => {
  const bytes = (n: number) => new Uint8Array(n).fill(9);
  const result = (body: BodyInit | null, headers: Record<string, string>, status = 200) =>
    new Response(body, { status, headers });

  it("come back as the bytes", async () => {
    const { client } = setup(() =>
      result(bytes(32), { "Content-Type": "application/octet-stream" }),
    );
    expect(await client.getResult(ID)).toEqual(bytes(32));
  });

  it("are refused when they aren't a binary body, are empty, or are bigger than any mask", async () => {
    const cases: Response[] = [
      result(bytes(8), { "Content-Type": "text/html" }),
      result(bytes(8), {}),
      result(new Uint8Array(0), { "Content-Type": "application/octet-stream" }),
      result(bytes(1024 * 1024 + 1), { "Content-Type": "application/octet-stream" }),
      result(bytes(8), {
        "Content-Type": "application/octet-stream",
        "Content-Length": "99999999",
      }),
    ];
    for (const response of cases) {
      const { client } = setup(() => response);
      expect((await failure(client.getResult(ID))).code).toBe("unexpected_response");
    }
  });

  it("report that a job has no result as the service's own error", async () => {
    const { client } = setup(() =>
      json({ error: { code: "result_not_available", message: "x" } }, 409),
    );
    expect((await failure(client.getResult(ID))).code).toBe("result_not_available");
  });
});

describe("cancelJob", () => {
  it("never fails: a finished, forgotten or unreachable job is nothing to report", async () => {
    for (const make of [
      () => new Response(null, { status: 204 }),
      () => json({ error: { code: "job_already_finished", message: "x" } }, 409),
      () => json({ error: { code: "job_not_found", message: "x" } }, 404),
      () => Promise.reject(new TypeError("offline")),
    ]) {
      const { client } = setup(make);
      await expect(client.cancelJob(ID)).resolves.toBeUndefined();
    }
  });
});

describe("health", () => {
  it("is true only for a service that says it is ok", async () => {
    expect(await setup(() => json({ status: "ok", version: "1" })).client.health()).toBe(true);
    expect(await setup(() => json({ status: "starting" })).client.health()).toBe(false);
    expect(await setup(() => json({ status: "ok" }, 503)).client.health()).toBe(false);
    expect(await setup(() => new Response("<html>", { status: 200 })).client.health()).toBe(false);
    expect(await setup(() => Promise.reject(new TypeError("offline"))).client.health()).toBe(false);
  });
});
