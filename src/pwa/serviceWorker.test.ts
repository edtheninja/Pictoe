import { readFileSync } from "node:fs";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { injectIntoWorker } from "../../scripts/precache.mjs";

/**
 * public/sw.js, run for real in a sandbox against a stand-in for the browser's cache and network.
 * What matters here is what it keeps, what it serves when, and, as much, what it leaves alone.
 */

const ORIGIN = "https://pictoe.test";
const URLS = ["/", "/assets/app-1.js", "/assets/app-1.css", "/icons/icon-192.png"];

/** Keys are "pathname + search" of an address on this site. */
class FakeCache {
  readonly entries = new Map<string, Response>();
  private key(input: string | { url: string }, ignoreSearch = false) {
    const url = new URL(typeof input === "string" ? input : input.url, ORIGIN);
    return ignoreSearch ? url.pathname : url.pathname + url.search;
  }
  async put(input: string | { url: string }, response: Response) {
    this.entries.set(this.key(input), response);
  }
  async match(input: string | { url: string }, options?: { ignoreSearch?: boolean }) {
    const wanted = this.key(input, options?.ignoreSearch);
    for (const [key, response] of this.entries) {
      if ((options?.ignoreSearch ? key.split("?")[0] : key) === wanted) return response.clone();
    }
    return undefined;
  }
}

class FakeCaches {
  readonly stores = new Map<string, FakeCache>();
  async open(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache());
    return this.stores.get(name)!;
  }
  async keys() {
    return [...this.stores.keys()];
  }
  async delete(name: string) {
    return this.stores.delete(name);
  }
}

type Handler = (event: Record<string, unknown>) => void;
type Network = (request: { url: string }) => Promise<Response>;

function loadWorker(options: { urls?: string[]; version?: string; network?: Network } = {}) {
  const handlers = new Map<string, Handler>();
  const caches = new FakeCaches();
  const network = vi.fn<Network>(options.network ?? (async () => new Response("from network")));
  const self = {
    addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
    location: { origin: ORIGIN },
    clients: { claim: vi.fn(async () => {}) },
    skipWaiting: vi.fn(),
  };
  // A request made inside the worker may use a short address, which means "on this site".
  class SiteRequest extends Request {
    constructor(input: string, init?: RequestInit) {
      super(new URL(input, ORIGIN).href, init);
    }
  }
  const source = injectIntoWorker(
    readFileSync("src/pwa/sw.js", "utf8"),
    options.urls ?? URLS,
    options.version ?? "v1",
  );
  vm.runInNewContext(source, {
    self,
    caches,
    fetch: network,
    Request: SiteRequest,
    Response,
    URL,
    Set,
    Promise,
    Error,
    setTimeout,
    clearTimeout,
  });

  const run = async (type: string, extra: Record<string, unknown> = {}) => {
    let waiting: Promise<unknown> = Promise.resolve();
    handlers.get(type)!({ waitUntil: (p: Promise<unknown>) => (waiting = p), ...extra });
    await waiting;
  };
  /** Sends a request through the worker. null: the worker left it alone (the browser handles it). */
  const request = async (init: { url: string; method?: string; mode?: string }) => {
    const respondWith = vi.fn();
    handlers.get("fetch")!({
      request: { method: "GET", mode: "cors", ...init },
      respondWith,
    });
    return respondWith.mock.calls.length
      ? ((await respondWith.mock.calls[0]![0]) as Response)
      : null;
  };
  const page = (path = "/") => request({ url: ORIGIN + path, mode: "navigate" });
  const cache = (name = "pictoe-v1") => caches.open(name);
  return { run, request, page, cache, caches, network, self };
}

const ok = (body: string, status = 200) => new Response(body, { status });
const text = async (response: Response | null) => (response ? await response.text() : null);

/** Gives every kept file the body "kept <url>". */
function networkFor(files: Record<string, string>, fallthrough?: Network): Network {
  return async (request) => {
    const path = new URL(request.url).pathname;
    if (path in files) return ok(files[path]!);
    return fallthrough ? fallthrough(request) : ok("from network");
  };
}

afterEach(() => vi.useRealTimers());

describe("install", () => {
  it("keeps the page and every file, fetched fresh rather than from the browser's cache", async () => {
    const w = loadWorker({
      network: networkFor(Object.fromEntries(URLS.map((u) => [u, `kept ${u}`]))),
    });
    await w.run("install");
    const kept = await w.cache();
    expect([...kept.entries.keys()].sort()).toEqual([...URLS].sort());
    expect(await text((await kept.match("/assets/app-1.js")) ?? null)).toBe(
      "kept /assets/app-1.js",
    );
    for (const [request] of w.network.mock.calls) {
      expect((request as unknown as Request).cache).toBe("reload");
    }
  });

  it("fails, so the old version stays in charge, if any file can't be fetched", async () => {
    const w = loadWorker({
      network: async (request) =>
        new URL(request.url).pathname === "/assets/app-1.css" ? ok("gone", 404) : ok("fine"),
    });
    await expect(w.run("install")).rejects.toThrow("/assets/app-1.css");
  });

  it("fails, rather than keeping a half-written copy as complete, if the network drops", async () => {
    const w = loadWorker({
      network: async () => {
        throw new TypeError("offline");
      },
    });
    await expect(w.run("install")).rejects.toThrow("offline");
  });

  it("keeps each version in its own store, named for the version", async () => {
    const w = loadWorker({ version: "abc" });
    await w.run("install");
    expect(await w.caches.keys()).toEqual(["pictoe-abc"]);
  });
});

