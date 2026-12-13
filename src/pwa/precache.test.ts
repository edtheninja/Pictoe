import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildPrecache, injectIntoWorker, listFiles } from "../../scripts/precache.mjs";

/** The build step that tells the service worker which files make up the app. */

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pictoe-precache-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const write = (path: string, content: string) => {
  const full = join(dir, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
};

describe("listFiles", () => {
  it("lists the app's files with their web addresses, sorted, including nested folders", () => {
    write("assets/b.js", "b");
    write("assets/a.css", "a");
    write("icons/icon-192.png", "i");
    write("manifest.webmanifest", "{}");
    expect(listFiles(dir).map((f) => f.url)).toEqual([
      "/assets/a.css",
      "/assets/b.js",
      "/icons/icon-192.png",
      "/manifest.webmanifest",
    ]);
  });

  it("leaves out the worker itself, server settings, robots.txt and source maps", () => {
    write("sw.js", "worker");
    write("_headers", "x");
    write("_redirects", "x");
    write("robots.txt", "x");
    write("assets/app.js.map", "x");
    write("assets/app.js", "x");
    expect(listFiles(dir).map((f) => f.url)).toEqual(["/assets/app.js"]);
  });

  it("gives a file a different hash when its content changes, and the same one when it doesn't", () => {
    write("assets/a.js", "one");
    const first = listFiles(dir)[0]!.hash;
    expect(listFiles(dir)[0]!.hash).toBe(first);
    write("assets/a.js", "two");
    expect(listFiles(dir)[0]!.hash).not.toBe(first);
  });
});

describe("buildPrecache", () => {
  const files = [
    { url: "/assets/b.js", hash: "bb" },
    { url: "/assets/a.js", hash: "aa" },
  ];

  it("keeps the page itself first, then the files", () => {
    expect(buildPrecache(files).urls).toEqual(["/", "/assets/a.js", "/assets/b.js"]);
  });

  it("makes the same version however the files are ordered", () => {
    expect(buildPrecache(files).version).toBe(buildPrecache([...files].reverse()).version);
    expect(buildPrecache(files).version).toMatch(/^[0-9a-f]{12}$/);
  });

  it("changes the version when any file changes, is added or is removed", () => {
    const base = buildPrecache(files).version;
    expect(buildPrecache([{ url: "/assets/a.js", hash: "XX" }, files[0]!]).version).not.toBe(base);
    expect(buildPrecache([...files, { url: "/assets/c.js", hash: "cc" }]).version).not.toBe(base);
    expect(buildPrecache([files[0]!]).version).not.toBe(base);
  });
});

describe("injectIntoWorker", () => {
  const template = readFileSync("src/pwa/sw.js", "utf8");
  const read = (source: string) => {
    // Run the worker's own top of file far enough to read what it holds.
    const sandbox = { self: { addEventListener() {} }, caches: {}, URL, Set };
    vm.runInNewContext(`${source}\n;globalThis.out = { PRECACHE_URLS, VERSION };`, sandbox);
    return (sandbox as unknown as { out: { PRECACHE_URLS: string[]; VERSION: string } }).out;
  };

  it("starts empty in the source, so development has nothing to keep", () => {
    expect(read(template)).toEqual({ PRECACHE_URLS: [], VERSION: "dev" });
  });

  it("writes the list and version so the worker sees exactly them", () => {
    const urls = ["/", "/assets/a.js", "/assets/odd name.js"];
    const out = injectIntoWorker(template, urls, "abc123");
    expect(read(out)).toEqual({ PRECACHE_URLS: urls, VERSION: "abc123" });
  });

  it("can be run again with a new list, leaving only the new one", () => {
    const once = injectIntoWorker(template, ["/", "/old.js"], "v1");
    const twice = injectIntoWorker(once, ["/", "/new.js"], "v2");
    expect(read(twice)).toEqual({ PRECACHE_URLS: ["/", "/new.js"], VERSION: "v2" });
    expect(twice.match(/PRECACHE_URLS_START/g)).toHaveLength(1);
  });

  it("changes nothing else in the worker", () => {
    const out = injectIntoWorker(template, ["/"], "v");
    const strip = (s: string) =>
      s
        .replace(/\/\/ PRECACHE_URLS_START[\s\S]*?\/\/ PRECACHE_URLS_END/, "")
        .replace(/const VERSION = "[^"]*";/, "");
    expect(strip(out)).toBe(strip(template));
  });

  it("refuses a worker whose markers are missing, rather than shipping one that keeps nothing", () => {
    expect(() => injectIntoWorker("self.x = 1;", ["/"], "v")).toThrow("PRECACHE_URLS markers");
    expect(() =>
      injectIntoWorker("// PRECACHE_URLS_START\n// PRECACHE_URLS_END", ["/"], "v"),
    ).toThrow("VERSION line");
  });
});
