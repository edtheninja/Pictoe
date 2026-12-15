import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPhotoSwitcher, type SwitchDeps } from "./photoSwitch";

/** A promise a test settles by hand, to decide which photo finishes first. */
function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Opened = { id: string };

/** Fake steps that log what happened, with each photo's opening under the test's control. */
function setup(overrides: Partial<SwitchDeps<Opened>> = {}) {
  const log: string[] = [];
  const opening = new Map<string, ReturnType<typeof later<Opened>>>();
  const deps: SwitchDeps<Opened> = {
    started: (id) => log.push(`started ${id}`),
    flush: async () => {
      log.push("flush");
    },
    open: (id) => {
      log.push(`open ${id}`);
      const pending = later<Opened>();
      opening.set(id, pending);
      return pending.promise;
    },
    apply: (id) => log.push(`apply ${id}`),
    discard: (opened) => log.push(`discard ${opened.id}`),
    failed: (id) => log.push(`failed ${id}`),
    ...overrides,
  };
  return { switcher: createPhotoSwitcher(deps), log, opening };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("createPhotoSwitcher", () => {
  it("saves the open photo before it opens the next, then swaps", async () => {
    const { switcher, log, opening } = setup();
    const outcome = switcher.switchTo("b");
    await tick();
    opening.get("b")!.resolve({ id: "b" });
    expect(await outcome).toBe("opened");
    expect(log).toEqual(["started b", "flush", "open b", "apply b"]);
  });

  it("does not open anything until the save has finished", async () => {
    const flushed = later<void>();
    const { switcher, log } = setup({
      flush: () => {
        log.push("flush");
        return flushed.promise;
      },
    });
    void switcher.switchTo("b");
    await tick();
    expect(log).toEqual(["started b", "flush"]);
    flushed.resolve();
    await tick();
    expect(log).toContain("open b");
  });

  it("shows only the last photo asked for, even when an earlier one finishes last", async () => {
    const { switcher, log, opening } = setup();
    const first = switcher.switchTo("b");
    await tick();
    const second = switcher.switchTo("c");
    await tick();
    opening.get("c")!.resolve({ id: "c" });
    expect(await second).toBe("opened");
    opening.get("b")!.resolve({ id: "b" }); // the earlier photo arrives late
    expect(await first).toBe("superseded");
    expect(log.filter((entry) => entry.startsWith("apply"))).toEqual(["apply c"]);
    expect(log).toContain("discard b"); // and what it held is released
  });

  it("discards an earlier photo that finishes first, and never applies it", async () => {
    const { switcher, log, opening } = setup();
    const first = switcher.switchTo("b");
    await tick();
    const second = switcher.switchTo("c");
    await tick();
    opening.get("b")!.resolve({ id: "b" });
    expect(await first).toBe("superseded");
    expect(log.filter((entry) => entry.startsWith("apply"))).toEqual([]);
    opening.get("c")!.resolve({ id: "c" });
    expect(await second).toBe("opened");
    expect(log.filter((entry) => entry.startsWith("apply"))).toEqual(["apply c"]);
  });

  it("does not even open a photo that was superseded while the save was still going", async () => {
    const flushes = [later<void>(), later<void>()];
    let n = 0;
    const { switcher, log, opening } = setup({ flush: () => flushes[n++]!.promise });
    const first = switcher.switchTo("b");
    const second = switcher.switchTo("c");
    flushes[0]!.resolve();
    expect(await first).toBe("superseded");
    expect(log).not.toContain("open b");
    flushes[1]!.resolve();
    await tick();
    opening.get("c")!.resolve({ id: "c" });
    expect(await second).toBe("opened");
  });

  it("reports a photo that can't be opened, and applies nothing, so the open photo stays open", async () => {
    const { switcher, log, opening } = setup();
    const outcome = switcher.switchTo("b");
    await tick();
    opening.get("b")!.reject(new Error("bad pixels"));
    expect(await outcome).toBe("failed");
    expect(log).toEqual(["started b", "flush", "open b", "failed b"]);
  });

  it("says nothing about a failure of a photo that was already superseded", async () => {
    const { switcher, log, opening } = setup();
    const first = switcher.switchTo("b");
    await tick();
    const second = switcher.switchTo("c");
    await tick();
    opening.get("b")!.reject(new Error("bad"));
    expect(await first).toBe("superseded");
    opening.get("c")!.resolve({ id: "c" });
    await second;
    expect(log).not.toContain("failed b");
  });

  it("still switches when saving fails", async () => {
    const { switcher, log, opening } = setup({
      flush: async () => {
        throw new Error("disk full");
      },
    });
    const outcome = switcher.switchTo("b");
    await tick();
    opening.get("b")!.resolve({ id: "b" });
    expect(await outcome).toBe("opened");
    expect(log).toContain("apply b");
  });

  it("cancel drops a switch in progress and releases what it was opening", async () => {
    const { switcher, log, opening } = setup();
    const outcome = switcher.switchTo("b");
    await tick();
    switcher.cancel();
    opening.get("b")!.resolve({ id: "b" });
    expect(await outcome).toBe("superseded");
    expect(log).toContain("discard b");
    expect(log).not.toContain("apply b");
  });
});
