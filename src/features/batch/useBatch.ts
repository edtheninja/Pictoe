import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { failedPositions, mergeRetry } from "./batchRetry";
import { planBatch } from "./batchPlan";
import {
  browserBatchDeps,
  runBatch,
  runSessionBatch,
  type BatchOutcome,
  type BatchRunOptions,
  type BatchSettings,
  type ExportSettings,
  type SessionPhoto,
} from "./batchRun";
import { batchReducer, initialBatchState } from "./batchState";
import { batchZipName } from "./batchOptions";
import { buildZip } from "./zip";

/** The Batch dialog's logic: the chosen photos, running the batch, and saving the zip. */
export function useBatch() {
  const [state, dispatch] = useReducer(batchReducer, initialBatchState);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  /** Runs the last batch's photos at the given positions, with the settings it started with. */
  const rerun = useRef<
    ((positions: number[], options: BatchRunOptions) => Promise<BatchOutcome>) | null
  >(null);
  const plan = useMemo(() => planBatch(state.files), [state.files]);

  // Closing the page's tool (or the dialog) must not leave a batch running unseen.
  useEffect(() => () => controller.current?.abort(), []);

  const addFiles = useCallback(
    (files: readonly File[]) => dispatch({ type: "addFiles", files }),
    [],
  );
  const clearFiles = useCallback(() => dispatch({ type: "clearFiles" }), []);
  const reset = useCallback(() => {
    setDownloadError(null);
    dispatch({ type: "reset" });
  }, []);

  const start = useCallback(
    async (settings: BatchSettings) => {
      const photos = plan.accepted;
      if (photos.length === 0) return;
      const abort = new AbortController();
      controller.current = abort;
      setDownloadError(null);
      dispatch({ type: "start", total: photos.length });
      rerun.current = (positions, options) =>
        runBatch(
          positions.map((i) => photos[i]!),
          settings,
          browserBatchDeps(),
          options,
        );
      const outcome = await runBatch(photos, settings, browserBatchDeps(), {
        signal: abort.signal,
        onProgress: (progress) => dispatch({ type: "progress", progress }),
        onItem: (item) => dispatch({ type: "item", item }),
      });
      controller.current = null;
      dispatch({ type: "finished", outcome });
    },
    [plan],
  );

  /** Writes the photos from the session, each with its own edit, and no look applied. */
  const startSession = useCallback(
    async (photos: readonly SessionPhoto[], settings: ExportSettings) => {
      if (photos.length === 0) return;
      const abort = new AbortController();
      controller.current = abort;
      setDownloadError(null);
      dispatch({ type: "start", total: photos.length });
      rerun.current = (positions, options) =>
        runSessionBatch(
          positions.map((i) => photos[i]!),
          settings,
          browserBatchDeps(),
          options,
        );
      const outcome = await runSessionBatch(photos, settings, browserBatchDeps(), {
        signal: abort.signal,
        onProgress: (progress) => dispatch({ type: "progress", progress }),
        onItem: (item) => dispatch({ type: "item", item }),
      });
      controller.current = null;
      dispatch({ type: "finished", outcome });
    },
    [],
  );

  const retryFailed = useCallback(async () => {
    const previous = state.items;
    const positions = failedPositions(previous);
    if (positions.length === 0 || !rerun.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setDownloadError(null);
    dispatch({ type: "retry", total: positions.length });
    const outcome = await rerun.current(positions, {
      signal: abort.signal,
      takenNames: previous.flatMap((i) => (i.status === "saved" ? [i.fileName] : [])),
      onProgress: (progress) => dispatch({ type: "progress", progress }),
      onItem: (item) => dispatch({ type: "item", item }),
    });
    controller.current = null;
    // Photos not reached before a cancel are still listed as failed, so nothing is "remaining".
    dispatch({
      type: "finished",
      outcome: {
        items: mergeRetry(previous, positions, outcome.items),
        cancelled: false,
        remaining: 0,
      },
    });
  }, [state.items]);

  const cancel = useCallback(() => {
    controller.current?.abort();
    dispatch({ type: "cancelRequested" });
  }, []);

  const download = useCallback(async () => {
    setDownloadError(null);
    const entries = state.items.flatMap((item) =>
      item.status === "saved" ? [{ name: item.fileName, blob: item.blob }] : [],
    );
    try {
      const now = new Date();
      const zip = await buildZip(entries, now);
      const url = URL.createObjectURL(zip);
      const a = document.createElement("a");
      a.href = url;
      a.download = batchZipName(now);
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setDownloadError(
        "Pictoe couldn't make the zip. The photos may be too large for one zip; try a smaller batch or a smaller size.",
      );
    }
  }, [state.items]);

  return {
    state,
    plan,
    downloadError,
    addFiles,
    clearFiles,
    reset,
    start,
    startSession,
    cancel,
    download,
    retryFailed,
  };
}
