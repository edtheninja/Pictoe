import type { Page } from "@playwright/test";

/** The address the cloud project's app is built with (see playwright.config.ts). Nothing real
 *  listens here: every request to it is answered by `fakeGateway`. */
export const API = "http://127.0.0.1:8787";

export const JOB_ID = "00000000-0000-4000-8000-000000000001";

export type GatewayMode =
  /** Health fails, as if there were no connection to the service. */
  | "down"
  /** The job finishes after one "running" answer and the mask can be fetched. */
  | "works"
  /** The job never finishes, so a test can cancel it. */
  | "hangs"
  /** The job fails with the given service error code. */
  | { fails: string }
  /** Health answers, but starting a job is refused with the given code (an HTTP error). */
  | { refuses: string; status: number };

export type Call = { method: string; path: string; body: string | null; cookies: boolean };

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type",
};

const json = (status: number, body: unknown) => ({
  status,
  headers: { ...CORS, "content-type": "application/json" },
  body: JSON.stringify(body),
});

/**
 * Stands in for the Rust gateway. It speaks the same contract (health, start, poll, result,
 * cancel) and records every call, so a test can say what was sent and, as importantly, what was
 * not. Returns the live list of calls.
 */
export async function fakeGateway(page: Page, mode: GatewayMode): Promise<Call[]> {
  const calls: Call[] = [];
  let polls = 0;

  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname;

    if (method === "OPTIONS") {
      await route.fulfill({ status: 204, headers: CORS });
      return;
    }
    calls.push({
      method,
      path,
      body: request.postData(),
      cookies: "cookie" in request.headers(),
    });

    if (path === "/health") {
      if (mode === "down") await route.abort("connectionrefused");
      else await route.fulfill(json(200, { status: "ok" }));
      return;
    }
    if (method === "POST" && path === "/jobs") {
      if (typeof mode === "object" && "refuses" in mode) {
        await route.fulfill(json(mode.status, { error: { code: mode.refuses, message: "x" } }));
      } else {
        await route.fulfill(json(202, { id: JOB_ID, status: "queued" }));
      }
      return;
    }
    if (method === "DELETE" && path === `/jobs/${JOB_ID}`) {
      await route.fulfill(json(200, { id: JOB_ID, status: "cancelled" }));
      return;
    }
    if (method === "GET" && path === `/jobs/${JOB_ID}`) {
      polls += 1;
      if (mode === "hangs" || (mode === "works" && polls < 2)) {
        await route.fulfill(json(200, { id: JOB_ID, status: "running" }));
      } else if (typeof mode === "object" && "fails" in mode) {
        await route.fulfill(
          json(200, { id: JOB_ID, status: "failed", error: { code: mode.fails, message: "x" } }),
        );
      } else {
        await route.fulfill(
          json(200, { id: JOB_ID, status: "done", result: { kind: "mask", width: 8, height: 8 } }),
        );
      }
      return;
    }
    if (method === "GET" && path === `/jobs/${JOB_ID}/result`) {
      // An 8 x 8 mask: the left half is the subject.
      const bytes = Buffer.alloc(64);
      for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) bytes[y * 8 + x] = 255;
      await route.fulfill({
        status: 200,
        headers: { ...CORS, "content-type": "application/octet-stream" },
        body: bytes,
      });
      return;
    }
    await route.fulfill(json(404, { error: { code: "not_found", message: "x" } }));
  });

  return calls;
}

export const jobsStarted = (calls: Call[]) =>
  calls.filter((c) => c.method === "POST" && c.path === "/jobs");
