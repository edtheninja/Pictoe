import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_EDIT_STATE } from "@/types/editor";
import {
  originalKey,
  writeRecord,
  clearAll,
  LEGACY_PHOTO_ID,
  loadActive,
  loadAll,
  migrateLegacy,
  newPhotoId,
  photoKey,
  readMeta,
  readRecord,
  readThumbnail,
  removePhoto,
  removeStored,
  saveActive,
  saveAdded,
  saveIndex,
  saveThumbnail,
  thumbKey,
  writeThumbnail,
  type SavedSession,
} from "./library";
import { memoryKv, quotaError } from "./memoryKv.testutil";
import { SESSION_SCHEMA_VERSION } from "./sessionSchema";

/**
 * The photo storage, against an in-memory database that can be made to fail at exact steps. The
 * most important thing it must never do is lose a person's saved photo, so the moves from the
 * old single saved photo are tested step by step.
 */

const edit = {
  ...DEFAULT_EDIT_STATE,
  adjustments: { ...DEFAULT_EDIT_STATE.adjustments, exposure: 20 },
};
const photo = (name = "a.jpg"): SavedSession => ({
  imageBlob: new Blob(["pixels"], { type: "image/jpeg" }),
  name,
  type: "image/jpeg",
  edit,
  maskLayers: [],
  maskSpace: "source",
  schemaVersion: SESSION_SCHEMA_VERSION,
});
/** What the old build saved: one record under the key `current`. */
const withLegacy = (record: Record<string, unknown> = { ...photo() }) => {
  const db = memoryKv();
  db.data.set("current", record);
  return db;
};
const idMaker = (...ids: string[]) => {
  let n = 0;
  return () => ids[n++] ?? `extra-${n}`;
};
const photoKeys = (data: Map<string, unknown>) =>
  [...data.keys()].filter((k) => k.startsWith("photo:"));

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("migrateLegacy", () => {
  it("turns the old single saved photo into a library of one, keeping everything in it", async () => {
    const original = photo("holiday.jpg");
    const db = withLegacy({ ...original });
    expect(await migrateLegacy(db.kv, idMaker("p1"))).toBe(true);

    expect([...db.data.keys()].sort()).toEqual(["meta", "photo:p1"]); // and no `current`
    expect(await readMeta(db.kv)).toEqual({ libraryVersion: 1, order: ["p1"], activeId: "p1" });
    const record = await readRecord(db.kv, "p1");
    expect(record).toMatchObject({ id: "p1", name: "holiday.jpg", type: "image/jpeg", edit });
    expect(record!.imageBlob).toBe(original.imageBlob);
  });

  it("does it once: a second call finds nothing to do", async () => {
    const db = withLegacy();
    expect(await migrateLegacy(db.kv, idMaker("p1"))).toBe(true);
    expect(await migrateLegacy(db.kv, idMaker("p2"))).toBe(false);
    expect(photoKeys(db.data)).toEqual(["photo:p1"]);
  });

  it("does nothing when there is no old photo, or the library already exists", async () => {
    const empty = memoryKv();
    expect(await migrateLegacy(empty.kv)).toBe(false);
    expect(empty.log).not.toContain("put meta");

    const existing = withLegacy();
    existing.data.set("meta", { libraryVersion: 1, order: ["x"], activeId: "x" });
    expect(await migrateLegacy(existing.kv)).toBe(false);
    expect(existing.data.has("current")).toBe(true); // left for loadActive to tidy
  });

  it("leaves an old save with no usable photo exactly as it is", async () => {
    const damaged = { name: "a.jpg", type: "image/jpeg", edit };
    const db = withLegacy(damaged);
    expect(await migrateLegacy(db.kv)).toBe(false);
    expect(db.data.get("current")).toBe(damaged);
    expect(photoKeys(db.data)).toEqual([]);
  });

  it("moves a photo that was saved as bytes (where a browser can't store a Blob)", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
    const db = withLegacy({ name: "a.jpg", type: "image/jpeg", edit, imageBytes: bytes });
    expect(await migrateLegacy(db.kv, idMaker("p1"))).toBe(true);
    const record = await readRecord(db.kv, "p1");
    expect(Array.from(new Uint8Array(await record!.imageBlob.arrayBuffer()))).toEqual([1, 2, 3, 4]);
    expect(db.data.has("current")).toBe(false);
  });

  describe("when any step fails, the old photo is untouched and nothing half-made is left", () => {
    const cases: [string, (op: string, key: string | null) => Error | null][] = [
      [
        "writing the photo",
        (op, key) => (op === "put" && key === "photo:p1" ? new Error("x") : null),
      ],
      ["writing the index", (op, key) => (op === "put" && key === "meta" ? new Error("x") : null)],
      [
        "reading it back",
        (op, key) => (op === "get" && key === "photo:p1" ? new Error("x") : null),
      ],
      [
        "deleting the old one",
        (op, key) => (op === "delete" && key === "current" ? new Error("x") : null),
      ],
    ];
    it.each(cases)("%s", async (_step, failOn) => {
      const original = photo();
      const db = memoryKv({ failOn: (op, key) => failOn(op, key) });
      db.data.set("current", original);
      expect(await migrateLegacy(db.kv, idMaker("p1"))).toBe(false);
      expect(db.data.get("current")).toBe(original);
      expect([...db.data.keys()]).toEqual(["current"]);
    });

    it("a write that silently stores nothing is caught when read back", async () => {
      const original = photo();
      const db = memoryKv({ dropWrites: (key) => key === "photo:p1" });
      db.data.set("current", original);
      expect(await migrateLegacy(db.kv, idMaker("p1"))).toBe(false);
      expect(db.data.get("current")).toBe(original);
      expect(db.data.has("meta")).toBe(false);
    });

    it("even if cleaning up fails too, it doesn't throw and the old photo is still there", async () => {
      const original = photo();
      const db = memoryKv({
        failOn: (op, key) =>
          (op === "put" && key === "meta") || (op === "delete" && key !== "current")
            ? new Error("x")
            : null,
      });
      db.data.set("current", original);
      await expect(migrateLegacy(db.kv, idMaker("p1"))).resolves.toBe(false);
      expect(db.data.get("current")).toBe(original);
    });
  });
});

