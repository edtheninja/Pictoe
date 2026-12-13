import { describe, expect, it } from "vitest";
import { workerAction } from "./registerServiceWorker";

const env = { production: true, supported: true, search: "" };

describe("workerAction", () => {
  it("registers in a production build in a browser that supports it", () => {
    expect(workerAction(env)).toBe("register");
    expect(workerAction({ ...env, search: "?profile" })).toBe("register");
  });

  it("never registers in development, where it would serve stale files", () => {
    expect(workerAction({ ...env, production: false })).toBe("none");
    expect(workerAction({ ...env, production: false, search: "?nosw" })).toBe("none");
  });

  it("does nothing where service workers don't exist", () => {
    expect(workerAction({ ...env, supported: false })).toBe("none");
  });

  it("removes the worker and its copies when asked to with ?nosw", () => {
    expect(workerAction({ ...env, search: "?nosw" })).toBe("remove");
    expect(workerAction({ ...env, search: "?profile&nosw" })).toBe("remove");
    expect(workerAction({ ...env, search: "?nosw=1" })).toBe("remove");
  });
});
