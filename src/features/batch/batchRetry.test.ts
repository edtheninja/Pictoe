import { describe, expect, it } from "vitest";
import { failedPositions, mergeRetry, predictNames } from "./batchRetry";
import type { BatchItem } from "./batchRun";

const failed = (sourceName: string): BatchItem => ({
  status: "skipped",
  sourceName,
  reason: "no",
});

describe("predictNames", () => {
  it("fills in the name and type, keeps names apart and leaves sizes as words", () => {
    const names = predictNames(["a.png", "a.heic"], "{name}-{width}x{height}", "image/jpeg");
    expect(names[0]).toBe("a-widthxheight.jpg");
    expect(new Set(names).size).toBe(2);
  });
});

describe("retry", () => {
  it("retries only the failures and keeps what was not reached", () => {
    const saved = { status: "saved", sourceName: "a" } as BatchItem;
    const before = [saved, failed("b"), failed("c")];
    expect(failedPositions(before)).toEqual([1, 2]);
    const again = { status: "saved", sourceName: "b" } as BatchItem;
    expect(mergeRetry(before, [1, 2], [again])).toEqual([saved, again, failed("c")]);
  });
});
