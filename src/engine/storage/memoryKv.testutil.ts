import type { Kv } from "./kv";

export type KvOp = "get" | "put" | "delete" | "keys";

type Options = {
  /** Return an error to make that operation fail. `key` is null for `keys`. */
  failOn?: (op: KvOp, key: string | null) => Error | null | undefined;
  /** A write that "succeeds" but stores nothing, like a browser that silently drops it. */
  dropWrites?: (key: string) => boolean;
};

/** An in-memory stand-in for the database, that can be made to fail in exact places. */
export function memoryKv(options: Options = {}) {
  const data = new Map<string, unknown>();
  /** Every operation, in order, like "put photo:a". */
  const log: string[] = [];
  const check = (op: KvOp, key: string | null) => {
    log.push(key === null ? op : `${op} ${key}`);
    const error = options.failOn?.(op, key);
    if (error) throw error;
  };
  const kv: Kv = {
    async get(key) {
      check("get", key);
      return data.get(key);
    },
    async put(key, value) {
      check("put", key);
      if (!options.dropWrites?.(key)) data.set(key, value);
    },
    async delete(key) {
      check("delete", key);
      data.delete(key);
    },
    async keys() {
      check("keys", null);
      return [...data.keys()];
    },
    close() {},
  };
  return { kv, data, log };
}

export const quotaError = () => Object.assign(new Error("full"), { name: "QuotaExceededError" });
