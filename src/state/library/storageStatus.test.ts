import { describe, expect, it } from "vitest";
import {
  afterRoomCheck,
  afterSave,
  INITIAL_STORAGE_STATUS,
  isNearlyFull,
  NEARLY_FULL_BYTES,
  storageNote,
  type StorageStatus,
} from "./storageStatus";

const ok = { ok: true } as const;
const quota = { ok: false, reason: "quota" } as const;
const failed = { ok: false, reason: "failed" } as const;
const MB = 1024 * 1024;

describe("afterSave", () => {
  it("remembers why a save failed", () => {
    expect(afterSave(INITIAL_STORAGE_STATUS, quota, true).failure).toBe("quota");
    expect(afterSave(INITIAL_STORAGE_STATUS, failed, false).failure).toBe("failed");
  });

  it("a later failure replaces an earlier reason", () => {
    const status = afterSave(INITIAL_STORAGE_STATUS, quota, true);
    expect(afterSave(status, failed, true).failure).toBe("failed");
  });

  it("a successful photo save clears the failure", () => {
    const status = afterSave(INITIAL_STORAGE_STATUS, quota, true);
    expect(afterSave(status, ok, true).failure).toBeNull();
  });

  it("a small write succeeding (an index, a thumbnail) does not clear it", () => {
    const status = afterSave(INITIAL_STORAGE_STATUS, quota, true);
    expect(afterSave(status, ok, false).failure).toBe("quota");
  });

  it("gives back the same object when nothing changed, so nothing re-renders", () => {
    expect(afterSave(INITIAL_STORAGE_STATUS, ok, true)).toBe(INITIAL_STORAGE_STATUS);
    const status = afterSave(INITIAL_STORAGE_STATUS, quota, true);
    expect(afterSave(status, quota, true)).toBe(status);
  });
});

describe("isNearlyFull", () => {
  it("warns when the stored photos are large", () => {
    expect(isNearlyFull({ photoBytes: NEARLY_FULL_BYTES })).toBe(true);
    expect(isNearlyFull({ photoBytes: NEARLY_FULL_BYTES - 1 })).toBe(false);
  });

  it("warns when the browser says most of its room is used", () => {
    expect(isNearlyFull({ photoBytes: 10 * MB, usage: 80, quota: 100 })).toBe(true);
    expect(isNearlyFull({ photoBytes: 10 * MB, usage: 79, quota: 100 })).toBe(false);
  });

  it("says nothing when the browser gives no numbers", () => {
    expect(isNearlyFull({ photoBytes: 10 * MB })).toBe(false);
    expect(isNearlyFull({ photoBytes: 10 * MB, usage: 5, quota: 0 })).toBe(false);
    expect(isNearlyFull({ photoBytes: 10 * MB, usage: undefined, quota: 100 })).toBe(false);
  });
});

describe("afterRoomCheck", () => {
  it("records the warning and the size, and leaves a failure alone", () => {
    const failing: StorageStatus = { ...INITIAL_STORAGE_STATUS, failure: "quota" };
    const next = afterRoomCheck(failing, { nearlyFull: true, photoBytes: 5 });
    expect(next).toEqual({ failure: "quota", nearlyFull: true, photoBytes: 5 });
  });

  it("gives back the same object when nothing changed", () => {
    expect(afterRoomCheck(INITIAL_STORAGE_STATUS, { nearlyFull: false, photoBytes: 0 })).toBe(
      INITIAL_STORAGE_STATUS,
    );
  });
});

describe("storageNote", () => {
  const status = (over: Partial<StorageStatus>): StorageStatus => ({
    ...INITIAL_STORAGE_STATUS,
    ...over,
  });

  it("says nothing when all is well", () => {
    expect(storageNote(INITIAL_STORAGE_STATUS)).toBeNull();
  });

  it("says plainly that photos won't be kept, and what to do, when storage is full", () => {
    const note = storageNote(status({ failure: "quota" }))!;
    expect(note).toContain("won't be kept after you close this tab");
    expect(note).toContain("Remove a photo");
  });

  it("says the browser isn't keeping photos when it won't store them at all", () => {
    expect(storageNote(status({ failure: "failed" }))).toContain("isn't keeping your photos");
  });

  it("warns, with the size, when stored photos are large", () => {
    expect(storageNote(status({ nearlyFull: true, photoBytes: 450 * MB }))).toContain("450 MB");
  });

  it("warns without a size when it is the browser that says storage is nearly full", () => {
    const note = storageNote(status({ nearlyFull: true, photoBytes: 20 * MB }))!;
    expect(note).toContain("nearly full");
    expect(note).not.toContain("MB");
  });

  it("puts a failure before a warning", () => {
    expect(storageNote(status({ failure: "quota", nearlyFull: true }))).toContain("is full");
  });
});
