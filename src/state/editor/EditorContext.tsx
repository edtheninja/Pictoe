import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import {
  DEFAULT_EDIT_STATE,
  type AdjustmentKey,
  type CropRect,
  type EditState,
  type LocalAdjustments,
  type MaskLayer,
  type MaskOrigin,
  type MaskShape,
  type MaskStroke,
  type RasterMask,
  type ProcessingState,
  type SourceImage,
  type ToolId,
  type Viewport,
  type HealMode,
  type HealStroke,
} from "@/types/editor";
import {
  canRedoState,
  canUndoState,
  editorInitialState,
  editorReducer,
  type EditorState,
} from "./editorReducer";
import { saveActivePhoto, saveStoredAsset } from "@/engine/storage/library";
import { registerAsset } from "@/engine/image/overlayAssets";
import { newLayerId, putPicture } from "@/features/text/layers";
import { PictureError, preparePicture } from "@/features/text/picture";
import { idFor } from "@/state/library/photoIds";
import {
  usePhotoLibrary,
  type ExportablePhoto,
  type OpenPhotosResult,
  type PhotoSummary,
} from "@/state/library/usePhotoLibrary";
import {
  copyLook,
  isPlainLook,
  loadLook,
  pasteGroups,
  type PasteGroup,
  sameLook,
  saveLook,
  type CopiedLook,
} from "@/engine/image/editClipboard";

