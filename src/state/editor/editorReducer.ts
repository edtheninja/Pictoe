/**
 * Pure state transitions for the editor: the edit state, undo/redo history, jumpTo and local
 * areas. No React and no DOM, so it can be tested directly. EditorContext wires it into React.
 *
 * There is ONE history. An entry is a snapshot of the main edit and the local areas together, so
 * Undo, Redo and the History panel mean the same thing whichever tool is open. Entries share what
 * did not change (an edit that doesn't touch the areas keeps the same layers array), so they are
 * cheap; that is why the areas can live in the same history (see scripts/measure-history.ts).
 */
import {
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CROP,
  DEFAULT_EDIT_STATE,
  DEFAULT_LOCAL_ADJUSTMENTS,
  DEFAULT_HEAL_MODE,
  identityCurves,
  type AdjustmentKey,
  type EditState,
  type HealMode,
  type HealStroke,
  type ImageAnalysis,
  type LocalAdjustments,
  type MaskLayer,
  type MaskShape,
  type MaskStroke,
  type ProcessingState,
  type SourceImage,
  type ToolId,
  type Viewport,
  type MaskOrigin,
  type RasterMask,
} from "@/types/editor";
import { sanitizeRaster } from "@/engine/image/maskRaster";
import { sanitizeShape } from "@/engine/image/maskShapes";

type State = {
  source: SourceImage | null;
  /** The text layer being edited. Not part of the edit or of history. */
  activeOverlayId: string | null;
  edit: EditState;
  /** Everything Undo can return to, oldest first. */
  past: Snapshot[];
  /** Everything Redo can return to, nearest first. */
  future: Snapshot[];
  viewport: Viewport;
  activeTool: ToolId | null;
  processing: ProcessingState;
  error: string | null;
  showOriginal: boolean;
  analysis: ImageAnalysis | null;
  maskLayers: MaskLayer[];
  activeMaskLayerId: string | null;
  maskMode: "paint" | "erase";
  maskBrushSize: number;
  maskBrushSoftness: number;
  healBrushSize: number;
  healBrushSoftness: number;
  /** Whether new strokes copy as they are (clone) or blend into their surroundings (heal). */
  healMode: HealMode;
  /** Where the clone tool copies from, as 0–1 across the source image. Null until chosen. */
  healSource: { x: number; y: number } | null;
  /** Fixed once painting starts so later strokes keep the same relationship to the source. */
  healOffset: { dx: number; dy: number } | null;
};

/** One moment of the work: the main edit and the local areas, saved together. */
type Snapshot = {
  edit: EditState;
  maskLayers: MaskLayer[];
  activeMaskLayerId: string | null;
};

const initialState: State = {
  source: null,
  edit: DEFAULT_EDIT_STATE,
  past: [],
  future: [],
  viewport: { zoom: 1, panX: 0, panY: 0 },
  activeTool: "adjust",
  processing: "idle",
  error: null,
  showOriginal: false,
  analysis: null,
  maskLayers: [],
  activeMaskLayerId: null,
  maskMode: "paint",
  maskBrushSize: 60,
  maskBrushSoftness: 30,
  healBrushSize: 40,
  healBrushSoftness: 30,
  healMode: DEFAULT_HEAL_MODE,
  healSource: null,
  healOffset: null,
  activeOverlayId: null,
};

