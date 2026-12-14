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
import { analyzeImage } from "@/engine/image/analyze";
import {
  clearLibraryStorage,
  loadActivePhoto,
  newPhotoId,
  saveActivePhoto,
} from "@/engine/storage/library";
import { normalizeSession } from "@/engine/storage/sessionSchema";
import { frameOf, migrateLegacyLayers } from "@/engine/image/maskSpace";
import {
  copyLook,
  isPlainLook,
  loadLook,
  pasteLook,
  sameLook,
  saveLook,
  type CopiedLook,
} from "@/engine/image/editClipboard";

type EditorApi = {
  state: EditorState;
  canUndo: boolean;
  canRedo: boolean;
  isEdited: boolean;
  setSource: (source: SourceImage) => void;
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
  applyAdjustments: (patch: Partial<Record<AdjustmentKey, number>>) => void;
  /** The look (adjustments and curves) last copied from a photo; kept when you open another. */
  copiedLook: CopiedLook | null;
  /** Copies this photo's look. Does nothing when there is nothing to copy. */
  copyEdits: () => void;
  /** Pastes the copied look onto this photo as one undo step. Crop, healing and local areas stay. */
  pasteEdits: () => void;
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

/**
 * Each open photo has a stable id, the key its saved record lives under. With one photo open this
 * is invisible; it is what lets the library hold many (docs/filmstrip-design.md).
 */
const photoIds = new WeakMap<SourceImage, string>();
function idFor(source: SourceImage): string {
  let id = photoIds.get(source);
  if (!id) {
    id = newPhotoId();
    photoIds.set(source, id);
  }
  return id;
}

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

  // Restore a saved session once, on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loaded = await loadActivePhoto();
      if (!loaded || cancelled) return;
      const saved = loaded.record;
      // Saves outlive the code that wrote them: fill in what older saves lack and repair what's
      // invalid, so the rest of the editor can rely on a complete, well-formed edit.
      const restored = normalizeSession(saved);
      if (!restored) return;
      const url = URL.createObjectURL(saved.imageBlob);
      try {
        const element = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error("restore failed"));
          img.src = url;
        });
        if (cancelled) return;
        const source: SourceImage = {
          element,
          width: element.naturalWidth,
          height: element.naturalHeight,
          name: saved.name,
          type: saved.type,
          blob: saved.imageBlob,
        };
        photoIds.set(source, loaded.id); // it keeps the id it was saved under
        dispatch({
          type: "restoreSession",
          source,
          analysis: analyzeImage(element),
          edit: restored.edit,
          maskLayers:
            restored.maskSpace === "source"
              ? restored.maskLayers
              : migrateLegacyLayers(
                  restored.maskLayers,
                  frameOf(source.width, source.height, restored.edit),
                ),
        });
      } catch (error) {
        // Corrupt/unreadable saved session — fall back to the empty state
        // rather than block the app, but say so: a restore that quietly fails is hard to find.
        console.warn("[pictoe] could not restore the saved session:", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Autosave, debounced — avoids writing to IndexedDB on every slider frame.
  const saveTimeoutRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!state.source) return;

    if (saveTimeoutRef.current !== undefined) {
      window.clearTimeout(saveTimeoutRef.current);
    }

    saveTimeoutRef.current = window.setTimeout(() => {
      if (!state.source) return;

      void saveActivePhoto(idFor(state.source), {
        imageBlob: state.source.blob,
        name: state.source.name,
        type: state.source.type,
        edit: state.edit,
        maskLayers: state.maskLayers,
        maskSpace: "source",
      });
    }, 800);

    return () => {
      if (saveTimeoutRef.current !== undefined) {
        window.clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [state.source, state.edit, state.maskLayers]);

  const api = useMemo<EditorApi>(
    () => ({
      state,
      // One history for edits and areas alike: Undo means the same whichever tool is open.
      canUndo: canUndoState(state),
      canRedo: canRedoState(state),
      isEdited: JSON.stringify(state.edit) !== JSON.stringify(DEFAULT_EDIT_STATE),
      setSource: (source) =>
        dispatch({ type: "setSource", source, analysis: analyzeImage(source.element) }),
      closeImage: () => {
        dispatch({ type: "closeImage" });
        void clearLibraryStorage();
      },
      setAdjustment: (key, value) => dispatch({ type: "setAdjustment", key, value }),
      beginInteraction,
      endInteraction,
      cancelInteraction,
      resetAdjustment: (key) => dispatch({ type: "resetAdjustment", key }),
      resetAll: () => dispatch({ type: "resetAll" }),
      applyEdit: (edit) => dispatch({ type: "applyEdit", edit }),
      applyEditLive: (edit) => dispatch({ type: "applyEdit", edit, commit: false }),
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
      pasteEdits: () => {
        const look = copiedLookRef.current;
        const { source, edit } = stateRef.current;
        // A paste that would change nothing records no history step.
        if (!look || !source || sameLook(copyLook(edit), look)) return;
        dispatch({ type: "applyEdit", edit: pasteLook(look) });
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
    [state, copiedLook, beginInteraction, endInteraction, cancelInteraction],
  );

  return <EditorContext.Provider value={api}>{children}</EditorContext.Provider>;
}

export function useEditor() {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error("useEditor must be used inside EditorProvider");
  return ctx;
}

export type { CropRect };