type EditorApi = {
  state: EditorState;
  canUndo: boolean;
  canRedo: boolean;
  isEdited: boolean;
  /** Every photo in the library, in order, and which one is open. One entry when only one is. */
  photos: readonly PhotoSummary[];
  /** A photo is on its way in; the one that was open stays on screen until it is ready. */
  switching: boolean;
  /**
   * Opens photos: into an empty editor the first one opens and the rest are kept; into a
   * library they are added and the open photo stays open. Says what, if anything, went wrong.
   */
  openPhotos: (files: readonly File[]) => Promise<OpenPhotosResult>;
  /** Saves the open photo's work and opens this one. Asking again before it opens replaces the request. */
  switchPhoto: (id: string) => void;
  /** Takes a photo out of the library for good. Removing the open photo opens its neighbour first. */
  removePhoto: (id: string) => void;
  /** Moves a photo to a place in the strip; gives its new place, or null if it didn't move. */
  reorderPhoto: (id: string, toIndex: number) => number | null;
  /** Moves a photo one place earlier or later; gives its new place, or null if it can't move. */
  movePhoto: (id: string, delta: -1 | 1) => number | null;
  /** Every photo with the edit and local areas it has now, for exporting them all. */
  exportablePhotos: () => ExportablePhoto[];
  /** Puts chosen groups of a look on other photos, saving each and counting what failed. */
  applyLookToPhotos: (
    ids: readonly string[],
    look: CopiedLook,
    groups: readonly PasteGroup[],
  ) => Promise<{ changed: number; unchanged: number; failed: string[] }>;
  undoLookBatch: (
    overwrite: boolean,
  ) => Promise<{ restored: number; changed: number; failed: string[] }>;
  /** How many photos the last batch could still put back. */
  lookBatchSize: number;
  /** What to tell the person about whether their photos are being kept; null when all is well. */
  storageNote: string | null;
  /** How much stored photo data there is, in bytes. */
  storageBytes: number;
  /** Closes everything and deletes every saved photo: back to the import screen. */
  closeImage: () => void;
  /** live drag: updates value without touching history */
  setAdjustment: (key: AdjustmentKey, value: number) => void;
  /** call on drag start to capture the pre-change snapshot */
  beginInteraction: () => void;
  /** call on drag end to record the snapshot in history */
  endInteraction: () => void;
  /** call to abandon a beginInteraction() without recording history */
  cancelInteraction: () => void;
  resetAdjustment: (key: AdjustmentKey) => void;
  resetAll: () => void;
  applyEdit: (edit: Partial<EditState>) => void;
  /** Like applyEdit but records no history; wrap a gesture in begin/endInteraction to record it as one step. */
  applyEditLive: (edit: Partial<EditState>) => void;
  setActiveOverlay: (id: string | null) => void;
  /** Adds or replaces the photo's logo or sticker. Gives what went wrong, or null. */
  addPicture: (file: File) => Promise<string | null>;
  applyAdjustments: (patch: Partial<Record<AdjustmentKey, number>>) => void;
  /** The look (adjustments and curves) last copied from a photo; kept when you open another. */
  copiedLook: CopiedLook | null;
  /** Copies this photo's look. Does nothing when there is nothing to copy. */
  copyEdits: () => void;
  /** Pastes the copied look onto this photo as one undo step. Crop, healing and local areas stay. */
  /** Replaces only the chosen groups with the copied look. */
  pasteEdits: (groups: readonly PasteGroup[]) => void;
  undo: () => void;
  redo: () => void;
  jumpToHistory: (index: number) => void;
  setViewport: (v: Partial<Viewport>) => void;
  setTool: (t: ToolId | null) => void;
  setProcessing: (p: ProcessingState) => void;
  setError: (e: string | null) => void;
  setShowOriginal: (v: boolean) => void;
  /** Local (masked) areas — outside undo/redo; deleting a layer is how you "undo" it. */
  /** No shape adds a brush area; a shape adds a linear or radial gradient area. */
  addMaskLayer: (shape?: MaskShape) => void;
  /** Adds a cut-out from a cloud job as a new area. It never changes the picture or any edit. */
  addCloudMaskLayer: (raster: RasterMask, origin: MaskOrigin) => void;
  duplicateMaskLayer: (id: string) => void;
  renameMaskLayer: (id: string, name: string) => void;
  setMaskLayerInverted: (id: string, inverted: boolean) => void;
  setMaskLayerVisible: (id: string, visible: boolean) => void;
  moveMaskLayer: (id: string, toIndex: number) => void;
  /** Live, like painting; bracket a drag with recordMaskHistory() so it is one undo step. */
  setMaskShape: (id: string, shape: MaskShape) => void;
  deleteMaskLayer: (id: string) => void;
  setActiveMaskLayer: (id: string | null) => void;
  setMaskMode: (mode: "paint" | "erase") => void;
  paintMaskStroke: (id: string, stroke: MaskStroke) => void;
  setMaskLayerAdjustment: (id: string, key: keyof LocalAdjustments, value: number) => void;
  recordMaskHistory: () => void;
  /** Puts a saved version back as one undoable step. */
  restoreVersion: (edit: EditState, maskLayers: MaskLayer[]) => void;
  /** Like recordMaskHistory, and returns a function that undoes the stroke without a trace. */
  startMaskStroke: () => () => void;
  setMaskBrushSize: (value: number) => void;
  setMaskBrushSoftness: (value: number) => void;
  /** Clone tool. addHealStroke is live; bracket a drag with beginInteraction/endInteraction. */
  addHealStroke: (stroke: HealStroke) => void;
  addHealStrokes: (strokes: HealStroke[]) => void;
  setHealBrushSize: (value: number) => void;
  setHealBrushSoftness: (value: number) => void;
  setHealMode: (mode: HealMode) => void;
  setHealSource: (source: { x: number; y: number } | null) => void;
  setHealOffset: (offset: { dx: number; dy: number } | null) => void;
};

const EditorContext = createContext<EditorApi | null>(null);