describe("activate", () => {
  it("removes Pictoe's older stores, but never another app's, then takes charge of open pages", async () => {
    const w = loadWorker({ version: "new" });
    await w.caches.open("pictoe-old");
    await w.caches.open("pictoe-new");
    await w.caches.open("someone-elses-cache");
    await w.run("activate");
    expect((await w.caches.keys()).sort()).toEqual(["pictoe-new", "someone-elses-cache"]);
    expect(w.self.clients.claim).toHaveBeenCalledTimes(1);
  });
});

describe("a new version", () => {
  it("only takes over early when a page asks it to", async () => {
    const w = loadWorker();
    await w.run("install");
    expect(w.self.skipWaiting).not.toHaveBeenCalled(); // waits for the old version's tabs to close
    await w.run("message", { data: "SOMETHING_ELSE" });
    expect(w.self.skipWaiting).not.toHaveBeenCalled();
    await w.run("message", { data: "SKIP_WAITING" });
    expect(w.self.skipWaiting).toHaveBeenCalledTimes(1);
  });
});

describe("what it leaves alone", () => {
  it("lets anything but a GET go straight to the network", async () => {
    const w = loadWorker();
    expect(await w.request({ url: ORIGIN + "/assets/app-1.js", method: "POST" })).toBeNull();
    expect(await w.request({ url: ORIGIN + "/", method: "PUT", mode: "navigate" })).toBeNull();
  });

  it("never touches another address: the cloud service, other sites, fonts", async () => {
    const w = loadWorker();
    for (const url of [
      "http://127.0.0.1:8787/jobs",
      "https://api.example.com/health",
      "https://fonts.googleapis.com/css2",
      "https://cdn.example.com/assets/app-1.js", // same path as a kept file, different site
    ]) {
      expect(await w.request({ url }), url).toBeNull();
      expect(await w.request({ url, mode: "navigate" }), url).toBeNull();
    }
    expect(w.network).not.toHaveBeenCalled();
  });

  it("lets this site's other requests go through unchanged, and keeps nothing from them", async () => {
    const w = loadWorker();
    await w.run("install");
    const before = (await w.cache()).entries.size;
    expect(await w.request({ url: ORIGIN + "/api/anything" })).toBeNull();
    expect(await w.request({ url: ORIGIN + "/assets/not-in-the-list.js" })).toBeNull();
    expect((await w.cache()).entries.size).toBe(before);
  });
});

describe("kept files", () => {
  it("serves them from the kept copy without asking the network", async () => {
    const w = loadWorker({
      network: networkFor({ "/assets/app-1.js": "kept js" }),
    });
    await w.run("install");
    w.network.mockClear();
    expect(await text(await w.request({ url: ORIGIN + "/assets/app-1.js" }))).toBe("kept js");
    expect(w.network).not.toHaveBeenCalled();
  });

  it("asks the network for a listed file that isn't kept yet, rather than failing", async () => {
    const w = loadWorker();
    expect(await text(await w.request({ url: ORIGIN + "/assets/app-1.css" }))).toBe("from network");
    expect(w.network).toHaveBeenCalledTimes(1);
  });
});

describe("opening the app", () => {
  const withKeptPage = async (network?: Network) => {
    const w = loadWorker({
      network: network ?? networkFor({ "/": "kept page" }),
    });
    await w.run("install");
    return w;
  };

  it("uses the network when it answers, so a new version always wins online", async () => {
    const w = await withKeptPage();
    w.network.mockImplementation(async () => ok("fresh page"));
    expect(await text(await w.page("/"))).toBe("fresh page");
  });

  it("uses the kept page when offline, whatever the address or query", async () => {
    const w = await withKeptPage();
    w.network.mockRejectedValue(new TypeError("offline"));
    expect(await text(await w.page("/"))).toBe("kept page");
    expect(await text(await w.page("/?profile&noworker"))).toBe("kept page");
    expect(await text(await w.page("/some/other/place"))).toBe("kept page");
  });

  it("uses the kept page when the server is failing, but not for a real 404", async () => {
    const w = await withKeptPage();
    for (const status of [500, 502, 503, 504]) {
      w.network.mockImplementation(async () => ok("server error", status));
      expect(await text(await w.page("/")), String(status)).toBe("kept page");
    }
    w.network.mockImplementation(async () => ok("no such page", 404));
    expect(await text(await w.page("/missing"))).toBe("no such page");
  });

  it("gives up waiting on a slow network after a few seconds and uses the kept page", async () => {
    vi.useFakeTimers();
    const w = await withKeptPage();
    w.network.mockImplementation(() => new Promise<Response>(() => {})); // never answers
    const pending = w.page("/");
    await vi.advanceTimersByTimeAsync(3999);
    let settled = false;
    void pending.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(await text(await pending)).toBe("kept page");
  });

  it("shows the browser's own offline page, and doesn't invent one, when nothing is kept", async () => {
    const w = loadWorker({
      network: async () => {
        throw new TypeError("offline");
      },
    });
    const response = await w.page("/");
    expect(response!.type).toBe("error");
  });

  it("passes a server error through when there is no kept page to use instead", async () => {
    const w = loadWorker({ network: async () => ok("server error", 503) });
    const response = await w.page("/");
    expect(response!.status).toBe(503);
  });
});
