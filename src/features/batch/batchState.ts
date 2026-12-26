/**
 * Where the Batch dialog is in its three steps (choose, run, results). A pure reducer, so the
 * steps and what each action does are tested without a browser.
 */
import type { BatchItem, BatchOutcome, BatchProgress } from "./batchRun";

export type BatchPhase = "setup" | "running" | "done";

export type BatchState = {
  phase: BatchPhase;
  /** Everything chosen so far (setup). */
  files: File[];
  /** Photos finished so far, saved or skipped. */
  items: BatchItem[];
  total: number;
  current: string | null;
  /** Cancel was pressed; the photo being worked on is allowed to finish. */
  cancelling: boolean;
  cancelled: boolean;
  remaining: number;
};

export const initialBatchState: BatchState = {
  phase: "setup",
  files: [],
  items: [],
  total: 0,
  current: null,
  cancelling: false,
  cancelled: false,
  remaining: 0,
};

export type BatchAction =
  | { type: "addFiles"; files: readonly File[] }
  | { type: "clearFiles" }
  | { type: "start"; total: number }
  | { type: "progress"; progress: BatchProgress }
  | { type: "item"; item: BatchItem }
  | { type: "cancelRequested" }
  | { type: "retry"; total: number }
  | { type: "finished"; outcome: BatchOutcome }
  | { type: "reset" };

/** The same file chosen twice (same name, size and date) is one photo, not two. */
const identity = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;

export function batchReducer(state: BatchState, action: BatchAction): BatchState {
  switch (action.type) {
    case "addFiles": {
      if (state.phase !== "setup") return state;
      const have = new Set(state.files.map(identity));
      const added = action.files.filter((f) => {
        const key = identity(f);
        if (have.has(key)) return false;
        have.add(key);
        return true;
      });
      return added.length === 0 ? state : { ...state, files: [...state.files, ...added] };
    }
    case "clearFiles":
      return state.phase === "setup" ? { ...state, files: [] } : state;
    case "start":
      if (state.phase !== "setup") return state;
      return { ...initialBatchState, files: state.files, phase: "running", total: action.total };
    case "progress":
      if (state.phase !== "running") return state;
      return { ...state, total: action.progress.total, current: action.progress.current };
    case "item":
      return state.phase === "running" ? { ...state, items: [...state.items, action.item] } : state;
    case "cancelRequested":
      return state.phase === "running" ? { ...state, cancelling: true } : state;
    case "finished":
      if (state.phase !== "running") return state;
      return {
        ...state,
        phase: "done",
        items: action.outcome.items,
        current: null,
        cancelling: false,
        cancelled: action.outcome.cancelled,
        remaining: action.outcome.remaining,
      };
    case "retry":
      // The chosen files stay; progress counts only the photos being tried again.
      return state.phase === "done"
        ? { ...initialBatchState, files: state.files, phase: "running", total: action.total }
        : state;
    case "reset":
      return initialBatchState;
  }
}