describe("moves that run at the same time (two tabs, or a page that mounts its editor twice)", () => {
  it("give the moved photo a fixed id, so the two writes are the same writes", async () => {
    const db = withLegacy();
    await migrateLegacy(db.kv);
    expect(LEGACY_PHOTO_ID).toBe("migrated");
    expect([...db.data.keys()].sort()).toEqual(["meta", "photo:migrated"]);
  });

  it("leave one consistent library, with the photo, however the steps interleave", async () => {
    const db = withLegacy(photo("old.jpg") as unknown as Record<string, unknown>);
    await Promise.all([migrateLegacy(db.kv), migrateLegacy(db.kv), migrateLegacy(db.kv)]);
    expect([...db.data.keys()].sort()).toEqual(["meta", "photo:migrated"]);
    expect(await readMeta(db.kv)).toEqual({
      libraryVersion: 1,
      order: ["migrated"],
      activeId: "migrated",
    });
    expect((await loadActive(db.kv))!.record.name).toBe("old.jpg");
  });

  it("can never lose the photo, even if the two use different ids", async () => {
    // Different ids is what a random id would have meant. Whatever happens, the photo must open.
    const db = withLegacy(photo("old.jpg") as unknown as Record<string, unknown>);
    await Promise.all([migrateLegacy(db.kv, () => "x"), migrateLegacy(db.kv, () => "y")]);
    expect((await loadActive(db.kv))!.record.name).toBe("old.jpg");
  });

  it("don't undo a move that another one finished while this one was failing", async () => {
    const db = memoryKv({
      failOn: (op, key) => {
        if (op === "get" && key === "photo:p1") {
          db.data.delete("current"); // another move finishes here, taking the old photo away
          return new Error("read back failed");
        }
        return null;
      },
    });
    db.data.set("current", photo());
    expect(await migrateLegacy(db.kv, idMaker("p1"))).toBe(false);
    expect(db.data.has("photo:p1")).toBe(true); // not cleaned away
    expect(db.data.has("meta")).toBe(true);
  });
});

