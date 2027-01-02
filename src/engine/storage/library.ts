/**
 * Where the photos live between visits: one record per photo, and a small index of which photos
 * there are, in what order, and which is open. See docs/filmstrip-design.md, section 4.4.
 *
 * Keys, in the same IndexedDB store the single saved photo always used:
 *   meta         { libraryVersion, order: [id...], activeId }
 *   photo:<id>   the photo and its working state (what a saved session always held)
 *   thumb:<id>   a small picture of the photo as edited (separate, so saving an edit never
 *                rewrites it, and a thumbnail never rewrites the photo)
 *   current      the OLD single saved photo. Read once and moved into the new layout, see below.
 *
 * Nothing here throws to its caller: persistence is a convenience, and a failure never interrupts
 * editing. A failure is warned about and reported in the result where the caller can use it.
 */
import { normalizeVersions, type Version } from "./versions";
import type { EditState, MaskLayer } from "@/types/editor";
import { openIdbKv, type Kv } from "./kv";
import { SESSION_SCHEMA_VERSION } from "./sessionSchema";
import { photoBlob, withBytes, type StoredPhoto } from "./sessionBlob";

/** What one photo's saved record holds. (Unchanged from the single-photo days.) */
export type SavedSession = {
  imageBlob: Blob;
  name: string;
  type: string;
  edit: EditState;
  maskLayers?: MaskLayer[];
  /** "source": strokes are relative to the source image. Absent in older saves (relative to the visible frame). */
  maskSpace?: "source";
  /** Which version of the saved shape this is. Stamped on every save; absent in older saves. */
  schemaVersion?: number;
};

export type LibraryRecord = SavedSession & { id: string };

export const LIBRARY_VERSION = 1;
export type LibraryMeta = { libraryVersion: number; order: string[]; activeId: string | null };

/**
 * The id the old single saved photo gets when it is moved into the library. It is fixed, not
 * random, on purpose: two moves running at once (the page mounts its editor twice in development,
 * and two tabs can open together) then write identical records instead of two different ones.
 */
export const LEGACY_PHOTO_ID = "migrated";
const legacyId = () => LEGACY_PHOTO_ID;

export const META_KEY = "meta";
export const LEGACY_KEY = "current";
export const photoKey = (id: string) => `photo:${id}`;
export const thumbKey = (id: string) => `thumb:${id}`;
export const versionsKey = (id: string) => `versions:${id}`;
const assetPrefix = (photoId: string) => `asset:${photoId}:`;
export const assetKey = (photoId: string, assetId: string) => assetPrefix(photoId) + assetId;

export type SaveResult = { ok: true } | { ok: false; reason: "quota" | "failed" };

/** A random id for a photo. `crypto.randomUUID` only exists on secure pages, so fall back. */
export function newPhotoId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

// ---------------------------------------------------------------------------------------------
// The index

/** The index, or null when there is none or it is unusable (then it can be rebuilt). */
export async function readMeta(kv: Kv): Promise<LibraryMeta | null> {
  const raw = await kv.get(META_KEY);
  if (!isRecord(raw) || !Array.isArray(raw["order"])) return null;
  const order = raw["order"].filter((id): id is string => typeof id === "string");
  const active = raw["activeId"];
  return {
    libraryVersion: typeof raw["libraryVersion"] === "number" ? raw["libraryVersion"] : 1,
    order: [...new Set(order)],
    activeId: typeof active === "string" ? active : null,
  };
}

export async function writeMeta(kv: Kv, meta: LibraryMeta): Promise<void> {
  await kv.put(META_KEY, { ...meta, libraryVersion: LIBRARY_VERSION });
}

/** An index made from the photo records themselves, for when the index is lost or damaged. */
async function rebuildMeta(kv: Kv): Promise<LibraryMeta | null> {
  const ids = (await kv.keys())
    .filter((key) => key.startsWith("photo:"))
    .map((key) => key.slice("photo:".length))
    .sort(); // the original order is lost with the index; ids are random, so this is just stable
  return ids.length === 0
    ? null
    : { libraryVersion: LIBRARY_VERSION, order: ids, activeId: ids[0] ?? null };
}

