import { describe, expect, it } from "vitest";
import { DEFAULT_EDIT_STATE, type MaskLayer } from "@/types/editor";
import {
  activePhoto,
  initialLibraryState,
  isEditedWorking,
  libraryReducer,
  libraryRoom,
  MAX_LIBRARY_PHOTOS,
  neighbourAfterRemoval,
  positionOf,
  type LibraryAction,
  type LibraryState,
  type NewPhoto,
} from "./libraryReducer";

const photo = (id: string, extra: Partial<NewPhoto> = {}): NewPhoto => ({
  id,
  name: `${id}.jpg`,
  type: "image/jpeg",
  blob: new Blob([id]),
  ...extra,
});
const run = (...actions: LibraryAction[]): LibraryState =>
  actions.reduce(libraryReducer, initialLibraryState);
const withPhotos = (...ids: string[]) => run({ type: "add", photos: ids.map((id) => photo(id)) });
const ids = (state: LibraryState) => state.photos.map((p) => p.id);
const area = (id: string): MaskLayer =>
  ({
    id,
    name: id,
    strokes: [],
    adjustments: {},
  }) as unknown as MaskLayer;
const brighter = {
  ...DEFAULT_EDIT_STATE,
  adjustments: { ...DEFAULT_EDIT_STATE.adjustments, exposure: 30 },
};

describe("adding photos", () => {
  it("adds them in the order given, and the first one in an empty library is the open one", () => {
    const state = withPhotos("a", "b", "c");
    expect(ids(state)).toEqual(["a", "b", "c"]);
    expect(state.activeId).toBe("a");
    expect(state.pending).toBeNull();
  });

  it("starts each photo unedited, with no history and no thumbnail", () => {
    const [a] = withPhotos("a").photos;
    expect(a).toMatchObject({
      edit: DEFAULT_EDIT_STATE,
      maskLayers: [],
      past: [],
      future: [],
      thumbnail: null,
      edited: false,
    });
  });

  it("keeps a photo that arrives with edits (restored from storage) and notices it is edited", () => {
    const [a] = run({ type: "add", photos: [photo("a", { edit: brighter })] }).photos;
    expect(a!.edit).toBe(brighter);
    expect(a!.edited).toBe(true);
  });

  it("doesn't change which photo is open when more are added later", () => {
    const state = run({ type: "add", photos: [photo("a")] }, { type: "add", photos: [photo("b")] });
    expect(state.activeId).toBe("a");
  });

  it("ignores a photo whose id is already in the library", () => {
    const state = run(
      { type: "add", photos: [photo("a")] },
      { type: "add", photos: [photo("a"), photo("b"), photo("b")] },
    );
    expect(ids(state)).toEqual(["a", "b"]);
  });

  it("stops at the limit rather than going over it, and says how much room is left", () => {
    const many = Array.from({ length: MAX_LIBRARY_PHOTOS + 5 }, (_, i) => photo(`p${i}`));
    const full = run({ type: "add", photos: many });
    expect(full.photos).toHaveLength(MAX_LIBRARY_PHOTOS);
    expect(ids(full)[MAX_LIBRARY_PHOTOS - 1]).toBe(`p${MAX_LIBRARY_PHOTOS - 1}`);
    expect(libraryRoom(full)).toBe(0);
    expect(libraryRoom(withPhotos("a", "b"))).toBe(MAX_LIBRARY_PHOTOS - 2);
    expect(libraryReducer(full, { type: "add", photos: [photo("one-more")] })).toBe(full);
  });

  it("keeps the same state object when nothing was added", () => {
    const state = withPhotos("a");
    expect(libraryReducer(state, { type: "add", photos: [] })).toBe(state);
  });
});

