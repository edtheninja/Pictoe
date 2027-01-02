/**
 * Ties the list of photos (libraryReducer) to the editor, which still means "the photo that is
 * open". Adding, switching, removing and putting everything back after a reload all live here.
 * See docs/filmstrip-design.md, sections 4.1 to 4.4.
 *
 * Only one photo is ever decoded and open. Every other photo is a Blob in the library (and in
 * storage); switching swaps which one the editor holds.
 */
import { openPictures } from "@/features/text/loadPictures";
import { editWithLook, loadBatch, planUndo, saveBatch, type BatchRecord } from "./batchApply";
import type { CopiedLook, PasteGroup } from "@/engine/image/editClipboard";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
} from "react";
import type { EditorAction, EditorState, HistorySnapshot } from "@/state/editor/editorReducer";
import {
  DEFAULT_EDIT_STATE,
  type EditState,
  type ImageAnalysis,
  type MaskLayer,
  type SourceImage,
} from "@/types/editor";
import { analyzeImage } from "@/engine/image/analyze";
import { ImageLoadError, loadImageFile } from "@/engine/image/load";
import { thumbnailFromBlob, thumbnailFromElement } from "@/engine/image/thumbnail";
import { frameOf, migrateLegacyLayers } from "@/engine/image/maskSpace";
import {
  clearLibraryStorage,
  loadLibraryPhotos,
  removeStoredPhoto,
  saveActivePhoto,
  saveAddedPhotos,
  saveLibraryIndex,
  saveLibraryThumbnail,
  saveStoredEdit,
  type LibraryRecord,
  type SaveResult,
  type SavedSession,
} from "@/engine/storage/library";
import { readEstimate, requestPersistence } from "@/engine/storage/persistence";
import { normalizeSession } from "@/engine/storage/sessionSchema";
import { describeAddProblems as addProblemsFor } from "./addProblems";
import {
  fromNew,
  initialLibraryState,
  isEditedWorking,
  libraryReducer,
  libraryRoom,
  MAX_LIBRARY_PHOTOS,
  neighbourAfterRemoval,
  type LibraryAction,
  type LibraryPhoto,
  type LibraryState,
  type NewPhoto,
} from "./libraryReducer";
import { idFor, rememberId } from "./photoIds";
import { createPhotoSwitcher } from "./photoSwitch";
import {
  afterRoomCheck,
  afterSave,
  INITIAL_STORAGE_STATUS,
  isNearlyFull,
  storageNote,
  type StorageStatus,
} from "./storageStatus";
import { nextMissingThumbnail } from "./thumbnailQueue";

/** What the rest of the app needs to know about each photo. */
export type PhotoSummary = {
  id: string;
  name: string;
  /** The edit differs from the default, or the photo has local areas. */
  edited: boolean;
  /** This is the photo that is open. */
  active: boolean;
  /** A small picture of the photo as edited, once there is one. */
  thumbnail: Blob | null;
};

/** A photo with the edit and local areas it has now, for exporting. */
export type ExportablePhoto = {
  id: string;
  name: string;
  type: string;
  blob: Blob;
  edit: EditState;
  maskLayers: MaskLayer[];
};

export type OpenPhotosResult = {
  /** How many of the chosen photos were added. */
  added: number;
  /** Something to tell the person when not every photo was added; null when all were. */
  problem: string | null;
};

/** A photo decoded and ready to hand to the editor. */
type Opened = {
  source: SourceImage;
  analysis: ImageAnalysis;
  url: string;
  edit: EditState;
  maskLayers: MaskLayer[];
  past: HistorySnapshot[];
  future: HistorySnapshot[];
};

/** How long an old photo's address is kept after a switch, so nothing still drawing it breaks. */
const RELEASE_AFTER_MS = 1000;

/** How long an edit has to stand still before the open photo's thumbnail is redrawn. */
const THUMBNAIL_DELAY_MS = 1000;

function decodeBlob(blob: Blob): Promise<{ element: HTMLImageElement; url: string }> {
  const url = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ element: img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("the photo could not be decoded"));
    };
    img.src = url;
  });
}

function releaseLater(source: SourceImage | null | undefined) {
  const src = source?.element.src;
  if (src && src.startsWith("blob:")) {
    window.setTimeout(() => URL.revokeObjectURL(src), RELEASE_AFTER_MS);
  }
}

