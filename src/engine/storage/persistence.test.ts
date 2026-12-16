import { describe, expect, it, vi } from "vitest";
import { readEstimate, requestPersistence } from "./persistence";

describe("requestPersistence", () => {
  it("asks the browser, and reports a yes", async () => {
    const persist = vi.fn().mockResolvedValue(true);
    expect(await requestPersistence({ persist })).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("reports a no without treating it as an error", async () => {
    expect(await requestPersistence({ persist: async () => false })).toBe(false);
  });

  it("doesn't ask again when the site is already persistent", async () => {
    const persist = vi.fn().mockResolvedValue(true);
    expect(await requestPersistence({ persist, persisted: async () => true })).toBe(true);
    expect(persist).not.toHaveBeenCalled();
  });

  it("copes with a browser that has no such feature", async () => {
    expect(await requestPersistence(undefined)).toBe(false);
    expect(await requestPersistence({})).toBe(false);
  });

  it("never throws, whatever the browser does", async () => {
    expect(
      await requestPersistence({
        persist: async () => {
          throw new Error("denied");
        },
      }),
    ).toBe(false);
  });
});

describe("readEstimate", () => {
  it("gives the numbers the browser gives", async () => {
    expect(await readEstimate({ estimate: async () => ({ usage: 5, quota: 10 }) })).toEqual({
      usage: 5,
      quota: 10,
    });
  });

  it("gives nothing when the browser can't say or fails", async () => {
    expect(await readEstimate(undefined)).toEqual({});
    expect(await readEstimate({})).toEqual({});
    expect(
      await readEstimate({
        estimate: async () => {
          throw new Error("no");
        },
      }),
    ).toEqual({});
  });
});