describe("removing photos", () => {
  it("opens the photo that takes its place: the next one", () => {
    const state = run(
      { type: "add", photos: ["a", "b", "c"].map((id) => photo(id)) },
      { type: "switchStarted", id: "b" },
      { type: "switchFinished", id: "b" },
      { type: "remove", id: "b" },
    );
    expect(ids(state)).toEqual(["a", "c"]);
    expect(state.activeId).toBe("c");
  });

  it("opens the one before when the last photo is removed, and none when it was the only one", () => {
    expect(
      run(
        { type: "add", photos: [photo("a"), photo("b")] },
        { type: "switchStarted", id: "b" },
        { type: "switchFinished", id: "b" },
        { type: "remove", id: "b" },
      ).activeId,
    ).toBe("a");
    const empty = run({ type: "add", photos: [photo("a")] }, { type: "remove", id: "a" });
    expect(empty).toEqual({ photos: [], activeId: null, pending: null });
  });

  it("keeps the open photo when a different one is removed", () => {
    const state = run(
      { type: "add", photos: ["a", "b", "c"].map((id) => photo(id)) },
      { type: "remove", id: "c" },
    );
    expect(state.activeId).toBe("a");
  });

  it("drops a switch that was heading for the photo that was removed, but not one heading elsewhere", () => {
    const base = withPhotos("a", "b", "c");
    const toB = libraryReducer(base, { type: "switchStarted", id: "b" });
    expect(libraryReducer(toB, { type: "remove", id: "b" }).pending).toBeNull();
    expect(libraryReducer(toB, { type: "remove", id: "c" }).pending).toBe("b");
  });

  it("ignores a photo that isn't there", () => {
    const state = withPhotos("a");
    expect(libraryReducer(state, { type: "remove", id: "zzz" })).toBe(state);
  });

  it("neighbourAfterRemoval names the replacement without changing anything", () => {
    const { photos } = withPhotos("a", "b", "c");
    expect(neighbourAfterRemoval(photos, "a")).toBe("b");
    expect(neighbourAfterRemoval(photos, "b")).toBe("c");
    expect(neighbourAfterRemoval(photos, "c")).toBe("b");
    expect(neighbourAfterRemoval(photos, "zzz")).toBeNull();
    expect(neighbourAfterRemoval(withPhotos("a").photos, "a")).toBeNull();
  });
});

describe("switching photos", () => {
  const three = () => withPhotos("a", "b", "c");

  it("only changes the open photo once the new one has finished opening", () => {
    let state = libraryReducer(three(), { type: "switchStarted", id: "b" });
    expect(state).toMatchObject({ activeId: "a", pending: "b" });
    state = libraryReducer(state, { type: "switchFinished", id: "b" });
    expect(state).toMatchObject({ activeId: "b", pending: null });
  });

  it("lets the latest request win when you click through photos quickly", () => {
    let state = libraryReducer(three(), { type: "switchStarted", id: "b" });
    state = libraryReducer(state, { type: "switchStarted", id: "c" });
    expect(state.pending).toBe("c");
    // b finishes opening late: it must not take over from c.
    const afterB = libraryReducer(state, { type: "switchFinished", id: "b" });
    expect(afterB).toBe(state);
    expect(libraryReducer(state, { type: "switchFinished", id: "c" }).activeId).toBe("c");
  });

  it("goes back to the open photo when you click it while another is still opening", () => {
    let state = libraryReducer(three(), { type: "switchStarted", id: "b" });
    state = libraryReducer(state, { type: "switchStarted", id: "a" });
    expect(state).toMatchObject({ activeId: "a", pending: null });
    // and b finishing afterwards changes nothing
    expect(libraryReducer(state, { type: "switchFinished", id: "b" })).toBe(state);
  });

  it("stays on the open photo when the new one fails to open, and ignores a stale failure", () => {
    let state = libraryReducer(three(), { type: "switchStarted", id: "b" });
    const stale = libraryReducer(state, { type: "switchFailed", id: "c" });
    expect(stale).toBe(state);
    state = libraryReducer(state, { type: "switchFailed", id: "b" });
    expect(state).toMatchObject({ activeId: "a", pending: null });
  });

  it("ignores a switch to a photo that isn't there, or to the open photo when nothing is pending", () => {
    const state = three();
    expect(libraryReducer(state, { type: "switchStarted", id: "zzz" })).toBe(state);
    expect(libraryReducer(state, { type: "switchStarted", id: "a" })).toBe(state);
  });
});

