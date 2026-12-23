/**
 * The list of photos and which one is open. Pure: no React, no storage, no decoding.
 *
 * The editor's own state still means "the photo that is open". This list sits above it and keeps
 * every photo's working state (its edit, its areas, its undo history) while it isn't the open one.
 * See docs/filmstrip-design.md, sections 4.2 and 4.3.
 */
import { DEFAULT_EDIT_STATE, type EditState, type MaskLayer } from "@/types/editor";
import type { HistorySnapshot } from "@/state/editor/editorReducer";

/** How many photos a library holds (decision D1 in the design). */
export const MAX_LIBRARY_PHOTOS = 50;

export type LibraryPhoto = {
  id: string;
  name: string;
  type: string;
  /** The original, as imported. */
  blob: Blob;
  edit: EditState;
  maskLayers: MaskLayer[];
  /** Undo history. Kept while the tab is open; not saved across reloads. */
  past: HistorySnapshot[];
  future: HistorySnapshot[];
  /** A small picture of the photo as edited, for the strip. */
  thumbnail: Blob | null;
  /** The edit differs from the default, or the photo has local areas. */
  edited: boolean;
};

export type LibraryState = {
  photos: LibraryPhoto[];
  activeId: string | null;
  /** A switch that has started but whose photo hasn't finished opening. Latest request wins. */
  pending: string | null;
};

export const initialLibraryState: LibraryState = { photos: [], activeId: null, pending: null };

export type NewPhoto = {
  id: string;
  name: string;
  type: string;
  blob: Blob;
  edit?: EditState;
  maskLayers?: MaskLayer[];
  thumbnail?: Blob | null;
};

export type LibraryAction =
  | { type: "add"; photos: readonly NewPhoto[] }
  | { type: "remove"; id: string }
  | { type: "switchStarted"; id: string }
  | { type: "switchFinished"; id: string }
  | { type: "switchFailed"; id: string }
  | { type: "reorder"; id: string; toIndex: number }
  | {
      type: "updateWorking";
      id: string;
      edit?: EditState;
      maskLayers?: MaskLayer[];
      past?: HistorySnapshot[];
      future?: HistorySnapshot[];
    }
  | { type: "setThumbnail"; id: string; thumbnail: Blob | null }
  | { type: "clear" };

/** JSON with object keys sorted, so two equal edits read the same however they were built. */
const stableJson = (value: unknown) =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
const DEFAULT_EDIT_JSON = stableJson(DEFAULT_EDIT_STATE);

/** The rule the editor uses for "is edited", plus local areas, which it counts separately. */
export function isEditedWorking(edit: EditState, maskLayers: readonly MaskLayer[]): boolean {
  return maskLayers.length > 0 || stableJson(edit) !== DEFAULT_EDIT_JSON;
}

export const activePhoto = (state: LibraryState): LibraryPhoto | null =>
  state.photos.find((p) => p.id === state.activeId) ?? null;

/** How many more photos fit. */
export const libraryRoom = (state: LibraryState): number =>
  Math.max(0, MAX_LIBRARY_PHOTOS - state.photos.length);

/** Where a photo is, 1-based, and out of how many, for "Opened beach.jpg, 2 of 5". */
export function positionOf(state: LibraryState, id: string): { index: number; of: number } | null {
  const at = state.photos.findIndex((p) => p.id === id);
  return at < 0 ? null : { index: at + 1, of: state.photos.length };
}

/**
 * The photo that becomes open when `id` is removed: the one that takes its place in the strip
 * (the next one), or the one before it if it was last, or none.
 */
export function neighbourAfterRemoval(photos: readonly LibraryPhoto[], id: string): string | null {
  const at = photos.findIndex((p) => p.id === id);
  if (at < 0) return null;
  return photos[at + 1]?.id ?? photos[at - 1]?.id ?? null;
}

/** A library entry made from a new photo: its edit is the default unless it comes with one. */
export function fromNew(photo: NewPhoto): LibraryPhoto {
  const edit = photo.edit ?? DEFAULT_EDIT_STATE;
  const maskLayers = photo.maskLayers ?? [];
  return {
    id: photo.id,
    name: photo.name,
    type: photo.type,
    blob: photo.blob,
    edit,
    maskLayers,
    past: [],
    future: [],
    thumbnail: photo.thumbnail ?? null,
    edited: isEditedWorking(edit, maskLayers),
  };
}

const mapPhoto = (state: LibraryState, id: string, change: (p: LibraryPhoto) => LibraryPhoto) =>
  state.photos.some((p) => p.id === id)
    ? { ...state, photos: state.photos.map((p) => (p.id === id ? change(p) : p)) }
    : state;

export function libraryReducer(state: LibraryState, action: LibraryAction): LibraryState {
  switch (action.type) {
    case "add": {
      const have = new Set(state.photos.map((p) => p.id));
      const added: LibraryPhoto[] = [];
      for (const photo of action.photos) {
        if (state.photos.length + added.length >= MAX_LIBRARY_PHOTOS) break;
        if (have.has(photo.id)) continue;
        have.add(photo.id);
        added.push(fromNew(photo));
      }
      if (added.length === 0) return state;
      return {
        ...state,
        photos: [...state.photos, ...added],
        // The first photo in an empty library is the one that is open.
        activeId: state.activeId ?? added[0]!.id,
      };
    }

    case "remove": {
      if (!state.photos.some((p) => p.id === action.id)) return state;
      const wasActive = state.activeId === action.id;
      return {
        photos: state.photos.filter((p) => p.id !== action.id),
        // The caller opens whichever photo this names; until it has, the editor shows the old one.
        activeId: wasActive ? neighbourAfterRemoval(state.photos, action.id) : state.activeId,
        pending: state.pending === action.id ? null : state.pending,
      };
    }

    case "switchStarted": {
      if (!state.photos.some((p) => p.id === action.id)) return state;
      // Asking for the photo that is already open cancels a switch that was on its way elsewhere.
      if (action.id === state.activeId) {
        return state.pending === null ? state : { ...state, pending: null };
      }
      return state.pending === action.id ? state : { ...state, pending: action.id };
    }

    case "switchFinished":
      // Only the latest request counts: an older photo finishing late must not take over.
      return state.pending === action.id ? { ...state, activeId: action.id, pending: null } : state;

    case "switchFailed":
      return state.pending === action.id ? { ...state, pending: null } : state;

    case "reorder": {
      const from = state.photos.findIndex((p) => p.id === action.id);
      if (from < 0) return state;
      const to = Math.min(Math.max(action.toIndex, 0), state.photos.length - 1);
      if (to === from) return state;
      const photos = [...state.photos];
      const [moved] = photos.splice(from, 1);
      photos.splice(to, 0, moved!);
      return { ...state, photos };
    }

    case "updateWorking":
      return mapPhoto(state, action.id, (p) => {
        const edit = action.edit ?? p.edit;
        const maskLayers = action.maskLayers ?? p.maskLayers;
        return {
          ...p,
          edit,
          maskLayers,
          past: action.past ?? p.past,
          future: action.future ?? p.future,
          edited: isEditedWorking(edit, maskLayers),
        };
      });

    case "setThumbnail":
      return mapPhoto(state, action.id, (p) => ({ ...p, thumbnail: action.thumbnail }));

    case "clear":
      return state.photos.length === 0 && state.activeId === null && state.pending === null
        ? state
        : initialLibraryState;
  }
}