// ---------------------------------------------------------------------------------------------
// One photo

/** The photo's record, or null when it is missing or has no usable photo in it. */
export async function readRecord(kv: Kv, id: string): Promise<LibraryRecord | null> {
  const stored = await kv.get(photoKey(id));
  if (!isRecord(stored)) return null;
  const blob = photoBlob(stored as unknown as StoredPhoto);
  if (!blob) {
    console.warn(`[pictoe] the saved photo ${id} has no usable image; ignoring it`);
    return null;
  }
  const { imageBlob: _blob, imageBytes: _bytes, ...rest } = stored;
  return { ...rest, imageBlob: blob, id } as LibraryRecord;
}

const isQuota = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  (error as { name?: string }).name === "QuotaExceededError";

export const originalKey = (id: string) => `original:${id}`;

/** Photos already known to need no copy, so that autosave doesn't read the record every time. */
const settled = new WeakMap<Kv, Set<string>>();

/**
 * Before a save made by another version of Pictoe is first rewritten, keeps its edit data as it
 * was (PRD R03). The picture itself isn't copied: rewriting doesn't change it.
 */
async function keepOriginal(kv: Kv, id: string): Promise<void> {
  const done = settled.get(kv) ?? new Set<string>();
  settled.set(kv, done);
  if (done.has(id)) return;
  const stored = await kv.get(photoKey(id));
  if (
    isRecord(stored) &&
    (stored["schemaVersion"] !== SESSION_SCHEMA_VERSION || stored["maskSpace"] !== "source") &&
    (await kv.get(originalKey(id))) === undefined
  ) {
    const { imageBlob: _blob, imageBytes: _bytes, ...rest } = stored;
    await kv.put(originalKey(id), rest);
  }
  done.add(id);
}

/**
 * Writes a photo's record. Some browsers won't store a Blob in IndexedDB in some modes (WebKit in
 * private browsing, for one) but will store the same bytes, so a failed write is tried again with
 * the bytes before it is called a failure.
 */
export async function writeRecord(kv: Kv, record: LibraryRecord): Promise<SaveResult> {
  // Without a copy of the old save, it isn't overwritten.
  try {
    await keepOriginal(kv, record.id);
  } catch (error) {
    console.warn("[pictoe] could not keep a copy of the old save:", error);
    return { ok: false, reason: isQuota(error) ? "quota" : "failed" };
  }
  const stamped = { ...record, maskSpace: "source", schemaVersion: SESSION_SCHEMA_VERSION };
  try {
    await kv.put(photoKey(record.id), stamped);
    return { ok: true };
  } catch (first) {
    if (isQuota(first)) return { ok: false, reason: "quota" };
    console.warn("[pictoe] saving the photo as a Blob failed; retrying with its bytes:", first);
  }
  try {
    await kv.put(photoKey(record.id), await withBytes(stamped));
    return { ok: true };
  } catch (second) {
    console.warn("[pictoe] could not save the photo:", second);
    return { ok: false, reason: isQuota(second) ? "quota" : "failed" };
  }
}

export async function readThumbnail(kv: Kv, id: string): Promise<Blob | null> {
  const stored = await kv.get(thumbKey(id));
  return stored instanceof Blob ? stored : null;
}

export async function writeThumbnail(kv: Kv, id: string, thumbnail: Blob): Promise<void> {
  await kv.put(thumbKey(id), thumbnail);
}

// ---------------------------------------------------------------------------------------------
// Pictures used by image layers, stored once each as bytes. See docs/image-layer-storage.md.

export async function saveAsset(
  kv: Kv,
  photoId: string,
  assetId: string,
  blob: Blob,
): Promise<SaveResult> {
  try {
    const record = { type: blob.type, bytes: await blob.arrayBuffer() };
    await kv.put(assetKey(photoId, assetId), record);
    return { ok: true };
  } catch (error) {
    console.warn("[pictoe] could not save a picture:", error);
    return { ok: false, reason: isQuota(error) ? "quota" : "failed" };
  }
}

