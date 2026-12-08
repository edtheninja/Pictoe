import { describe, expect, it } from "vitest";
import { CloudError } from "@/engine/cloud/errors";
import {
  cutoutReducer,
  idleCutout,
  workingLabel,
  type CutoutAction,
  type CutoutState,
} from "./cutoutState";

const run = (state: CutoutState, ...actions: CutoutAction[]) =>
  actions.reduce(cutoutReducer, state);

const working = run(idleCutout, { type: "start" });
const failed = run(working, { type: "failed", error: new CloudError("engine_failed") });

describe("cutoutReducer", () => {
  it("starts in the preparing phase", () => {
    expect(working).toEqual({ status: "working", phase: "preparing", cancelling: false });
  });

  it("follows the phases while it works", () => {
    const s = run(
      working,
      { type: "phase", phase: "uploading" },
      { type: "phase", phase: "processing" },
    );
    expect(s).toEqual({ status: "working", phase: "processing", cancelling: false });
  });

  it("ignores a second start while one is running", () => {
    const s = run(working, { type: "phase", phase: "processing" });
    expect(cutoutReducer(s, { type: "start" })).toBe(s);
  });

  it("can start again after a failure, clearing it", () => {
    expect(cutoutReducer(failed, { type: "start" }).status).toBe("working");
  });

  it("ignores a late phase or cancel from a request that is no longer running", () => {
    for (const idleLike of [idleCutout, failed]) {
      expect(cutoutReducer(idleLike, { type: "phase", phase: "processing" })).toBe(idleLike);
      expect(cutoutReducer(idleLike, { type: "cancelling" })).toBe(idleLike);
    }
  });

  it("shows that it is cancelling, and keeps the phase", () => {
    const s = run(working, { type: "phase", phase: "processing" }, { type: "cancelling" });
    expect(s).toEqual({ status: "working", phase: "processing", cancelling: true });
  });

  it("shows a failure with its error", () => {
    expect(failed).toEqual({ status: "failed", error: expect.any(CloudError) });
    expect((failed as { error: CloudError }).error.code).toBe("engine_failed");
  });

  it("does not treat a cancellation as a failure", () => {
    const s = run(
      working,
      { type: "cancelling" },
      { type: "failed", error: new CloudError("aborted") },
    );
    expect(s).toBe(idleCutout);
  });

  it("goes back to idle when it finishes", () => {
    expect(run(working, { type: "finished" })).toBe(idleCutout);
  });

  it("can dismiss a failure, but dismiss does nothing otherwise", () => {
    expect(cutoutReducer(failed, { type: "dismiss" })).toBe(idleCutout);
    expect(cutoutReducer(working, { type: "dismiss" })).toBe(working);
    expect(cutoutReducer(idleCutout, { type: "dismiss" })).toBe(idleCutout);
  });
});

describe("workingLabel", () => {
  it("says what is happening, in plain words, for every phase", () => {
    const labels = (["preparing", "uploading", "processing"] as const).map((phase) =>
      workingLabel({ status: "working", phase, cancelling: false }),
    );
    expect(new Set(labels).size).toBe(3);
    for (const label of labels) expect(label).toMatch(/…$/);
  });

  it("says cancelling whatever the phase", () => {
    for (const phase of ["preparing", "uploading", "processing"] as const) {
      expect(workingLabel({ status: "working", phase, cancelling: true })).toBe("Cancelling…");
    }
  });
});