/** What is saved for a photo: the original and its work. */
function sessionOf(
  state: Pick<EditorState, "source" | "edit" | "maskLayers">,
): SavedSession | null {
  if (!state.source) return null;
  return {
    imageBlob: state.source.blob,
    name: state.source.name,
    type: state.source.type,
    edit: state.edit,
    maskLayers: state.maskLayers,
    maskSpace: "source",
  };
}

type Args = {
  state: EditorState;
  stateRef: MutableRefObject<EditorState>;
  dispatch: Dispatch<EditorAction>;
};

export function usePhotoLibrary({ state, stateRef, dispatch }: Args) {
  const [library, libraryDispatch] = useReducer(libraryReducer, initialLibraryState);
  const libraryRef = useRef<LibraryState>(library);
  libraryRef.current = library;

  /** Applies an action to the library and keeps the ref in step at once, not after the next render. */
  const act = useCallback((action: LibraryAction): LibraryState => {
    const next = libraryReducer(libraryRef.current, action);
    libraryRef.current = next;
    libraryDispatch(action);
    return next;
  }, []);

  const [storage, setStorage] = useState<StorageStatus>(INITIAL_STORAGE_STATUS);
  const storageRef = useRef(storage);
  storageRef.current = storage;
  /** The result of saving a photo itself: a failure raises the note, a success lowers it. */
  const trackRecord = useCallback(
    (result: SaveResult) => setStorage((s) => afterSave(s, result, true)),
    [],
  );
  /** The result of a small write (the index, a thumbnail): a failure raises the note, nothing lowers it. */
  const trackOther = useCallback(
    (result: SaveResult) => setStorage((s) => afterSave(s, result, false)),
    [],
  );

  /** Photos taken out of the library, so a late autosave can't bring one back. */
  const removedIds = useRef(new Set<string>());
  /** Photos whose areas were saved relative to the visible frame (very old saves); fixed on opening. */
  const legacyMaskIds = useRef(new Set<string>());

  /**
   * The edit each photo's thumbnail was made from. A thumbnail is made again only when the photo's
   * edit is no longer that one, so opening a photo never makes one for nothing.
   */
  const thumbEdits = useRef(new Map<string, EditState>());

  /** Puts a thumbnail on a photo and saves it, unless the photo has been taken out meanwhile. */
  const attachThumbnail = useCallback(
    (id: string, thumbnail: Blob) => {
      if (removedIds.current.has(id) || !libraryRef.current.photos.some((p) => p.id === id)) return;
      act({ type: "setThumbnail", id, thumbnail });
      void saveLibraryThumbnail(id, thumbnail).then(trackOther);
    },
    [act, trackOther],
  );

  const openEntry = useCallback(async (entry: LibraryPhoto): Promise<Opened> => {
    const { element, url } = await decodeBlob(entry.blob);
    try {
      // Before the photo is shown, so its first render already has them.
      await openPictures(entry.id, [
        entry.edit,
        ...[...entry.past, ...entry.future].map((s) => s.edit),
      ]);
      const source: SourceImage = {
        element,
        width: element.naturalWidth,
        height: element.naturalHeight,
        name: entry.name,
        type: entry.type,
        blob: entry.blob,
      };
      rememberId(source, entry.id);
      return {
        source,
        analysis: analyzeImage(element),
        url,
        edit: entry.edit,
        maskLayers: legacyMaskIds.current.has(entry.id)
          ? migrateLegacyLayers(entry.maskLayers, frameOf(source.width, source.height, entry.edit))
          : entry.maskLayers,
        past: entry.past,
        future: entry.future,
      };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }, []);

  const showOpened = useCallback(
    (opened: Opened) => {
      dispatch({
        type: "restoreSession",
        source: opened.source,
        analysis: opened.analysis,
        edit: opened.edit,
        maskLayers: opened.maskLayers,
        past: opened.past,
        future: opened.future,
      });
    },
    [dispatch],
  );

  // -------------------------------------------------------------------------------------------
  // Switching

  const switcher = useMemo(
    () =>
      createPhotoSwitcher<Opened>({
        started: (id) => act({ type: "switchStarted", id }),
        flush: async () => {
          const session = sessionOf(stateRef.current);
          if (session) trackRecord(await saveActivePhoto(idFor(stateRef.current.source!), session));
        },
        open: async (id) => {
          const entry = libraryRef.current.photos.find((p) => p.id === id);
          if (!entry) throw new Error("that photo is no longer in the library");
          return openEntry(entry);
        },
        apply: (id, opened) => {
          if (!libraryRef.current.photos.some((p) => p.id === id)) {
            URL.revokeObjectURL(opened.url); // it was removed while it was opening
            return;
          }
          // Taken now, not when the switch began: work done while the photo was opening counts.
          const leaving = stateRef.current;
          if (leaving.source) {
            const leavingId = idFor(leaving.source);
            act({
              type: "updateWorking",
              id: leavingId,
              edit: leaving.edit,
              maskLayers: leaving.maskLayers,
              past: leaving.past,
              future: leaving.future,
            });
            const session = sessionOf(leaving);
            if (session) void saveActivePhoto(leavingId, session).then(trackRecord);
            // Its thumbnail shows the edit as it was left. The photo is read before this returns,
            // so letting it go below is safe.
            thumbEdits.current.set(leavingId, leaving.edit);
            void thumbnailFromElement(
              leaving.source.element,
              leaving.source.width,
              leaving.source.height,
              leaving.edit,
            ).then((thumbnail) => thumbnail && attachThumbnail(leavingId, thumbnail));
          }
          showOpened(opened);
          const next = act({ type: "switchFinished", id });
          void saveLibraryIndex(
            next.photos.map((p) => p.id),
            next.activeId,
          ).then(trackOther);
          releaseLater(leaving.source);
        },
        discard: (opened) => URL.revokeObjectURL(opened.url),
        failed: (id, error) => {
          console.warn("[pictoe] could not open the photo:", error);
          const name = libraryRef.current.photos.find((p) => p.id === id)?.name;
          act({ type: "switchFailed", id });
          dispatch({
            type: "setError",
            error: `Pictoe couldn't open ${name ?? "this photo"}. It is still in your photos; the one you had open is unchanged.`,
          });
        },
      }),
    [act, attachThumbnail, dispatch, openEntry, showOpened, stateRef, trackOther, trackRecord],
  );

  const switchPhoto = useCallback(
    (id: string) => {
      const lib = libraryRef.current;
      if (!lib.photos.some((p) => p.id === id)) return;
      if (id === lib.activeId) {
        // Asking for the photo that is already open cancels a switch on its way elsewhere.
        switcher.cancel();
        act({ type: "switchStarted", id });
        return;
      }
      void switcher.switchTo(id);
    },
    [act, switcher],
  );

  // -------------------------------------------------------------------------------------------
  // Adding

  const openPhotos = useCallback(
    async (files: readonly File[]): Promise<OpenPhotosResult> => {
      if (files.length === 0) return { added: 0, problem: null };
      const room = libraryRoom(libraryRef.current);
      const chosen = files.slice(0, room);
      const skipped = files.length - chosen.length;

      const accepted: { file: File; source: SourceImage }[] = [];
      const failures: string[] = [];
      for (const file of chosen) {
        try {
          accepted.push({ file, source: await loadImageFile(file) });
        } catch (error) {
          failures.push(
            error instanceof ImageLoadError
              ? error.message
              : "Pictoe couldn't process this image. Try another image or check its format.",
          );
        }
      }

      const problem = addProblemsFor({
        chosen: files.length,
        failures,
        skipped,
        limit: MAX_LIBRARY_PHOTOS,
      });

      // The first photo into an empty library is the one that opens; the rest are only kept, so
      // only one photo is ever decoded and open.
      const opensFirst = libraryRef.current.activeId === null && accepted.length > 0;
      const added: NewPhoto[] = accepted.map(({ source }, index) => {
        const id = idFor(source);
        if (!(opensFirst && index === 0)) {
          // Checked and measured, then let go: its pixels are decoded again when it is opened.
          const src = source.element.src;
          if (src.startsWith("blob:")) URL.revokeObjectURL(src);
        }
        return { id, name: source.name, type: source.type, blob: source.blob };
      });

      if (added.length > 0) {
        if (opensFirst) {
          const first = accepted[0]!.source;
          dispatch({ type: "setSource", source: first, analysis: analyzeImage(first.element) });
        }
        const next = act({ type: "add", photos: added });
        const records: LibraryRecord[] = added.map((photo) => ({
          id: photo.id,
          imageBlob: photo.blob,
          name: photo.name,
          type: photo.type,
          edit: DEFAULT_EDIT_STATE,
          maskLayers: [],
          maskSpace: "source",
        }));
        void saveAddedPhotos(
          records,
          next.photos.map((p) => p.id),
          next.activeId,
        ).then(trackRecord);
      }
      if (problem && (added.length > 0 || stateRef.current.source)) {
        dispatch({ type: "setError", error: problem });
      }
      return { added: added.length, problem };
    },
    [act, dispatch, stateRef, trackRecord],
  );

  // -------------------------------------------------------------------------------------------
  // Closing and removing

  /** Everything goes: every photo in memory and in storage. The editor shows the import screen. */
  const closeAll = useCallback(() => {
    switcher.cancel();
    releaseLater(stateRef.current.source);
    act({ type: "clear" });
    dispatch({ type: "closeImage" });
    void clearLibraryStorage();
  }, [act, dispatch, stateRef, switcher]);

  const removePhoto = useCallback(
    async (id: string) => {
      const lib = libraryRef.current;
      if (!lib.photos.some((p) => p.id === id)) return;
      if (lib.photos.length === 1) {
        closeAll();
        return;
      }

      removedIds.current.add(id);
      if (lib.pending === id) switcher.cancel(); // don't open a photo that is being removed

      if (lib.activeId === id) {
        // The neighbour opens first; only then is the photo let go, so a neighbour that can't be
        // opened never leaves the editor showing a photo that is no longer in the library.
        const outcome = await switcher.switchTo(neighbourAfterRemoval(lib.photos, id)!);
        if (outcome === "failed" || libraryRef.current.activeId === id) {
          removedIds.current.delete(id);
          return;
        }
      }

      const next = act({ type: "remove", id });
      void removeStoredPhoto(
        id,
        next.photos.map((p) => p.id),
        next.activeId,
      ).then((result) => {
        trackOther(result);
        // If photos weren't being kept for lack of room, there is room now: try the open one again
        // at once, so the note goes away without waiting for the next edit.
        const session = sessionOf(stateRef.current);
        if (storageRef.current.failure && session && stateRef.current.source) {
          void saveActivePhoto(idFor(stateRef.current.source), session).then(trackRecord);
        }
      });
    },
    [act, closeAll, stateRef, switcher, trackOther, trackRecord],
  );

  // -------------------------------------------------------------------------------------------
  // Order

  /** Moves a photo to a place in the strip and saves the order. Gives its new place, or null if it didn't move. */
  const reorderPhoto = useCallback(
    (id: string, toIndex: number): number | null => {
      const before = libraryRef.current;
      const next = act({ type: "reorder", id, toIndex });
      if (next === before) return null;
      void saveLibraryIndex(
        next.photos.map((p) => p.id),
        next.activeId,
      ).then(trackOther);
      return next.photos.findIndex((p) => p.id === id);
    },
    [act, trackOther],
  );

  /** Moves a photo one place earlier (-1) or later (+1). */
  const movePhoto = useCallback(
    (id: string, delta: -1 | 1): number | null => {
      const at = libraryRef.current.photos.findIndex((p) => p.id === id);
      return at < 0 ? null : reorderPhoto(id, at + delta);
    },
    [reorderPhoto],
  );

  // -------------------------------------------------------------------------------------------
  // Keeping the photos

  // Whether the stored photos are getting large, or the browser says its room is nearly used.
  // Looked at whenever the number of photos changes (and once they have loaded).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const photoBytes = libraryRef.current.photos.reduce((n, p) => n + p.blob.size, 0);
      const estimate = photoBytes > 0 ? await readEstimate(navigator.storage) : {};
      if (cancelled) return;
      setStorage((s) =>
        afterRoomCheck(s, { photoBytes, nearlyFull: isNearlyFull({ photoBytes, ...estimate }) }),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [library.photos.length]);

  // Ask the browser to keep the photos, once, when there are two or more: that is when losing them
  // would hurt. It may say no; that is not shown.
  const persistenceAsked = useRef(false);
  useEffect(() => {
    if (library.photos.length >= 2 && !persistenceAsked.current) {
      persistenceAsked.current = true;
      void requestPersistence(navigator.storage);
    }
  }, [library.photos.length]);

  // -------------------------------------------------------------------------------------------
  // Putting the library back after a reload

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loaded = await loadLibraryPhotos();
      if (!loaded || cancelled) return;

      // Saves outlive the code that wrote them: fill in what older saves lack and repair what's
      // invalid, so the rest of the editor can rely on complete, well-formed edits.
      const photos: NewPhoto[] = [];
      for (const record of loaded.records) {
        const restored = normalizeSession(record);
        if (!restored) continue;
        if (restored.maskSpace !== "source") legacyMaskIds.current.add(record.id);
        photos.push({
          id: record.id,
          name: record.name,
          type: record.type,
          blob: record.imageBlob,
          edit: restored.edit,
          maskLayers: restored.maskLayers,
          thumbnail: loaded.thumbnails.get(record.id) ?? null,
        });
      }
      if (photos.length === 0) return;

      // Open the photo that was open; if it can't be decoded, the next one that can.
      const order = [
        ...photos.filter((p) => p.id === loaded.activeId),
        ...photos.filter((p) => p.id !== loaded.activeId),
      ];
      for (const photo of order) {
        try {
          const opened = await openEntry(fromNew(photo));
          // The person may have started on a photo while this was loading: don't replace theirs.
          if (cancelled || libraryRef.current.photos.length > 0 || stateRef.current.source) {
            URL.revokeObjectURL(opened.url);
            return;
          }
          act({ type: "add", photos });
          // A saved thumbnail was made from the saved edit.
          for (const p of photos) if (p.thumbnail && p.edit) thumbEdits.current.set(p.id, p.edit);
          if (photo.id !== libraryRef.current.activeId) {
            act({ type: "switchStarted", id: photo.id });
            act({ type: "switchFinished", id: photo.id });
          }
          showOpened(opened);
          return;
        } catch (error) {
          console.warn("[pictoe] could not restore a saved photo:", error);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [act, openEntry, showOpened, stateRef]);

  // -------------------------------------------------------------------------------------------
  // Thumbnails

  const [thumbTick, setThumbTick] = useState(0);
  const thumbBusy = useRef(false);
  /** Photos a thumbnail was already tried for, so one that can't make one isn't retried forever. */
  const thumbTried = useRef(new Set<string>());

  // Photos that have none (just added, or saved before thumbnails existed) get one, one at a time.
  useEffect(() => {
    if (thumbBusy.current) return;
    const id = nextMissingThumbnail(library.photos, library.activeId, thumbTried.current);
    if (!id) return;
    const entry = library.photos.find((p) => p.id === id);
    if (!entry) return;
    thumbBusy.current = true;
    thumbTried.current.add(id);
    // The open photo's work lives in the editor, so use that, not the copy saved when it was opened.
    const open = stateRef.current.source;
    const edit = open && idFor(open) === id ? stateRef.current.edit : entry.edit;
    void thumbnailFromBlob(entry.blob, edit)
      .then((thumbnail) => {
        thumbEdits.current.set(id, edit);
        if (thumbnail) attachThumbnail(id, thumbnail);
      })
      .finally(() => {
        thumbBusy.current = false;
        setThumbTick((n) => n + 1); // look for the next one, even when this one made nothing
      });
  }, [library.photos, library.activeId, thumbTick, attachThumbnail, stateRef]);

  // The open photo's thumbnail follows its edit, a moment after the edit stops changing.
  useEffect(() => {
    const source = state.source;
    if (!source) return;
    const id = idFor(source);
    const known = thumbEdits.current.get(id);
    if (known === undefined || known === state.edit) return;
    const edit = state.edit;
    const timer = window.setTimeout(() => {
      thumbEdits.current.set(id, edit);
      void thumbnailFromElement(source.element, source.width, source.height, edit).then(
        (thumbnail) => thumbnail && attachThumbnail(id, thumbnail),
      );
    }, THUMBNAIL_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [state.source, state.edit, attachThumbnail]);

  // -------------------------------------------------------------------------------------------
  // What the rest of the app sees

  const photos = useMemo<readonly PhotoSummary[]>(
    () =>
      library.photos.map((p) => ({
        id: p.id,
        name: p.name,
        active: p.id === library.activeId,
        // The open photo's work lives in the editor; every other photo's was saved when it was left.
        edited:
          p.id === library.activeId ? isEditedWorking(state.edit, state.maskLayers) : p.edited,
        thumbnail: p.thumbnail,
      })),
    [library.photos, library.activeId, state.edit, state.maskLayers],
  );

  // Stable, because the autosave effect depends on it: a new function each render would restart
  // its 800 ms wait every time anything re-rendered.
  /**
   * Every photo with the edit and local areas it has right now, for exporting them all. The open
   * photo's work lives in the editor; every other photo's was saved when it was left.
   */
  const exportablePhotos = useCallback((): ExportablePhoto[] => {
    const open = stateRef.current.source;
    const openId = open ? idFor(open) : null;
    return libraryRef.current.photos.map((p) => ({
      id: p.id,
      name: p.name,
      type: p.type,
      blob: p.blob,
      edit: p.id === openId ? stateRef.current.edit : p.edit,
      maskLayers: p.id === openId ? stateRef.current.maskLayers : p.maskLayers,
    }));
  }, [stateRef]);

  /** The last look applied to other photos. Kept for this visit only. */
  const lastBatch = useRef<BatchRecord[]>([]);
  const [lookBatchSize, setLookBatchSize] = useState(0);
  const rememberBatch = useCallback((batch: BatchRecord[]) => {
    lastBatch.current = batch;
    setLookBatchSize(batch.length);
    saveBatch(batch);
  }, []);
  useEffect(() => {
    lastBatch.current = loadBatch();
    setLookBatchSize(lastBatch.current.length);
  }, []);

  /** The edit a photo has now: the open one's lives in the editor. */
  const editOf = useCallback(
    (id: string): EditState | null => {
      const open = stateRef.current.source;
      if (open && idFor(open) === id) return stateRef.current.edit;
      return libraryRef.current.photos.find((p) => p.id === id)?.edit ?? null;
    },
    [stateRef],
  );

  /** Saves a photo's new edit and adds it to that photo's own undo history. */
  const putEdit = useCallback(
    async (id: string, edit: EditState): Promise<boolean> => {
      const open = stateRef.current.source;
      if (open && idFor(open) === id) {
        dispatch({ type: "applyEdit", edit });
        return true;
      }
      const result = await saveStoredEdit(id, edit);
      trackRecord(result);
      const entry = libraryRef.current.photos.find((p) => p.id === id);
      if (!result.ok || !entry) return false;
      const before = { edit: entry.edit, maskLayers: entry.maskLayers, activeMaskLayerId: null };
      act({ type: "updateWorking", id, edit, past: [...entry.past, before], future: [] });
      thumbEdits.current.set(id, edit);
      void thumbnailFromBlob(entry.blob, edit).then(
        (thumbnail) => thumbnail && attachThumbnail(id, thumbnail),
      );
      return true;
    },
    [act, attachThumbnail, dispatch, stateRef, trackRecord],
  );

  const nameOf = (id: string) => libraryRef.current.photos.find((p) => p.id === id)?.name ?? id;

  const applyLookToPhotos = useCallback(
    async (ids: readonly string[], look: CopiedLook, groups: readonly PasteGroup[]) => {
      const done: BatchRecord[] = [];
      const failed: string[] = [];
      let unchanged = 0;
      for (const id of ids) {
        const before = editOf(id);
        if (!before) continue;
        const after = editWithLook(before, look, groups);
        if (!after) unchanged += 1;
        else if (await putEdit(id, after)) done.push({ id, before, after });
        else failed.push(nameOf(id));
      }
      rememberBatch(done);
      return { changed: done.length, unchanged, failed };
    },
    [editOf, putEdit, rememberBatch],
  );

  const undoLookBatch = useCallback(
    async (overwrite: boolean) => {
      const { restore, changed } = planUndo(lastBatch.current, editOf, overwrite);
      const failed: string[] = [];
      const left = [...changed];
      for (const record of restore) {
        if (!(await putEdit(record.id, record.before))) {
          failed.push(nameOf(record.id));
          left.push(record);
        }
      }
      rememberBatch(left);
      return { restored: restore.length - failed.length, changed: changed.length, failed };
    },
    [editOf, putEdit, rememberBatch],
  );

  const removeAndForget = useCallback((id: string) => void removePhoto(id), [removePhoto]);
  const isRemoved = useCallback((id: string) => removedIds.current.has(id), []);

  return {
    photos,
    switching: library.pending !== null,
    openPhotos,
    switchPhoto,
    removePhoto: removeAndForget,
    reorderPhoto,
    movePhoto,
    exportablePhotos,
    applyLookToPhotos,
    undoLookBatch,
    lookBatchSize,
    /** What to tell the person about whether their photos are being kept; null when all is well. */
    storageNote: storageNote(storage),
    storageBytes: storage.photoBytes,
    /** For the autosave, which lives beside the editor's state: say how a save of the open photo went. */
    reportSave: trackRecord,
    closeAll,
    /** Whether a photo was taken out of the library (a late autosave must not bring it back). */
    isRemoved,
  };
}