/** The stored pictures among `ids`. One that is missing or unreadable is simply not there. */
export async function readAssets(kv: Kv, photoId: string, ids: readonly string[]) {
  const found = new Map<string, Blob>();
  for (const id of ids) {
    const stored = await kv.get(assetKey(photoId, id));
    if (isRecord(stored) && stored["bytes"] instanceof ArrayBuffer) {
      found.set(id, new Blob([stored["bytes"]], { type: String(stored["type"]) }));
    }
  }
  return found;
}

/**
 * Called when a photo is opened: deletes its pictures that nothing names any more (not `inUse`,
 * not the saved edit, not a Version), and returns the ones in use. Any failed read throws before
 * a single delete.
 */
export async function openStoredAssets(kv: Kv, photoId: string, inUse: readonly string[]) {
  const prefix = assetPrefix(photoId);
  const keys = (await kv.keys()).filter((key) => key.startsWith(prefix));
  if (keys.length > 0) {
    const versions = normalizeVersions(await kv.get(versionsKey(photoId)));
    const record = await kv.get(photoKey(photoId));
    const edits = [...versions.map((v) => v.edit), isRecord(record) ? record["edit"] : null];
    const named = new Set(inUse);
    for (const edit of edits) {
      if (!isRecord(edit) || !Array.isArray(edit["overlays"])) continue;
      for (const layer of edit["overlays"] as unknown[]) {
        if (isRecord(layer) && typeof layer["assetId"] === "string") named.add(layer["assetId"]);
      }
    }
    for (const key of keys) {
      if (!named.has(key.slice(prefix.length))) await kv.delete(key);
    }
  }
  return readAssets(kv, photoId, inUse);
}

const deleteAssets = async (kv: Kv, photoId: string) => {
  const prefix = assetPrefix(photoId);
  const keys = (await kv.keys()).filter((key) => key.startsWith(prefix));
  await Promise.allSettled(keys.map((key) => kv.delete(key)));
};

