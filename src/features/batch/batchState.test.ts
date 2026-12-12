import { describe, expect, it } from "vitest";
import { batchReducer, initialBatchState, type BatchAction, type BatchState } from "./batchState";
import type { BatchItem, BatchOutcome } from "./batchRun";

const file = (name: string, size = 1, modified = 1) =>
  new File(["x".repeat(size)], name, { type: "image/jpeg", lastModified: modified });
const item = (name: string): BatchItem => ({ status: "skipped", sourceName: name, reason: "r" });
const run = (...actions: BatchAction[]): BatchState =>
  actions.reduce(batchReducer, initialBatchState);

describe("choosing photos", () => {
  it("adds photos, in the order chosen, across several choices", () => {
    const state = run(
      { type: "addFiles", files: [file("a.jpg"), file("b.jpg")] },
      { type: "addFiles", files: [file("c.jpg")] },
    );
    expect(state.files.map((f) => f.name)).toEqual(["a.jpg", "b.jpg", "c.jpg"]);
  });

  it("counts the same photo chosen twice once, but not two different photos with one name", () => {
    const state = run(
      { type: "addFiles", files: [file("a.jpg", 10, 5)] },
      {
        type: "addFiles",
        files: [file("a.jpg", 10, 5), file("a.jpg", 20, 5), file("a.jpg", 10, 6)],
      },
    );
    expect(state.files).toHaveLength(3);
  });

  it("keeps the same state object when nothing new was added", () => {
    const first = run({ type: "addFiles", files: [file("a.jpg")] });
    expect(batchReducer(first, { type: "addFiles", files: [file("a.jpg")] })).toBe(first);
  });

  it("can clear the list", () => {
    const state = run({ type: "addFiles", files: [file("a.jpg")] }, { type: "clearFiles" });
    expect(state.files).toEqual([]);
  });
});

describe("running a batch", () => {
  const started = () =>
    run({ type: "addFiles", files: [file("a.jpg"), file("b.jpg")] }, { type: "start", total: 2 });

  it("moves from choosing to running, keeping the chosen photos", () => {
    const state = started();
    expect(state).toMatchObject({ phase: "running", total: 2, items: [], cancelling: false });
    expect(state.files).toHaveLength(2);
  });

  it("follows progress and collects each finished photo", () => {
    let state = started();
    state = batchReducer(state, {
      type: "progress",
      progress: { done: 0, total: 2, current: "a.jpg" },
    });
    expect(state.current).toBe("a.jpg");
    state = batchReducer(state, { type: "item", item: item("a.jpg") });
    expect(state.items.map((i) => i.sourceName)).toEqual(["a.jpg"]);
  });

  it("remembers that Cancel was pressed, and that the batch is still going until it ends", () => {
    const state = batchReducer(started(), { type: "cancelRequested" });
    expect(state).toMatchObject({ phase: "running", cancelling: true });
  });

  it("ends with the engine's final word, which wins over what was collected on the way", () => {
    const outcome: BatchOutcome = { items: [item("a.jpg")], cancelled: true, remaining: 1 };
    const state = batchReducer(batchReducer(started(), { type: "cancelRequested" }), {
      type: "finished",
      outcome,
    });
    expect(state).toMatchObject({
      phase: "done",
      cancelled: true,
      remaining: 1,
      cancelling: false,
      current: null,
    });
    expect(state.items).toEqual(outcome.items);
  });

  it("ignores a second start, and edits to the list, while running", () => {
    const state = started();
    expect(batchReducer(state, { type: "start", total: 9 })).toBe(state);
    expect(batchReducer(state, { type: "addFiles", files: [file("z.jpg")] })).toBe(state);
    expect(batchReducer(state, { type: "clearFiles" })).toBe(state);
  });

  it("ignores progress that arrives after the batch has ended", () => {
    const done = batchReducer(started(), {
      type: "finished",
      outcome: { items: [], cancelled: false, remaining: 0 },
    });
    expect(batchReducer(done, { type: "item", item: item("late.jpg") })).toBe(done);
    expect(
      batchReducer(done, { type: "progress", progress: { done: 1, total: 2, current: "x" } }),
    ).toBe(done);
  });

  it("goes back to the start on reset, forgetting everything", () => {
    const done = batchReducer(started(), {
      type: "finished",
      outcome: { items: [item("a.jpg")], cancelled: false, remaining: 0 },
    });
    expect(batchReducer(done, { type: "reset" })).toEqual(initialBatchState);
  });
});