type Action =
  | { type: "setSource"; source: SourceImage; analysis: ImageAnalysis }
  | {
      type: "restoreSession";
      source: SourceImage;
      analysis: ImageAnalysis;
      edit: EditState;
      maskLayers?: MaskLayer[];
      /** Undo history to bring back, for a photo that was open before and is open again. */
      past?: Snapshot[];
      future?: Snapshot[];
    }
  | { type: "closeImage" }
  | { type: "setAdjustment"; key: AdjustmentKey; value: number }
  | { type: "commit"; snapshot: EditState }
  | { type: "applyEdit"; edit: Partial<EditState>; commit?: boolean }
  | { type: "resetAdjustment"; key: AdjustmentKey }
  | { type: "resetAll" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "jumpTo"; index: number }
  | { type: "setViewport"; viewport: Partial<Viewport> }
  | { type: "setTool"; tool: ToolId | null }
  | { type: "setProcessing"; processing: ProcessingState }
  | { type: "setError"; error: string | null }
  | { type: "setShowOriginal"; value: boolean }
  | { type: "addMaskLayer"; shape?: MaskShape; raster?: RasterMask; origin?: MaskOrigin }
  | { type: "duplicateMaskLayer"; id: string }
  | { type: "renameMaskLayer"; id: string; name: string }
  | { type: "setMaskLayerInverted"; id: string; inverted: boolean }
  | { type: "setMaskLayerVisible"; id: string; visible: boolean }
  | { type: "moveMaskLayer"; id: string; toIndex: number }
  | { type: "setMaskShape"; id: string; shape: MaskShape }
  | { type: "deleteMaskLayer"; id: string }
  | { type: "setActiveMaskLayer"; id: string | null }
  | { type: "setMaskMode"; mode: "paint" | "erase" }
  | { type: "paintMaskStroke"; id: string; stroke: MaskStroke }
  | { type: "setMaskLayerAdjustment"; id: string; key: keyof LocalAdjustments; value: number }
  | { type: "recordMaskHistory" }
  | { type: "restoreVersion"; edit: EditState; maskLayers: MaskLayer[] }
  // Puts back what was there before a brush stroke that turned out to be the start of a pinch.
  | { type: "cancelMaskStroke"; before: Pick<State, "maskLayers" | "past" | "future"> }
  | { type: "setMaskBrushSize"; value: number }
  | { type: "setMaskBrushSoftness"; value: number }
  | { type: "addHealStroke"; stroke: HealStroke }
  | { type: "addHealStrokes"; strokes: HealStroke[] }
  | { type: "setHealBrushSize"; value: number }
  | { type: "setHealBrushSoftness"; value: number }
  | { type: "setHealMode"; mode: HealMode }
  | { type: "setHealSource"; source: { x: number; y: number } | null }
  | { type: "setHealOffset"; offset: { dx: number; dy: number } | null }
  | { type: "setActiveOverlay"; id: string | null };

/** In total, across edits and areas. Entries are cheap (they share unchanged data), so this is generous. */
const HISTORY_LIMIT = 100;
const MAX_MASK_NAME_LENGTH = 60;

function snapshotOf(state: State, edit: EditState = state.edit): Snapshot {
  return { edit, maskLayers: state.maskLayers, activeMaskLayerId: state.activeMaskLayerId };
}

/**
 * Whether two moments have the same work in them: the same edit and the same areas. Compared by
 * reference, on purpose: entries share what did not change, so this is exact and free, while
 * comparing contents (JSON.stringify) would cost about 30 ms once a layer has 24,000 brush dabs.
 * Which area is selected doesn't count: selecting is not work.
 */
function sameWork(a: Snapshot, b: Snapshot): boolean {
  return a.edit === b.edit && a.maskLayers === b.maskLayers;
}

/**
 * Records the moment before a change (the edit, or the areas, or both). Recording the same moment
 * twice, such as a brush gesture that painted nothing followed by another, adds nothing.
 */
function pushHistory(state: State, edit: EditState = state.edit): Pick<State, "past" | "future"> {
  const snapshot = snapshotOf(state, edit);
  const last = state.past[state.past.length - 1];
  if (last && sameWork(last, snapshot)) return { past: state.past, future: [] };
  return { past: [...state.past, snapshot].slice(-HISTORY_LIMIT), future: [] };
}

function restore(to: Snapshot): Pick<State, "edit" | "maskLayers" | "activeMaskLayerId"> {
  return { edit: to.edit, maskLayers: to.maskLayers, activeMaskLayerId: to.activeMaskLayerId };
}

type Present = Pick<State, "edit" | "maskLayers" | "activeMaskLayerId">;

