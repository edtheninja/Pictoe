import type { CloudError } from "@/engine/cloud/errors";

/**
 * Where a cloud "select subject" request stands, as the panel shows it. Success has no state of
 * its own: the cut-out arrives as a new area and the panel goes back to idle.
 */
export type CutoutPhase = "preparing" | "uploading" | "processing";

export type CutoutState =
  | { status: "idle" }
  | { status: "working"; phase: CutoutPhase; cancelling: boolean }
  | { status: "failed"; error: CloudError };

export type CutoutAction =
  | { type: "start" }
  | { type: "phase"; phase: CutoutPhase }
  | { type: "cancelling" }
  | { type: "failed"; error: CloudError }
  | { type: "finished" }
  | { type: "dismiss" };

export const idleCutout: CutoutState = { status: "idle" };

export function cutoutReducer(state: CutoutState, action: CutoutAction): CutoutState {
  switch (action.type) {
    case "start":
      // One request at a time: a second press while one is running changes nothing.
      return state.status === "working"
        ? state
        : { status: "working", phase: "preparing", cancelling: false };
    case "phase":
      // A late report from a request that has already ended is ignored.
      return state.status === "working" ? { ...state, phase: action.phase } : state;
    case "cancelling":
      return state.status === "working" ? { ...state, cancelling: true } : state;
    case "failed":
      // Cancelling is not a failure: nothing to show, nothing to dismiss.
      return action.error.isCancellation ? idleCutout : { status: "failed", error: action.error };
    case "finished":
      return idleCutout;
    case "dismiss":
      return state.status === "failed" ? idleCutout : state;
  }
}

/** What the person is told while it works. */
export function workingLabel(state: Extract<CutoutState, { status: "working" }>): string {
  if (state.cancelling) return "Cancelling…";
  switch (state.phase) {
    case "preparing":
      return "Preparing the photo…";
    case "uploading":
      return "Sending a reduced copy…";
    case "processing":
      return "Selecting the subject…";
  }
}