describe("loadActive", () => {
  it("is empty when nothing was ever saved", async () => {
    expect(await loadActive(memoryKv().kv)).toBeNull();
  });

  it("opens the old single saved photo after moving it, and gives it the same id every time after", async () => {
    const db = withLegacy(photo("old.jpg") as unknown as Record<string, unknown>);
    const first = await loadActive(db.kv, idMaker("p1"));
    expect(first).toMatchObject({ id: "p1", record: { name: "old.jpg", edit } });
    const second = await loadActive(db.kv, idMaker("different"));
    expect(second!.id).toBe("p1");
  });

  it("opens the photo the index says was open", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo("a.jpg"));
    await saveActive(db.kv, "b", photo("b.jpg"));
    expect((await loadActive(db.kv))!.record.name).toBe("b.jpg"); // b was saved last, so it is the open one
  });

  it("falls back to the next photo when the open one can't be read, and to nothing when none can", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo("a.jpg"));
    await saveActive(db.kv, "b", photo("b.jpg"));
    db.data.delete(photoKey("b"));
    expect((await loadActive(db.kv))!.id).toBe("a");
    db.data.set(photoKey("a"), { name: "a.jpg" }); // damaged: no photo in it
    expect(await loadActive(db.kv)).toBeNull();
  });

  it("rebuilds the index from the photos when the index is lost or damaged", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo("a.jpg"));
    db.data.delete("meta");
    expect((await loadActive(db.kv))!.id).toBe("a");
    db.data.set("meta", "garbage");
    expect((await loadActive(db.kv))!.id).toBe("a");
  });

  it("opens the old photo where it is when moving it failed, and moves it on its first save", async () => {
    const original = photo("old.jpg");
    const db = memoryKv({
      failOn: (op, key) => (op === "put" && key === "meta" && failing ? new Error("x") : null),
    });
    let failing = true;
    db.data.set("current", original);
    const loaded = await loadActive(db.kv, idMaker("tried", "opened"));
    expect(loaded).toMatchObject({ id: "opened", record: { name: "old.jpg" } });
    expect(db.data.get("current")).toBe(original);

    failing = false; // storage works again
    expect(await saveActive(db.kv, "opened", photo("old.jpg"))).toEqual({ ok: true });
    expect(db.data.has("current")).toBe(false);
    expect((await loadActive(db.kv))!.id).toBe("opened");
  });

  it("tidies away an old single saved photo that lingers beside a working library", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo());
    db.data.set("current", photo("stale.jpg"));
    expect((await loadActive(db.kv))!.id).toBe("a");
    expect(db.data.has("current")).toBe(false);
  });

  it("still opens what it understands from a library saved by a newer version", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo());
    db.data.set("meta", { libraryVersion: 99, order: ["a"], activeId: "a", somethingNew: true });
    expect((await loadActive(db.kv))!.id).toBe("a");
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("newer version"));
  });
});

describe("saveActive", () => {
  it("stamps the schema version and mask space on every save, whatever the caller passed", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", { ...photo(), schemaVersion: 0 });
    const record = await readRecord(db.kv, "a");
    expect(record!.schemaVersion).toBe(SESSION_SCHEMA_VERSION);
    expect(record!.maskSpace).toBe("source");
  });

  it("creates the index on the first save, and doesn't rewrite it on later saves of the same photo", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo());
    expect(await readMeta(db.kv)).toEqual({ libraryVersion: 1, order: ["a"], activeId: "a" });
    db.log.length = 0;
    await saveActive(db.kv, "a", photo());
    await saveActive(db.kv, "a", photo());
    expect(db.log.filter((entry) => entry === "put meta")).toEqual([]);
    expect(db.log.filter((entry) => entry === "put photo:a")).toHaveLength(2);
  });

  it("adds another photo to the index without touching the first one's record", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo("a.jpg"));
    const before = db.data.get("photo:a");
    await saveActive(db.kv, "b", photo("b.jpg"));
    expect(await readMeta(db.kv)).toEqual({ libraryVersion: 1, order: ["a", "b"], activeId: "b" });
    expect(db.data.get("photo:a")).toBe(before);
  });

  it("tries again with the photo's bytes when the Blob can't be stored", async () => {
    let first = true;
    const db = memoryKv({
      failOn: (op, key) => {
        if (op === "put" && key === "photo:a" && first) {
          first = false;
          return new Error("Error preparing Blob/File data to be stored in object store");
        }
        return null;
      },
    });
    expect(await saveActive(db.kv, "a", photo())).toEqual({ ok: true });
    const stored = db.data.get("photo:a") as Record<string, unknown>;
    expect(stored["imageBytes"]).toBeInstanceOf(ArrayBuffer);
    expect("imageBlob" in stored).toBe(false);
    const back = await readRecord(db.kv, "a");
    expect(new TextDecoder().decode(await back!.imageBlob.arrayBuffer())).toBe("pixels");
  });

  it("says why when it can't save: storage full, or anything else", async () => {
    const full = memoryKv({ failOn: (op) => (op === "put" ? quotaError() : null) });
    expect(await saveActive(full.kv, "a", photo())).toEqual({ ok: false, reason: "quota" });
    expect(full.log.filter((e) => e === "put photo:a")).toHaveLength(1); // a full disk isn't retried

    const broken = memoryKv({ failOn: (op) => (op === "put" ? new Error("x") : null) });
    expect(await saveActive(broken.kv, "a", photo())).toEqual({ ok: false, reason: "failed" });
  });

  it("reports a failure to update the index, rather than claiming everything was saved", async () => {
    const db = memoryKv({
      failOn: (op, key) => (op === "put" && key === "meta" ? quotaError() : null),
    });
    expect(await saveActive(db.kv, "a", photo())).toEqual({ ok: false, reason: "quota" });
  });

  it("is still a success when only tidying the old saved photo fails", async () => {
    const db = memoryKv({
      failOn: (op, key) => (op === "delete" && key === "current" ? new Error("x") : null),
    });
    expect(await saveActive(db.kv, "a", photo())).toEqual({ ok: true });
  });
});

