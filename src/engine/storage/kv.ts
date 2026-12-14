/**
 * The few IndexedDB operations the library needs, behind a small interface, so the storage logic
 * (library.ts) can be tested with an in-memory stand-in that fails on demand.
 */

const DB_NAME = "pictoe";
const DB_VERSION = 1;
const STORE_NAME = "session";

export type Kv = {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
  close(): void;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Runs one request and resolves once its transaction has completed (for writes, that is durable). */
function run<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const request = work(tx.objectStore(STORE_NAME));
    let result: T;
    request.onsuccess = () => {
      result = request.result;
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error ?? request.error);
    tx.onabort = () => reject(tx.error ?? request.error);
  });
}

/** The same database and object store the single saved photo has always used: no upgrade needed. */
export async function openIdbKv(): Promise<Kv> {
  const db = await openDb();
  return {
    get: (key) => run(db, "readonly", (s) => s.get(key)),
    put: (key, value) => run(db, "readwrite", (s) => s.put(value, key)).then(() => undefined),
    delete: (key) => run(db, "readwrite", (s) => s.delete(key)).then(() => undefined),
    keys: () => run(db, "readonly", (s) => s.getAllKeys()).then((all) => all.map(String)),
    close: () => db.close(),
  };
}
