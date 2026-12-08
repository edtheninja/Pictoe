import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CloudError } from "./errors";

const spec = JSON.parse(readFileSync("backend/openapi.json", "utf8"));
const specCodes: string[] = spec.components.schemas.ErrorCode.enum;

describe("CloudError", () => {
  it("has plain-language copy for every local failure and every code the service can send", () => {
    for (const code of [
      ...specCodes,
      "network",
      "timed_out",
      "aborted",
      "prepare_failed",
      "unexpected_response",
    ]) {
      const message = new CloudError(code).message;
      expect(message.length, code).toBeGreaterThan(10);
      expect(message, code).not.toMatch(/_|\b[45]\d\d\b/); // no raw codes or status numbers
      expect(message, code).toMatch(/\.$/);
    }
  });

  it("tells the person their edits are safe, whatever went wrong", () => {
    for (const code of [
      ...specCodes,
      "network",
      "timed_out",
      "aborted",
      "unexpected_response",
      "x",
    ]) {
      expect(new CloudError(code).message, code).toMatch(/current edits remain safe/);
    }
  });

  it("says it once, not twice, where the copy already does", () => {
    for (const code of ["engine_failed", "network", "aborted"]) {
      expect(new CloudError(code).message.match(/remain safe/g)).toHaveLength(1);
    }
  });

  it("gives each kind of failure its own message (a timeout is a timeout wherever it happens)", () => {
    const all = [
      ...specCodes,
      "network",
      "timed_out",
      "aborted",
      "prepare_failed",
      "unexpected_response",
    ];
    const byMessage = new Map<string, string[]>();
    for (const code of all) {
      const message = new CloudError(code).message;
      byMessage.set(message, [...(byMessage.get(message) ?? []), code]);
    }
    const shared = [...byMessage.values()].filter((codes) => codes.length > 1);
    expect(shared).toEqual([["engine_timed_out", "timed_out"]]);
  });

  it("falls back safely for a code from a newer service, and never reads Object.prototype", () => {
    expect(new CloudError("brand_new_code").message).toMatch(/current edits remain safe/);
    expect(new CloudError("toString").message).toMatch(/current edits remain safe/);
    expect(new CloudError("constructor").message).toMatch(/current edits remain safe/);
  });

  it("keeps the code, status and wait, and knows a cancellation", () => {
    const e = new CloudError("rate_limited", { status: 429, retryAfterSecs: 30 });
    expect([e.code, e.status, e.retryAfterSecs]).toEqual(["rate_limited", 429, 30]);
    expect(e).toBeInstanceOf(Error);
    expect(e.isCancellation).toBe(false);
    expect(new CloudError("aborted").isCancellation).toBe(true);
  });
});