/** Whether Undo would change anything. Entries equal to the present are skipped by undo. */
export function canUndoState(state: Present & Pick<State, "past">): boolean {
  const current = snapshotOf(state as State);
  return state.past.some((entry) => !sameWork(entry, current));
}

export function canRedoState(state: Present & Pick<State, "future">): boolean {
  const current = snapshotOf(state as State);
  return state.future.some((entry) => !sameWork(entry, current));
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "setSource":
      return {
        ...initialState,
        source: action.source,
        analysis: action.analysis,
        activeTool: "adjust",
      };
    case "restoreSession":
      return {
        ...initialState,
        source: action.source,
        analysis: action.analysis,
        edit: action.edit,
        maskLayers: action.maskLayers ?? [],
        activeMaskLayerId: action.maskLayers?.[0]?.id ?? null,
        past: action.past ?? [],
        future: action.future ?? [],
        activeTool: "adjust",
      };
    case "closeImage":
      return { ...initialState };
    case "setAdjustment":
      return {
        ...state,
        edit: {
          ...state.edit,
          adjustments: { ...state.edit.adjustments, [action.key]: action.value },
        },
      };
    case "commit":
      // Only record if something actually changed.
      if (JSON.stringify(action.snapshot) === JSON.stringify(state.edit)) return state;
      return { ...state, ...pushHistory(state, action.snapshot) };
    case "applyEdit": {
      const next = { ...state.edit, ...action.edit };
      if (action.commit === false) return { ...state, edit: next };
      return { ...state, edit: next, ...pushHistory(state, state.edit) };
    }
    case "resetAdjustment":
      return {
        ...state,
        edit: {
          ...state.edit,
          adjustments: {
            ...state.edit.adjustments,
            [action.key]: DEFAULT_ADJUSTMENTS[action.key],
          },
        },
        ...pushHistory(state, state.edit),
      };
    case "resetAll":
      return {
        ...state,
        edit: {
          adjustments: { ...DEFAULT_ADJUSTMENTS },
          crop: { ...DEFAULT_CROP },
          rotation: 0,
          flipH: false,
          straighten: 0,
          perspectiveV: 0,
          perspectiveH: 0,
          healStrokes: [],
          curves: identityCurves(),
          overlays: [],
        },
        ...pushHistory(state, state.edit),
      };
    case "undo": {
      const current = snapshotOf(state);
      // Entries that equal the present (a gesture that changed nothing) would make Undo look broken.
      let past = state.past;
      while (past.length && sameWork(past[past.length - 1]!, current)) past = past.slice(0, -1);
      if (!past.length) return past.length === state.past.length ? state : { ...state, past };
      const previous = past[past.length - 1]!;
      return {
        ...state,
        ...restore(previous),
        past: past.slice(0, -1),
        future: [current, ...state.future].slice(0, HISTORY_LIMIT),
      };
    }
    case "redo": {
      const current = snapshotOf(state);
      let future = state.future;
      while (future.length && sameWork(future[0]!, current)) future = future.slice(1);
      if (!future.length)
        return future.length === state.future.length ? state : { ...state, future };
      const next = future[0]!;
      return {
        ...state,
        ...restore(next),
        past: [...state.past, current].slice(-HISTORY_LIMIT),
        future: future.slice(1),
      };
    }
    case "jumpTo": {
      const timeline = [...state.past, snapshotOf(state), ...state.future];
      const clamped = Math.max(0, Math.min(action.index, timeline.length - 1));
      if (clamped === state.past.length) return state;
      return {
        ...state,
        ...restore(timeline[clamped]!),
        past: timeline.slice(0, clamped),
        future: timeline.slice(clamped + 1),
      };
    }
    case "setViewport":
      return { ...state, viewport: { ...state.viewport, ...action.viewport } };
    case "setTool":
      return { ...state, activeTool: state.activeTool === action.tool ? null : action.tool };
    case "setProcessing":
      return { ...state, processing: action.processing };
    case "setError":
      return { ...state, error: action.error };
    case "setShowOriginal":
      return { ...state, showOriginal: action.value };
    case "cancelMaskStroke":
      return { ...state, ...action.before };

    case "restoreVersion":
      return {
        ...state,
        ...pushHistory(state),
        edit: action.edit,
        maskLayers: action.maskLayers,
        activeMaskLayerId: null,
      };

    case "recordMaskHistory":
      return { ...state, ...pushHistory(state) };

    case "setMaskBrushSize":
      return { ...state, maskBrushSize: action.value };

    case "setMaskBrushSoftness":
      return { ...state, maskBrushSoftness: action.value };
    // Live, like painting a mask stroke: no history entry per dab. The overlay brackets a whole
    // drag with beginInteraction/endInteraction so it becomes one undo step.
    case "addHealStroke":
      return {
        ...state,
        edit: { ...state.edit, healStrokes: [...state.edit.healStrokes, action.stroke] },
      };
    // Several dabs from one pointer report (a quick swipe): one state change, not one each.
    case "addHealStrokes":
      return action.strokes.length === 0
        ? state
        : {
            ...state,
            edit: {
              ...state.edit,
              healStrokes: [...state.edit.healStrokes, ...action.strokes],
            },
          };
    case "setHealBrushSize":
      return { ...state, healBrushSize: action.value };
    case "setHealBrushSoftness":
      return { ...state, healBrushSoftness: action.value };
    case "setHealMode":
      return state.healMode === action.mode ? state : { ...state, healMode: action.mode };
    // Choosing a new source starts over, so the old offset no longer applies.
    case "setHealSource":
      return { ...state, healSource: action.source, healOffset: null };
    case "setActiveOverlay":
      return { ...state, activeOverlayId: action.id };
    case "setHealOffset":
      return { ...state, healOffset: action.offset };

    case "addMaskLayer": {
      const id = crypto.randomUUID();
      // An unusable shape (not a number, two coincident points) is refused rather than turned
      // into a brush layer the caller did not ask for. So is a damaged bitmap mask, and a
      // request for both kinds at once (a layer is one kind of mask).
      const shape = action.shape ? sanitizeShape(action.shape) : undefined;
      if (action.shape && !shape) return state;
      const raster = action.raster ? sanitizeRaster(action.raster) : undefined;
      if (action.raster && !raster) return state;
      if (shape && raster) return state;
      const label = raster
        ? "Cutout"
        : !shape
          ? "Area"
          : { linear: "Gradient", radial: "Radial", luminance: "Brightness", color: "Colour" }[
              shape.kind
            ];
      const name = `${label} ${state.maskLayers.length + 1}`;

      return {
        ...state,
        ...pushHistory(state),
        maskLayers: [
          ...state.maskLayers,
          {
            id,
            name,
            strokes: [],
            adjustments: { ...DEFAULT_LOCAL_ADJUSTMENTS },
            ...(shape ? { shape } : {}),
            ...(raster ? { raster } : {}),
            ...(action.origin ? { origin: { ...action.origin } } : {}),
          },
        ],
        activeMaskLayerId: id,
      };
    }

    // The copy goes straight after the original (so it renders on top of it) and becomes the
    // active layer. Strokes are immutable, so the copy can share them.
    case "duplicateMaskLayer": {
      const index = state.maskLayers.findIndex((l) => l.id === action.id);
      if (index === -1) return state;
      const original = state.maskLayers[index]!;
      const copy: MaskLayer = {
        ...original,
        id: crypto.randomUUID(),
        name: `${original.name} copy`.slice(0, MAX_MASK_NAME_LENGTH),
        strokes: [...original.strokes],
        adjustments: { ...original.adjustments },
        ...(original.shape ? { shape: { ...original.shape } } : {}),
      };

      return {
        ...state,
        ...pushHistory(state),
        maskLayers: [
          ...state.maskLayers.slice(0, index + 1),
          copy,
          ...state.maskLayers.slice(index + 1),
        ],
        activeMaskLayerId: copy.id,
      };
    }

    case "renameMaskLayer": {
      const name = action.name.trim().slice(0, MAX_MASK_NAME_LENGTH);
      const layer = state.maskLayers.find((l) => l.id === action.id);
      if (!layer || name === "" || name === layer.name) return state;
      return {
        ...state,
        ...pushHistory(state),
        maskLayers: state.maskLayers.map((l) => (l.id === action.id ? { ...l, name } : l)),
      };
    }

    // `invert` and `visible` are only stored when they differ from the default, so setting
    // the default again removes the key instead of writing `false` / `true`.
    case "setMaskLayerInverted": {
      const layer = state.maskLayers.find((l) => l.id === action.id);
      if (!layer || (layer.invert === true) === action.inverted) return state;
      return {
        ...state,
        ...pushHistory(state),
        maskLayers: state.maskLayers.map((l) => {
          if (l.id !== action.id) return l;
          const { invert: _drop, ...rest } = l;
          return action.inverted ? { ...rest, invert: true } : rest;
        }),
      };
    }

    case "setMaskLayerVisible": {
      const layer = state.maskLayers.find((l) => l.id === action.id);
      if (!layer || (layer.visible !== false) === action.visible) return state;
      return {
        ...state,
        ...pushHistory(state),
        maskLayers: state.maskLayers.map((l) => {
          if (l.id !== action.id) return l;
          const { visible: _drop, ...rest } = l;
          return action.visible ? rest : { ...rest, visible: false };
        }),
      };
    }

    // Array order is render order: index 0 is rendered first, the last layer on top.
    case "moveMaskLayer": {
      const from = state.maskLayers.findIndex((l) => l.id === action.id);
      if (from === -1 || !Number.isFinite(action.toIndex)) return state;
      const to = Math.min(state.maskLayers.length - 1, Math.max(0, Math.trunc(action.toIndex)));
      if (to === from) return state;
      const layers = [...state.maskLayers];
      const [moved] = layers.splice(from, 1);
      layers.splice(to, 0, moved!);
      return { ...state, ...pushHistory(state), maskLayers: layers };
    }

    // Live, like painting a stroke: no history entry per pointer move. The overlay brackets a
    // whole drag with recordMaskHistory. Only a gradient layer of the same kind can be reshaped.
    case "setMaskShape": {
      const layer = state.maskLayers.find((l) => l.id === action.id);
      const shape = sanitizeShape(action.shape);
      if (!layer?.shape || !shape || layer.shape.kind !== shape.kind) return state;
      return {
        ...state,
        maskLayers: state.maskLayers.map((l) => (l.id === action.id ? { ...l, shape } : l)),
      };
    }

    case "deleteMaskLayer": {
      if (!state.maskLayers.some((layer) => layer.id === action.id)) {
        return state;
      }

      return {
        ...state,
        ...pushHistory(state),
        maskLayers: state.maskLayers.filter((layer) => layer.id !== action.id),
        activeMaskLayerId: state.activeMaskLayerId === action.id ? null : state.activeMaskLayerId,
      };
    }
    case "setActiveMaskLayer":
      return { ...state, activeMaskLayerId: action.id };
    case "setMaskMode":
      return { ...state, maskMode: action.mode };
    case "paintMaskStroke":
      return {
        ...state,
        // Gradient and bitmap layers have no strokes; painting on one does nothing.
        maskLayers: state.maskLayers.map((l) =>
          l.id === action.id && !l.shape && !l.raster
            ? { ...l, strokes: [...l.strokes, action.stroke] }
            : l,
        ),
      };
    case "setMaskLayerAdjustment":
      return {
        ...state,
        maskLayers: state.maskLayers.map((l) =>
          l.id === action.id
            ? { ...l, adjustments: { ...l.adjustments, [action.key]: action.value } }
            : l,
        ),
      };
    default:
      return state;
  }
}

export { reducer as editorReducer, initialState as editorInitialState };
export type { State as EditorState, Action as EditorAction, Snapshot as HistorySnapshot };
