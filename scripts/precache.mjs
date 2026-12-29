// Works out which files make up the built app, for the service worker to keep for offline use.
// Used by the Vite plugin in scripts/pwa-plugin.mjs. Plain JavaScript so the build can load it;
// unit-tested in src/pwa/precache.test.ts.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** Files the worker must not keep: itself, and server configuration that isn't part of the app. */
const LEFT_OUT = new Set([
  "/sw.js",
  "/_headers",
  "/_redirects",
  "/robots.txt",
  // A test page, not part of the app.
  "/select-trial.html",
]);

const short = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 12);

/** Every file under `dir`, as { url: "/assets/x.js", hash }, sorted by url. */
export function listFiles(dir) {
  const found = [];
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else {
        const url = "/" + relative(dir, path).split(sep).join("/");
        if (!LEFT_OUT.has(url) && !url.endsWith(".map")) {
          found.push({ url, hash: short(readFileSync(path)) });
        }
      }
    }
  };
  walk(dir);
  return found.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
}

/**
 * The page itself ("/") first, then the files. The version changes whenever any file does, which
 * is what makes browsers install a new worker and drop the old copies.
 */
export function buildPrecache(files) {
  const sorted = [...files].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  const urls = ["/", ...sorted.map((f) => f.url)];
  const version = short(sorted.map((f) => `${f.url}:${f.hash}`).join("\n"));
  return { urls, version };
}

const URL_LIST = /\/\/ PRECACHE_URLS_START[\s\S]*?\/\/ PRECACHE_URLS_END/;
const VERSION_LINE = /const VERSION = "[^"]*";/;

/** Writes the list and version into the worker's source, between its markers. Safe to repeat. */
export function injectIntoWorker(source, urls, version) {
  if (!URL_LIST.test(source)) throw new Error("sw.js has no PRECACHE_URLS markers");
  if (!VERSION_LINE.test(source)) throw new Error("sw.js has no VERSION line");
  const list = urls.map((url) => `  ${JSON.stringify(url)},`).join("\n");
  return source
    .replace(URL_LIST, () => `// PRECACHE_URLS_START\n${list}\n  // PRECACHE_URLS_END`)
    .replace(VERSION_LINE, () => `const VERSION = ${JSON.stringify(version)};`);
}
