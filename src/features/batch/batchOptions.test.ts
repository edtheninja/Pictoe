import { describe, expect, it } from "vitest";
import { ORIGINAL_SIZE } from "@/engine/image/exportSize";
import { batchSizeSetting, batchZipName, summarizeBatch } from "./batchOptions";
import type { BatchItem } from "./batchRun";

const saved = (name: string): BatchItem => ({
  status: "saved",
  sourceName: name,
  fileName: name,
  blob: new Blob(["x"]),
  width: 1,
  height: 1,
  notes: [],
});
const skipped = (name: string): BatchItem => ({
  status: "skipped",
  sourceName: name,
  reason: "no",
});

describe("batchSizeSetting", () => {
  it("maps the buttons to what the export engine understands", () => {
    expect(batchSizeSetting("original", "")).toBe(ORIGINAL_SIZE);
    expect(batchSizeSetting("75", "")).toEqual({ mode: "percent", percent: 75 });
    expect(batchSizeSetting("50", "")).toEqual({ mode: "percent", percent: 50 });
    expect(batchSizeSetting("25", "")).toEqual({ mode: "percent", percent: 25 });
  });

  it("takes a longest side typed as a whole number", () => {
    expect(batchSizeSetting("longEdge", "2048")).toEqual({ mode: "longEdge", pixels: 2048 });
    expect(batchSizeSetting("longEdge", " 1600 ")).toEqual({ mode: "longEdge", pixels: 1600 });
  });

  it("gives nothing for a longest side that isn't usable, so Start can be held back", () => {
    for (const text of ["", "0", "-5", "abc", "12.5", "1e3", "20px"]) {
      expect(batchSizeSetting("longEdge", text), text).toBeNull();
    }
  });

  it("ignores the typed number unless Longest side is chosen", () => {
    expect(batchSizeSetting("50", "garbage")).toEqual({ mode: "percent", percent: 50 });
  });
});

describe("summarizeBatch", () => {
  it("counts saved and skipped photos", () => {
    expect(summarizeBatch([saved("a"), saved("b")], false, 0)).toBe("2 photos saved.");
    expect(summarizeBatch([saved("a")], false, 0)).toBe("1 photo saved.");
    expect(summarizeBatch([saved("a"), skipped("b"), skipped("c")], false, 0)).toBe(
      "1 photo saved, 2 skipped.",
    );
    expect(summarizeBatch([skipped("a")], false, 0)).toBe("0 photos saved, 1 skipped.");
  });

  it("says plainly when it was stopped and how many were never started", () => {
    expect(summarizeBatch([saved("a")], true, 4)).toBe(
      "Stopped. 1 photo saved; 4 photos weren't started.",
    );
    expect(summarizeBatch([saved("a"), skipped("b")], true, 1)).toBe(
      "Stopped. 1 photo saved, 1 skipped; 1 photo wasn't started.",
    );
  });
});

describe("batchZipName", () => {
  it("is dated in local time, year first", () => {
    expect(batchZipName(new Date(2026, 11, 11, 23, 59))).toBe("pictoe-batch-2026-12-11.zip");
    expect(batchZipName(new Date(2026, 0, 5))).toBe("pictoe-batch-2026-01-05.zip");
  });
});