export function EditorProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(editorReducer, editorInitialState);
  const snapshotRef = useRef<EditState | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  // Lives above the photo, so it survives closing one photo and opening the next. Read from
  // storage after mount (not in the initial state) so the server and first client render agree.
  const [copiedLook, setCopiedLook] = useState<CopiedLook | null>(null);
  const copiedLookRef = useRef(copiedLook);
  copiedLookRef.current = copiedLook;
  useEffect(() => {
    setCopiedLook(loadLook());
  }, []);

  const beginInteraction = useCallback(() => {
    snapshotRef.current = stateRef.current.edit;
  }, []);

  const endInteraction = useCallback(() => {
    if (snapshotRef.current) {
      dispatch({ type: "commit", snapshot: snapshotRef.current });
      snapshotRef.current = null;
    }
  }, []);

  const cancelInteraction = useCallback(() => {
    if (snapshotRef.current) {
      dispatch({ type: "applyEdit", edit: snapshotRef.current, commit: false });
      snapshotRef.current = null;
    }
  }, []);

  const library = usePhotoLibrary({ state, stateRef, dispatch });
  const { isRemoved, reportSave } = library;

  // Autosave, debounced — avoids writing to IndexedDB on every slider frame.
  const saveTimeoutRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!state.source) return;

    if (saveTimeoutRef.current !== undefined) {
      window.clearTimeout(saveTimeoutRef.current);
    }

    saveTimeoutRef.current = window.setTimeout(() => {
      if (!state.source) return;
      // A photo that was just removed must not be written back by a save that was already waiting.
      if (isRemoved(idFor(state.source))) return;

      void saveActivePhoto(idFor(state.source), {
        imageBlob: state.source.blob,
        name: state.source.name,
        type: state.source.type,
        edit: state.edit,
        maskLayers: state.maskLayers,
        maskSpace: "source",
      }).then(reportSave);
    }, 800);

    return () => {
      if (saveTimeoutRef.current !== undefined) {
        window.clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [state.source, state.edit, state.maskLayers, isRemoved, reportSave]);

  const api = useMemo<EditorApi>(
    () => ({
      state,
      // One history for edits and areas alike: Undo means the same whichever tool is open.
      canUndo: canUndoState(state),
      canRedo: canRedoState(state),
      isEdited: JSON.stringify(state.edit) !== JSON.stringify(DEFAULT_EDIT_STATE),
      photos: library.photos,
      switching: library.switching,
      openPhotos: library.openPhotos,
      switchPhoto: library.switchPhoto,
      removePhoto: library.removePhoto,
      reorderPhoto: library.reorderPhoto,
      movePhoto: library.movePhoto,
      exportablePhotos: library.exportablePhotos,
      applyLookToPhotos: library.applyLookToPhotos,
      undoLookBatch: library.undoLookBatch,
      lookBatchSize: library.lookBatchSize,
      storageNote: library.storageNote,
      storageBytes: library.storageBytes,
      closeImage: library.closeAll,
      setAdjustment: (key, value) => dispatch({ type: "setAdjustment", key, value }),
      beginInteraction,
      endInteraction,
      cancelInteraction,
      resetAdjustment: (key) => dispatch({ type: "resetAdjustment", key }),
      resetAll: () => dispatch({ type: "resetAll" }),
      applyEdit: (edit) => dispatch({ type: "applyEdit", edit }),
      applyEditLive: (edit) => dispatch({ type: "applyEdit", edit, commit: false }),
      setActiveOverlay: (id) => dispatch({ type: "setActiveOverlay", id }),
      addPicture: async (file) => {
        const { source } = stateRef.current;
        if (!source) return null;
        try {
          const picture = await preparePicture(file);
          // Another photo may have been opened while this one was being read.
          if (stateRef.current.source !== source) return null;
          const assetId = newLayerId();
          registerAsset(assetId, picture.image);
          void saveStoredAsset(idFor(source), assetId, picture.blob).then((result) => {
            if (!result.ok) reportSave(result);
          });
          const next = putPicture(
            stateRef.current.edit.overlays,
            newLayerId(),
            assetId,
            picture.aspect,
          );
          dispatch({ type: "applyEdit", edit: { overlays: next.layers } });
          dispatch({ type: "setActiveOverlay", id: next.id });
          return null;
        } catch (error) {
          return error instanceof PictureError
            ? error.message
            : "Pictoe couldn't add that picture.";
        }
      },
      applyAdjustments: (patch) =>
        dispatch({
          type: "applyEdit",
          edit: {
            adjustments: { ...stateRef.current.edit.adjustments, ...patch },
          },
        }),
      copiedLook,
      copyEdits: () => {
        const look = copyLook(stateRef.current.edit);
        if (!stateRef.current.source || isPlainLook(look)) return;
        setCopiedLook(look);
        saveLook(look);
      },
      pasteEdits: (groups) => {
        const look = copiedLookRef.current;
        const { source, edit } = stateRef.current;
        // A paste that would change nothing records no history step.
        if (!look || !source) return;
        const next = pasteGroups(edit, look, groups);
        if (sameLook(copyLook(edit), next)) return;
        dispatch({ type: "applyEdit", edit: next });
      },
      undo: () => dispatch({ type: "undo" }),
      redo: () => dispatch({ type: "redo" }),
      jumpToHistory: (index) => dispatch({ type: "jumpTo", index }),
      setViewport: (viewport) => dispatch({ type: "setViewport", viewport }),
      setTool: (tool) => dispatch({ type: "setTool", tool }),
      setProcessing: (processing) => dispatch({ type: "setProcessing", processing }),
      setError: (error) => dispatch({ type: "setError", error }),
      setShowOriginal: (value) => dispatch({ type: "setShowOriginal", value }),
      addMaskLayer: (shape) =>
        dispatch(shape ? { type: "addMaskLayer", shape } : { type: "addMaskLayer" }),
      addCloudMaskLayer: (raster, origin) => dispatch({ type: "addMaskLayer", raster, origin }),
      duplicateMaskLayer: (id) => dispatch({ type: "duplicateMaskLayer", id }),
      renameMaskLayer: (id, name) => dispatch({ type: "renameMaskLayer", id, name }),
      setMaskLayerInverted: (id, inverted) =>
        dispatch({ type: "setMaskLayerInverted", id, inverted }),
      setMaskLayerVisible: (id, visible) => dispatch({ type: "setMaskLayerVisible", id, visible }),
      moveMaskLayer: (id, toIndex) => dispatch({ type: "moveMaskLayer", id, toIndex }),
      setMaskShape: (id, shape) => dispatch({ type: "setMaskShape", id, shape }),
      deleteMaskLayer: (id) => dispatch({ type: "deleteMaskLayer", id }),
      setActiveMaskLayer: (id) => dispatch({ type: "setActiveMaskLayer", id }),
      setMaskMode: (mode) => dispatch({ type: "setMaskMode", mode }),
      paintMaskStroke: (id, stroke) => dispatch({ type: "paintMaskStroke", id, stroke }),
      setMaskLayerAdjustment: (id, key, value) =>
        dispatch({ type: "setMaskLayerAdjustment", id, key, value }),
      recordMaskHistory: () => dispatch({ type: "recordMaskHistory" }),
      restoreVersion: (edit, maskLayers) => dispatch({ type: "restoreVersion", edit, maskLayers }),
      startMaskStroke: () => {
        const { maskLayers, past, future } = stateRef.current;
        dispatch({ type: "recordMaskHistory" });
        return () => dispatch({ type: "cancelMaskStroke", before: { maskLayers, past, future } });
      },
      setMaskBrushSize: (value) => dispatch({ type: "setMaskBrushSize", value }),
      setMaskBrushSoftness: (value) => dispatch({ type: "setMaskBrushSoftness", value }),
      addHealStroke: (stroke) => dispatch({ type: "addHealStroke", stroke }),
      addHealStrokes: (strokes) => dispatch({ type: "addHealStrokes", strokes }),
      setHealBrushSize: (value) => dispatch({ type: "setHealBrushSize", value }),
      setHealBrushSoftness: (value) => dispatch({ type: "setHealBrushSoftness", value }),
      setHealMode: (mode) => dispatch({ type: "setHealMode", mode }),
      setHealSource: (source) => dispatch({ type: "setHealSource", source }),
      setHealOffset: (offset) => dispatch({ type: "setHealOffset", offset }),
    }),
    [state, copiedLook, library, reportSave, beginInteraction, endInteraction, cancelInteraction],
  );

  return <EditorContext.Provider value={api}>{children}</EditorContext.Provider>;
}

export function useEditor() {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error("useEditor must be used inside EditorProvider");
  return ctx;
}

export type { CropRect };
