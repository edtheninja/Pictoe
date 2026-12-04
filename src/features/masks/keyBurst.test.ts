import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createKeyBurst, KEY_BURST_IDLE_MS } from "./keyBurst";

describe("createKeyBurst", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("records one step for ten quick presses", () => {
    const record = vi.fn();
    const burst = createKeyBurst(record);
    for (let i = 0; i < 10; i++) {
      burst.press();
      vi.advanceTimersByTime(100);
    }
    expect(record).toHaveBeenCalledTimes(1);
  });

  it("starts a new step after a pause", () => {
    const record = vi.fn();
    const burst = createKeyBurst(record);
    burst.press();
    vi.advanceTimersByTime(KEY_BURST_IDLE_MS + 1);
    burst.press();
    expect(record).toHaveBeenCalledTimes(2);
  });

  it("keeps a run open while presses keep arriving, however long it lasts", () => {
    const record = vi.fn();
    const burst = createKeyBurst(record);
    for (let i = 0; i < 100; i++) {
      burst.press();
      vi.advanceTimersByTime(KEY_BURST_IDLE_MS - 50);
    }
    expect(record).toHaveBeenCalledTimes(1);
  });

  it("starts a new step right after close, with no pause needed", () => {
    const record = vi.fn();
    const burst = createKeyBurst(record);
    burst.press();
    burst.close();
    burst.press();
    expect(record).toHaveBeenCalledTimes(2);
  });

  it("close with no open run does nothing, and leaves no timer behind", () => {
    const record = vi.fn();
    const burst = createKeyBurst(record);
    burst.close();
    expect(record).not.toHaveBeenCalled();
    burst.press();
    burst.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("honours a custom idle time", () => {
    const record = vi.fn();
    const burst = createKeyBurst(record, 50);
    burst.press();
    vi.advanceTimersByTime(51);
    burst.press();
    expect(record).toHaveBeenCalledTimes(2);
  });
});