describe("removing photos and thumbnails", () => {
  it("removes a photo, its thumbnail and its place in the index, and moves 'open' along if it was open", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo());
    await saveActive(db.kv, "b", photo());
    await writeThumbnail(db.kv, "b", new Blob(["t"]));
    await removePhoto(db.kv, "b");
    expect([...db.data.keys()].sort()).toEqual(["meta", "photo:a"]);
    expect(await readMeta(db.kv)).toEqual({ libraryVersion: 1, order: ["a"], activeId: "a" });
    await removePhoto(db.kv, "a");
    expect(await readMeta(db.kv)).toEqual({ libraryVersion: 1, order: [], activeId: null });
  });

  it("keeps which photo is open when a different one is removed", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo());
    await saveActive(db.kv, "b", photo()); // b is open
    await removePhoto(db.kv, "a");
    expect((await readMeta(db.kv))!.activeId).toBe("b");
  });

  it("stores a thumbnail apart from the photo, so saving an edit never touches it", async () => {
    const db = memoryKv();
    const thumb = new Blob(["t"], { type: "image/jpeg" });
    await saveActive(db.kv, "a", photo());
    await writeThumbnail(db.kv, "a", thumb);
    await saveActive(db.kv, "a", photo()); // an edit is saved
    expect(await readThumbnail(db.kv, "a")).toBe(thumb);
    expect(await readThumbnail(db.kv, "nope")).toBeNull();
    db.data.set(thumbKey("a"), "not a blob");
    expect(await readThumbnail(db.kv, "a")).toBeNull();
  });
});

describe("clearAll", () => {
  it("removes every photo, thumbnail, the index and any old photo, and nothing that isn't Pictoe's", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo());
    await saveActive(db.kv, "b", photo());
    await writeThumbnail(db.kv, "a", new Blob(["t"]));
    db.data.set("current", photo());
    db.data.set("someone-elses-key", 1);
    await clearAll(db.kv);
    expect([...db.data.keys()]).toEqual(["someone-elses-key"]);
  });

  it("carries on past a key that can't be deleted", async () => {
    const db = memoryKv({
      failOn: (op, key) => (op === "delete" && key === "photo:a" ? new Error("x") : null),
    });
    await saveActive(db.kv, "a", photo());
    await saveActive(db.kv, "b", photo());
    await expect(clearAll(db.kv)).resolves.toBeUndefined();
    expect([...db.data.keys()]).toEqual(["photo:a"]);
  });
});

describe("newPhotoId", () => {
  it("makes a different id each time", () => {
    const ids = new Set(Array.from({ length: 200 }, () => newPhotoId()));
    expect(ids.size).toBe(200);
  });

  it("still works on a page where crypto.randomUUID isn't available", () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const id = newPhotoId();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(newPhotoId()).not.toBe(id);
    vi.unstubAllGlobals();
  });
});