describe("reordering", () => {
  it("moves a photo to a position, clamping to the ends", () => {
    const base = withPhotos("a", "b", "c", "d");
    expect(ids(libraryReducer(base, { type: "reorder", id: "a", toIndex: 2 }))).toEqual([
      "b",
      "c",
      "a",
      "d",
    ]);
    expect(ids(libraryReducer(base, { type: "reorder", id: "d", toIndex: 0 }))).toEqual([
      "d",
      "a",
      "b",
      "c",
    ]);
    expect(ids(libraryReducer(base, { type: "reorder", id: "b", toIndex: 99 }))).toEqual([
      "a",
      "c",
      "d",
      "b",
    ]);
    expect(ids(libraryReducer(base, { type: "reorder", id: "c", toIndex: -5 }))).toEqual([
      "c",
      "a",
      "b",
      "d",
    ]);
  });

  it("doesn't change which photo is open, and ignores no-ops and unknown photos", () => {
    const base = withPhotos("a", "b", "c");
    expect(libraryReducer(base, { type: "reorder", id: "a", toIndex: 2 }).activeId).toBe("a");
    expect(libraryReducer(base, { type: "reorder", id: "b", toIndex: 1 })).toBe(base);
    expect(libraryReducer(base, { type: "reorder", id: "zzz", toIndex: 0 })).toBe(base);
  });
});

describe("keeping a photo's working state", () => {
  it("stores the edit, areas and history, and works out whether the photo is edited", () => {
    const history = [{ edit: DEFAULT_EDIT_STATE, maskLayers: [], activeMaskLayerId: null }];
    let state = libraryReducer(withPhotos("a", "b"), {
      type: "updateWorking",
      id: "a",
      edit: brighter,
      past: history,
    });
    expect(state.photos[0]).toMatchObject({
      edit: brighter,
      past: history,
      future: [],
      edited: true,
    });
    expect(state.photos[1]!.edited).toBe(false); // the other photo is untouched

    state = libraryReducer(state, { type: "updateWorking", id: "a", edit: DEFAULT_EDIT_STATE });
    expect(state.photos[0]!.edited).toBe(false); // put back to the default
    expect(state.photos[0]!.past).toBe(history); // fields not passed are kept
  });

  it("counts a photo with local areas as edited even when its edit is the default", () => {
    const state = libraryReducer(withPhotos("a"), {
      type: "updateWorking",
      id: "a",
      maskLayers: [area("m1")],
    });
    expect(state.photos[0]!.edited).toBe(true);
  });

  it("ignores an update for a photo that isn't there", () => {
    const state = withPhotos("a");
    expect(libraryReducer(state, { type: "updateWorking", id: "zzz", edit: brighter })).toBe(state);
  });

  it("sets and clears a thumbnail", () => {
    const thumb = new Blob(["t"]);
    let state = libraryReducer(withPhotos("a"), {
      type: "setThumbnail",
      id: "a",
      thumbnail: thumb,
    });
    expect(state.photos[0]!.thumbnail).toBe(thumb);
    state = libraryReducer(state, { type: "setThumbnail", id: "a", thumbnail: null });
    expect(state.photos[0]!.thumbnail).toBeNull();
    expect(libraryReducer(state, { type: "setThumbnail", id: "zzz", thumbnail: thumb })).toBe(
      state,
    );
  });

  it("never changes a state it was given", () => {
    const before = withPhotos("a", "b");
    const frozen = JSON.stringify(before.photos.map((p) => [p.id, p.edited, p.past.length]));
    libraryReducer(before, { type: "updateWorking", id: "a", edit: brighter });
    libraryReducer(before, { type: "remove", id: "a" });
    libraryReducer(before, { type: "reorder", id: "a", toIndex: 1 });
    expect(JSON.stringify(before.photos.map((p) => [p.id, p.edited, p.past.length]))).toBe(frozen);
    expect(ids(before)).toEqual(["a", "b"]);
  });
});

describe("clear, and what can be asked of a state", () => {
  it("clear empties everything", () => {
    expect(libraryReducer(withPhotos("a", "b"), { type: "clear" })).toEqual(initialLibraryState);
    expect(libraryReducer(initialLibraryState, { type: "clear" })).toBe(initialLibraryState);
  });

  it("finds the open photo and a photo's position", () => {
    const state = withPhotos("a", "b", "c");
    expect(activePhoto(state)!.id).toBe("a");
    expect(activePhoto(initialLibraryState)).toBeNull();
    expect(positionOf(state, "b")).toEqual({ index: 2, of: 3 });
    expect(positionOf(state, "zzz")).toBeNull();
  });

  it("isEditedWorking follows the editor's own rule, and counts areas", () => {
    expect(isEditedWorking(DEFAULT_EDIT_STATE, [])).toBe(false);
    expect(isEditedWorking(brighter, [])).toBe(true);
    expect(isEditedWorking(DEFAULT_EDIT_STATE, [area("m")])).toBe(true);
  });
});