/** Removes a photo, its thumbnail, and its place in the index. */
export async function removePhoto(kv: Kv, id: string): Promise<void> {
  await kv.delete(photoKey(id));
  await kv.delete(thumbKey(id));
  await kv.delete(versionsKey(id));
  await kv.delete(originalKey(id));
  await deleteAssets(kv, id);
  settled.get(kv)?.delete(id);
  const meta = await readMeta(kv);
  if (meta) {
    const order = meta.order.filter((other) => other !== id);
    await writeMeta(kv, {
      ...meta,
      order,
      activeId: meta.activeId === id ? (order[0] ?? null) : meta.activeId,
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Moving the old single saved photo into this layout

/**
 * If the library has no index but the old single saved photo is there, makes a library of one from
 * it. The order is what keeps a person's photo safe: write the new records, read them back, and
 * only then delete the old one. If any step fails, the new records are removed again and the old
 * photo is left exactly as it was (and loadActive still opens it from there).
 *
 * Returns true when it moved a photo.
 */
export async function migrateLegacy(kv: Kv, makeId: () => string = legacyId): Promise<boolean> {
  if (await readMeta(kv)) return false;
  const legacy = await kv.get(LEGACY_KEY);
  if (!isRecord(legacy)) return false;
  if (!photoBlob(legacy as unknown as StoredPhoto)) {
    console.warn("[pictoe] the saved session has no usable photo; ignoring it");
    return false;
  }

  const id = makeId();
  // Copied as it is stored (a Blob, or bytes where a browser can't store a Blob), so the move
  // can't fail where the original save succeeded.
  const record = { ...legacy, id };
  const meta: LibraryMeta = { libraryVersion: LIBRARY_VERSION, order: [id], activeId: id };
  try {
    await kv.put(photoKey(id), record);
    await writeMeta(kv, meta);
    // Read back what was written before trusting it enough to delete the original.
    const back = await readRecord(kv, id);
    const backMeta = await readMeta(kv);
    if (!back || backMeta?.order.length !== 1 || backMeta.order[0] !== id) {
      throw new Error("the moved photo did not read back");
    }
    await kv.delete(LEGACY_KEY);
    return true;
  } catch (error) {
    console.warn(
      "[pictoe] could not move the saved photo into the library; keeping it as it was:",
      error,
    );
    // Take back what was half-written, but only while the old photo is still there. If it is
    // gone, a move running alongside this one finished, and what is there is its work, not ours.
    const oldPhotoRemains = await kv.get(LEGACY_KEY).then(
      (value) => value !== undefined,
      () => true,
    );
    if (oldPhotoRemains) await Promise.allSettled([kv.delete(photoKey(id)), kv.delete(META_KEY)]);
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// What the app uses

export type LoadedPhoto = { id: string; record: LibraryRecord };

/**
 * The photo that was open, ready to restore. Moves an old single saved photo in first. Falls back
 * to the first photo that can still be read if the open one can't, and to the old single saved
 * photo if moving it failed.
 */
export async function loadActive(
  kv: Kv,
  makeId: () => string = legacyId,
): Promise<LoadedPhoto | null> {
  await migrateLegacy(kv, makeId);

  let meta = await readMeta(kv);
  if (meta && meta.libraryVersion > LIBRARY_VERSION) {
    console.warn(
      "[pictoe] the library was saved by a newer version; opening what this version understands",
    );
  }
  if (!meta) meta = await rebuildMeta(kv);

  if (meta) {
    // An old single saved photo that lingers beside a working library is stale: tidy it away.
    if ((await kv.get(LEGACY_KEY)) !== undefined) await kv.delete(LEGACY_KEY).catch(() => {});
    const candidates = [...new Set([...(meta.activeId ? [meta.activeId] : []), ...meta.order])];
    for (const id of candidates) {
      const record = await readRecord(kv, id);
      if (record) return { id, record };
    }
    return null;
  }

  // No library, and moving the old photo failed: open it from where it is. Its first save in the
  // new layout moves it for real.
  const legacy = await kv.get(LEGACY_KEY);
  const blob = isRecord(legacy) ? photoBlob(legacy as unknown as StoredPhoto) : null;
  if (!isRecord(legacy) || !blob) return null;
  const id = makeId();
  const { imageBlob: _blob, imageBytes: _bytes, ...rest } = legacy;
  return { id, record: { ...rest, imageBlob: blob, id } as LibraryRecord };
}

/** Saves the open photo's record, and records it in the index as the open one. */
export async function saveActive(kv: Kv, id: string, session: SavedSession): Promise<SaveResult> {
  const result = await writeRecord(kv, { ...session, id });
  if (!result.ok) return result;
  try {
    const meta = (await readMeta(kv)) ?? {
      libraryVersion: LIBRARY_VERSION,
      order: [],
      activeId: null,
    };
    const order = meta.order.includes(id) ? meta.order : [...meta.order, id];
    if (order !== meta.order || meta.activeId !== id || meta.libraryVersion !== LIBRARY_VERSION) {
      await writeMeta(kv, { libraryVersion: LIBRARY_VERSION, order, activeId: id });
      // The new layout now holds this photo, so an old single saved photo is stale. Tidying it
      // away is best effort: the photo itself is saved either way.
      await kv.delete(LEGACY_KEY).catch(() => {});
    }
    return { ok: true };
  } catch (error) {
    console.warn("[pictoe] could not update the library index:", error);
    return { ok: false, reason: isQuota(error) ? "quota" : "failed" };
  }
}

/**
 * Writes the index: which photos there are, in what order, and which is open. An old single saved
 * photo is stale once the index exists, so tidying it away is best effort.
 */
export async function saveIndex(
  kv: Kv,
  order: readonly string[],
  activeId: string | null,
): Promise<SaveResult> {
  try {
    await writeMeta(kv, { libraryVersion: LIBRARY_VERSION, order: [...new Set(order)], activeId });
    await kv.delete(LEGACY_KEY).catch(() => {});
    return { ok: true };
  } catch (error) {
    console.warn("[pictoe] could not update the library index:", error);
    return { ok: false, reason: isQuota(error) ? "quota" : "failed" };
  }
}

/**
 * Saves photos that were just added, then the index that names them. If one can't be saved, the
 * ones already written by this call are taken back, so a failed add leaves no orphan records
 * behind (records the index doesn't know about take up room and are never shown).
 */
export async function saveAdded(
  kv: Kv,
  records: readonly LibraryRecord[],
  order: readonly string[],
  activeId: string | null,
): Promise<SaveResult> {
  const written: string[] = [];
  for (const record of records) {
    const result = await writeRecord(kv, record);
    if (!result.ok) {
      await Promise.allSettled(written.map((id) => kv.delete(photoKey(id))));
      return result;
    }
    written.push(record.id);
  }
  return saveIndex(kv, order, activeId);
}

/**
 * Removes one photo and its thumbnail, then writes the index as the caller now has it (the order
 * without this photo, and whichever photo is open next).
 */
export async function removeStored(
  kv: Kv,
  id: string,
  order: readonly string[],
  activeId: string | null,
): Promise<SaveResult> {
  await Promise.allSettled(
    [photoKey(id), thumbKey(id), versionsKey(id), originalKey(id)].map((key) => kv.delete(key)),
  );
  await deleteAssets(kv, id).catch(() => {}); // left behind only takes up room
  return saveIndex(
    kv,
    order.filter((other) => other !== id),
    activeId,
  );
}

/**
 * Saves a photo's thumbnail. A thumbnail for a photo that is not saved (it was just removed) is
 * not written, so a late thumbnail can't leave a record behind that nothing will ever show or delete.
 */
export async function saveThumbnail(kv: Kv, id: string, thumbnail: Blob): Promise<SaveResult> {
  try {
    if (!(await kv.keys()).includes(photoKey(id))) return { ok: true };
    await writeThumbnail(kv, id, thumbnail);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: isQuota(error) ? "quota" : "failed" };
  }
}

export type LoadedLibrary = {
  /** Every photo that could be read, in strip order. */
  records: LibraryRecord[];
  /** The saved thumbnails there are, by photo id. A photo without one gets one made for it. */
  thumbnails: Map<string, Blob>;
  /** The one that was open (always one of `records`). */
  activeId: string;
};

/**
 * Every saved photo, ready to put back in the library, with the one that was open named. Built
 * on loadActive, so it moves an old single saved photo in first and keeps all its fallbacks;
 * photos that can't be read are left out rather than stopping the others from opening.
 */
export async function loadAll(
  kv: Kv,
  makeId: () => string = legacyId,
): Promise<LoadedLibrary | null> {
  const active = await loadActive(kv, makeId);
  if (!active) return null;
  const meta = (await readMeta(kv)) ?? (await rebuildMeta(kv));
  const records: LibraryRecord[] = [];
  for (const id of meta?.order ?? []) {
    if (id === active.id) records.push(active.record);
    else {
      const record = await readRecord(kv, id);
      if (record) records.push(record);
    }
  }
  // The open photo might not be in the index (an old saved photo opened where it is).
  if (!records.some((r) => r.id === active.id)) records.unshift(active.record);

  // A thumbnail that can't be read is simply absent: it is only a picture of the photo.
  const thumbnails = new Map<string, Blob>();
  for (const { id } of records) {
    const thumbnail = await readThumbnail(kv, id).catch(() => null);
    if (thumbnail) thumbnails.set(id, thumbnail);
  }
  return { records, thumbnails, activeId: active.id };
}

/** Removes everything: every photo, every thumbnail, the index, and any old single saved photo. */
export async function clearAll(kv: Kv): Promise<void> {
  const keys = await kv.keys();
  const ours = keys.filter(
    (key) =>
      key === META_KEY ||
      key === LEGACY_KEY ||
      key.startsWith("photo:") ||
      key.startsWith("thumb:") ||
      key.startsWith("versions:") ||
      key.startsWith("original:") ||
      key.startsWith("asset:"),
  );
  settled.delete(kv);
  await Promise.allSettled(ours.map((key) => kv.delete(key)));
}

// ---------------------------------------------------------------------------------------------
// With the real database. Each call opens, does its work and closes; none of them throws.

/**
 * One operation on the library at a time: in this page, in order, and across tabs where the browser
 * has Web Locks. Loading moves an old photo and saving updates the index; two of either at once
 * could interleave and leave the library in a state neither meant.
 */
const LOCK_NAME = "pictoe-library";
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(work: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    return locks ? await locks.request(LOCK_NAME, work) : await work();
  };
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

function withStore<T>(fallback: T, work: (kv: Kv) => Promise<T>): Promise<T> {
  return serialized(async () => {
    let kv: Kv | undefined;
    try {
      kv = await openIdbKv();
      return await work(kv);
    } catch (error) {
      console.warn("[pictoe] the saved photos could not be reached:", error);
      return fallback;
    } finally {
      kv?.close();
    }
  });
}

export const loadActivePhoto = () => withStore<LoadedPhoto | null>(null, (kv) => loadActive(kv));

export const saveActivePhoto = (id: string, session: SavedSession) =>
  withStore<SaveResult>({ ok: false, reason: "failed" }, (kv) => saveActive(kv, id, session));

export const saveStoredAsset = (photoId: string, assetId: string, blob: Blob) =>
  withStore<SaveResult>({ ok: false, reason: "failed" }, (kv) =>
    saveAsset(kv, photoId, assetId, blob),
  );

export const openAssets = (photoId: string, inUse: readonly string[]) =>
  withStore(new Map<string, Blob>(), (kv) => openStoredAssets(kv, photoId, inUse));

export const loadAssets = (photoId: string, ids: readonly string[]) =>
  withStore(new Map<string, Blob>(), (kv) => readAssets(kv, photoId, ids));

export const clearLibraryStorage = () => withStore<void>(undefined, (kv) => clearAll(kv));

export const loadLibraryPhotos = () => withStore<LoadedLibrary | null>(null, (kv) => loadAll(kv));

export const saveAddedPhotos = (
  records: readonly LibraryRecord[],
  order: readonly string[],
  activeId: string | null,
) =>
  withStore<SaveResult>({ ok: false, reason: "failed" }, (kv) =>
    saveAdded(kv, records, order, activeId),
  );

export const saveLibraryIndex = (order: readonly string[], activeId: string | null) =>
  withStore<SaveResult>({ ok: false, reason: "failed" }, (kv) => saveIndex(kv, order, activeId));

export const removeStoredPhoto = (id: string, order: readonly string[], activeId: string | null) =>
  withStore<SaveResult>({ ok: false, reason: "failed" }, (kv) =>
    removeStored(kv, id, order, activeId),
  );

export const saveLibraryThumbnail = (id: string, thumbnail: Blob) =>
  withStore<SaveResult>({ ok: false, reason: "failed" }, (kv) => saveThumbnail(kv, id, thumbnail));

export const loadVersions = (id: string) =>
  withStore<Version[]>([], async (kv) => normalizeVersions(await kv.get(versionsKey(id))));

export const saveVersions = (id: string, versions: readonly Version[]) =>
  withStore(false, async (kv) => {
    await kv.put(versionsKey(id), versions);
    return true;
  });

/** Rewrites one stored photo's edit, leaving the rest of its record as it was. */
export const saveStoredEdit = (id: string, edit: EditState) =>
  withStore<SaveResult>({ ok: false, reason: "failed" }, async (kv) => {
    const record = await readRecord(kv, id);
    return record ? writeRecord(kv, { ...record, edit }) : { ok: false, reason: "failed" };
  });