describe("several photos: loadAll, saveAdded, saveIndex, removeStored", () => {
  const rec = (id: string, name = `${id}.jpg`) => ({ ...photo(name), id });
  /** A saved library of the given photos, `open` being the one the index says was open. */
  const library = async (ids: string[], open = ids[0]!) => {
    const db = memoryKv();
    for (const id of ids) await saveActive(db.kv, id, photo(`${id}.jpg`));
    await saveIndex(db.kv, ids, open);
    return db;
  };

  it("loadAll gives every photo in strip order, and names the one that was open", async () => {
    const db = await library(["a", "b", "c"], "b");
    const loaded = await loadAll(db.kv);
    expect(loaded?.records.map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(loaded?.records.map((r) => r.name)).toEqual(["a.jpg", "b.jpg", "c.jpg"]);
    expect(loaded?.activeId).toBe("b");
  });

  it("loadAll is empty when nothing was saved", async () => {
    expect(await loadAll(memoryKv().kv)).toBeNull();
  });

  it("loadAll leaves out a photo that can't be read instead of losing the others", async () => {
    const db = await library(["a", "b", "c"], "a");
    db.data.set(photoKey("b"), { name: "no image in this one" });
    const loaded = await loadAll(db.kv);
    expect(loaded?.records.map((r) => r.id)).toEqual(["a", "c"]);
    expect(loaded?.activeId).toBe("a");
  });

  it("loadAll opens the next readable photo when the open one is damaged", async () => {
    const db = await library(["a", "b", "c"], "a");
    db.data.delete(photoKey("a"));
    const loaded = await loadAll(db.kv);
    expect(loaded?.records.map((r) => r.id)).toEqual(["b", "c"]);
    expect(loaded?.activeId).toBe("b");
  });

  it("loadAll moves an old single saved photo in, as a library of one", async () => {
    const db = withLegacy({ ...photo("old.jpg") });
    const loaded = await loadAll(db.kv);
    expect(loaded?.records).toHaveLength(1);
    expect(loaded?.records[0]?.id).toBe(LEGACY_PHOTO_ID);
    expect(loaded?.activeId).toBe(LEGACY_PHOTO_ID);
    expect(db.data.has("current")).toBe(false);
  });

  it("loadAll still opens an old photo that could not be moved, from where it is", async () => {
    const db = withLegacy({ ...photo("old.jpg") });
    const failing = memoryKv({
      failOn: (op, key) => (op === "put" && key === "meta" ? new Error("no") : null),
    });
    failing.data.set("current", db.data.get("current"));
    const loaded = await loadAll(failing.kv);
    expect(loaded?.records.map((r) => r.name)).toEqual(["old.jpg"]);
    expect(failing.data.has("current")).toBe(true);
  });

  it("saveAdded writes each photo and then the index, in the order given", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo("a.jpg"));
    db.log.length = 0;
    const result = await saveAdded(db.kv, [rec("b"), rec("c")], ["a", "b", "c"], "a");
    expect(result).toEqual({ ok: true });
    expect(db.log.filter((entry) => entry.startsWith("put"))).toEqual([
      "put photo:b",
      "put photo:c",
      "put meta",
    ]);
    expect(await readMeta(db.kv)).toEqual({
      libraryVersion: 1,
      order: ["a", "b", "c"],
      activeId: "a",
    });
  });

  it("saveAdded does not touch photos that were already saved", async () => {
    const db = await library(["a"]);
    db.log.length = 0;
    await saveAdded(db.kv, [rec("b")], ["a", "b"], "a");
    expect(db.log).not.toContain("put photo:a");
  });

  it("saveAdded takes back what it wrote, and leaves the index alone, when one photo can't be saved", async () => {
    const db = memoryKv({
      failOn: (op, key) => (op === "put" && key === "photo:c" ? quotaError() : null),
    });
    await saveActive(db.kv, "a", photo("a.jpg"));
    const before = await readMeta(db.kv);
    const result = await saveAdded(db.kv, [rec("b"), rec("c")], ["a", "b", "c"], "a");
    expect(result).toEqual({ ok: false, reason: "quota" });
    expect(photoKeys(db.data)).toEqual(["photo:a"]);
    expect(await readMeta(db.kv)).toEqual(before);
  });

  it("saveAdded reports a failure to write the index", async () => {
    const db = memoryKv({
      failOn: (op, key) => (op === "put" && key === "meta" ? new Error("no") : null),
    });
    expect(await saveAdded(db.kv, [rec("b")], ["b"], "b")).toEqual({ ok: false, reason: "failed" });
  });

  it("saveIndex writes each photo once, and tidies an old saved photo away", async () => {
    const db = memoryKv();
    db.data.set("current", { ...photo() });
    await saveIndex(db.kv, ["a", "b", "a"], "b");
    expect(await readMeta(db.kv)).toEqual({ libraryVersion: 1, order: ["a", "b"], activeId: "b" });
    expect(db.data.has("current")).toBe(false);
  });

  it("removeStored deletes the photo and its thumbnail and writes the index as the caller has it", async () => {
    const db = await library(["a", "b", "c"], "b");
    await writeThumbnail(db.kv, "b", new Blob(["t"]));
    const result = await removeStored(db.kv, "b", ["a", "b", "c"], "c");
    expect(result).toEqual({ ok: true });
    expect(photoKeys(db.data)).toEqual(["photo:a", "photo:c"]);
    expect(db.data.has(thumbKey("b"))).toBe(false);
    expect(await readMeta(db.kv)).toEqual({ libraryVersion: 1, order: ["a", "c"], activeId: "c" });
  });

  it("removeStored with the last photo leaves an empty index", async () => {
    const db = await library(["a"]);
    await removeStored(db.kv, "a", ["a"], null);
    expect(photoKeys(db.data)).toEqual([]);
    expect(await readMeta(db.kv)).toEqual({ libraryVersion: 1, order: [], activeId: null });
  });
});

