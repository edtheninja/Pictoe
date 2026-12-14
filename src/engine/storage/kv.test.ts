import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_EDIT_STATE } from "@/types/editor";
import { openIdbKv } from "./kv";
import {
  clearLibraryStorage,
  loadActivePhoto,
  saveActivePhoto,
  type SavedSession,
} from "./library";

/** The real database adapter, against a minimal in-memory stand-in for IndexedDB. */

type Req = { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void };
type Tx = {
  error?: unknown;
  oncomplete?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  objectStore: () => unknown;
};

function fakeIndexedDB(
  options: { failTransactions?: boolean; failOpen?: boolean; slowWrites?: boolean } = {},
) {
  const data = new Map<string, unknown>();
  const opened: { name: string; version: number | undefined }[] = [];
  const stores: string[] = [];
  const later = (fn: () => void) => queueMicrotask(fn);
  const db = {
    createObjectStore(name: string) {
      stores.push(name);
    },
    close() {},
    transaction() {
      const tx: Tx = { objectStore: () => store };
      const request = (work: () => unknown, isWrite = false) => {
        const req: Req = {};
        // Real databases take longer to write than to read; with slowWrites, a write started
        // earlier can finish after a read or a delete started later.
        const when = isWrite && options.slowWrites ? (fn: () => void) => setTimeout(fn, 5) : later;
        when(() => {
          if (options.failTransactions) {
            tx.error = new Error("the transaction failed");
            tx.onabort?.();
            return;
          }
          req.result = work();
          req.onsuccess?.();
          tx.oncomplete?.();
        });
        return req;
      };
      const store = {
        put: (value: unknown, key: string) => request(() => void data.set(key, value), true),
        get: (key: string) => request(() => data.get(key)),
        delete: (key: string) => request(() => void data.delete(key), true),
        getAllKeys: () => request(() => [...data.keys()]),
      };
      return tx;
    },
  };
  return {
    data,
    opened,
    stores,
    open(name: string, version?: number) {
      opened.push({ name, version });
      const req: Req & { onupgradeneeded?: () => void } = {};
      later(() => {
        if (options.failOpen) {
          req.error = new Error("blocked");
          req.onerror?.();
          return;
        }
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

const session = (name = "a.jpg"): SavedSession => ({
  imageBlob: new Blob(["x"]),
  name,
  type: "image/jpeg",
  edit: DEFAULT_EDIT_STATE,
});

afterEach(() => vi.unstubAllGlobals());

describe("openIdbKv", () => {
  it("opens the database and store the single saved photo always used, so no upgrade is needed", async () => {
    const idb = fakeIndexedDB();
    vi.stubGlobal("indexedDB", idb);
    const kv = await openIdbKv();
    expect(idb.opened).toEqual([{ name: "pictoe", version: 1 }]);
    expect(idb.stores).toEqual(["session"]);
    kv.close();
  });

  it("stores, reads, lists and deletes values by key", async () => {
    const idb = fakeIndexedDB();
    vi.stubGlobal("indexedDB", idb);
    const kv = await openIdbKv();
    const value = { a: 1 };
    await kv.put("one", value);
    await kv.put("two", "2");
    expect(await kv.get("one")).toBe(value);
    expect(await kv.get("missing")).toBeUndefined();
    expect((await kv.keys()).sort()).toEqual(["one", "two"]);
    await kv.delete("one");
    expect(await kv.keys()).toEqual(["two"]);
  });

  it("rejects when a transaction fails, instead of pretending it worked", async () => {
    vi.stubGlobal("indexedDB", fakeIndexedDB({ failTransactions: true }));
    const kv = await openIdbKv();
    await expect(kv.put("k", 1)).rejects.toThrow("the transaction failed");
    await expect(kv.get("k")).rejects.toThrow();
    await expect(kv.keys()).rejects.toThrow();
  });

  it("rejects when the database can't be opened", async () => {
    vi.stubGlobal("indexedDB", fakeIndexedDB({ failOpen: true }));
    await expect(openIdbKv()).rejects.toThrow("blocked");
  });
});

describe("the library with the real adapter", () => {
  it("saves, restores and clears a photo", async () => {
    vi.stubGlobal("indexedDB", fakeIndexedDB());
    expect(await loadActivePhoto()).toBeNull();
    expect(await saveActivePhoto("p1", session("held.jpg"))).toEqual({ ok: true });
    const loaded = await loadActivePhoto();
    expect(loaded).toMatchObject({ id: "p1", record: { name: "held.jpg" } });
    await clearLibraryStorage();
    expect(await loadActivePhoto()).toBeNull();
  });

  it("moves a photo saved by the previous version, in the real adapter too", async () => {
    const idb = fakeIndexedDB();
    vi.stubGlobal("indexedDB", idb);
    idb.data.set("current", { ...session("old.jpg"), schemaVersion: 1, maskSpace: "source" });
    const loaded = await loadActivePhoto();
    expect(loaded!.record.name).toBe("old.jpg");
    expect(idb.data.has("current")).toBe(false);
    expect(idb.data.has("meta")).toBe(true);
    expect([...idb.data.keys()].filter((k) => k.startsWith("photo:"))).toHaveLength(1);
  });

  it("runs one operation at a time, in the order asked: save, clear, load ends empty", async () => {
    vi.stubGlobal("indexedDB", fakeIndexedDB({ slowWrites: true }));
    // All three are started in the same moment. Without being ordered, the save's writes could land
    // after the clear's deletes and leave a photo behind.
    const saving = saveActivePhoto("p1", session());
    const clearing = clearLibraryStorage();
    const loading = loadActivePhoto();
    expect(await saving).toEqual({ ok: true });
    await clearing;
    expect(await loading).toBeNull();
    expect(await loadActivePhoto()).toBeNull();
  });

  it("opens two loads of an old saved photo at once without making two photos", async () => {
    const idb = fakeIndexedDB();
    vi.stubGlobal("indexedDB", idb);
    idb.data.set("current", { ...session("old.jpg"), schemaVersion: 1, maskSpace: "source" });
    const [first, second] = await Promise.all([loadActivePhoto(), loadActivePhoto()]);
    expect(first!.id).toBe(second!.id);
    expect([...idb.data.keys()].filter((k) => k.startsWith("photo:"))).toHaveLength(1);
    expect(idb.data.has("current")).toBe(false);
  });

  it("takes a cross-tab lock when the browser has Web Locks", async () => {
    vi.stubGlobal("indexedDB", fakeIndexedDB());
    const request = vi.fn(async (_name: string, work: () => Promise<unknown>) => work());
    vi.stubGlobal("navigator", { locks: { request } });
    await saveActivePhoto("p1", session());
    await loadActivePhoto();
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.every(([name]) => name === "pictoe-library")).toBe(true);
  });

  it("keeps going after an operation fails, so one failure doesn't block the next", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("indexedDB", {
      open() {
        throw new Error("blocked");
      },
    });
    await expect(saveActivePhoto("p1", session())).resolves.toEqual({
      ok: false,
      reason: "failed",
    });
    vi.stubGlobal("indexedDB", fakeIndexedDB());
    await expect(saveActivePhoto("p1", session())).resolves.toEqual({ ok: true });
    vi.restoreAllMocks();
  });

  it("never throws when IndexedDB is unavailable, and says it couldn't save", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("indexedDB", {
      open() {
        throw new Error("blocked");
      },
    });
    await expect(saveActivePhoto("p1", session())).resolves.toEqual({
      ok: false,
      reason: "failed",
    });
    await expect(loadActivePhoto()).resolves.toBeNull();
    await expect(clearLibraryStorage()).resolves.toBeUndefined();
    vi.restoreAllMocks();
  });

  it("never throws when every transaction fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("indexedDB", fakeIndexedDB({ failTransactions: true }));
    await expect(saveActivePhoto("p1", session())).resolves.toEqual({
      ok: false,
      reason: "failed",
    });
    await expect(loadActivePhoto()).resolves.toBeNull();
    vi.restoreAllMocks();
  });
});