describe("thumbnails: loadAll and saveThumbnail", () => {
  const thumb = (text: string) => new Blob([text], { type: "image/jpeg" });

  it("loadAll brings back the saved thumbnails, by photo, and none for photos without one", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo("a.jpg"));
    await saveActive(db.kv, "b", photo("b.jpg"));
    await saveIndex(db.kv, ["a", "b"], "a");
    await writeThumbnail(db.kv, "b", thumb("b-small"));
    const loaded = await loadAll(db.kv);
    expect([...(loaded?.thumbnails.keys() ?? [])]).toEqual(["b"]);
    expect(loaded?.thumbnails.get("b")?.size).toBe(7);
  });

  it("loadAll still opens everything when a thumbnail can't be read", async () => {
    const db = memoryKv({
      failOn: (op, key) => (op === "get" && key === "thumb:a" ? new Error("no") : null),
    });
    await saveActive(db.kv, "a", photo("a.jpg"));
    await writeThumbnail(db.kv, "a", thumb("x"));
    const loaded = await loadAll(db.kv);
    expect(loaded?.records.map((r) => r.id)).toEqual(["a"]);
    expect(loaded?.thumbnails.size).toBe(0);
  });

  it("saveThumbnail writes the thumbnail for a saved photo", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo("a.jpg"));
    expect(await saveThumbnail(db.kv, "a", thumb("small"))).toEqual({ ok: true });
    expect(db.data.has(thumbKey("a"))).toBe(true);
  });

  it("saveThumbnail writes nothing for a photo that is not saved, so a late one leaves no orphan", async () => {
    const db = memoryKv();
    await saveActive(db.kv, "a", photo("a.jpg"));
    await removePhoto(db.kv, "a");
    expect(await saveThumbnail(db.kv, "a", thumb("late"))).toEqual({ ok: true });
    expect(db.data.has(thumbKey("a"))).toBe(false);
  });

  it("saveThumbnail reports why it failed and never throws", async () => {
    const db = memoryKv({
      failOn: (op, key) => (op === "put" && key === "thumb:a" ? quotaError() : null),
    });
    await saveActive(db.kv, "a", photo("a.jpg"));
    expect(await saveThumbnail(db.kv, "a", thumb("small"))).toEqual({ ok: false, reason: "quota" });
  });
});

describe("keeping an old save before rewriting it (PRD R03)", () => {
  const old = { id: "a", edit: { rotation: 90 }, maskLayers: [], imageBlob: new Blob(["x"]) };
  const next = { ...old, edit: DEFAULT_EDIT_STATE } as unknown as Parameters<typeof writeRecord>[1];

  it("keeps the old edit once, without the picture", async () => {
    const { kv, data } = memoryKv();
    data.set(photoKey("a"), old);
    expect(await writeRecord(kv, next)).toEqual({ ok: true });
    await writeRecord(kv, next);
    expect(data.get(originalKey("a"))).toEqual({ id: "a", edit: { rotation: 90 }, maskLayers: [] });
  });

  it("leaves the old save untouched when the copy can't be written", async () => {
    const { kv, data } = memoryKv();
    data.set(photoKey("a"), old);
    const failing = {
      ...kv,
      put: async (key: string, value: unknown) => {
        if (key === originalKey("a")) throw quotaError();
        return kv.put(key, value);
      },
    };
    expect(await writeRecord(failing, next)).toEqual({ ok: false, reason: "quota" });
    expect(data.get(photoKey("a"))).toBe(old);
  });
});
