/*
 * Pictoe's service worker: the app opens offline after the first visit, and can be installed.
 *
 * What it does, and the limits that keep it safe:
 *  - On install it downloads the app's own files (the list is written into this file by the build,
 *    see scripts/precache.mjs) and keeps them.
 *  - Opening the app asks the network first, and uses the kept copy only when the network can't
 *    answer (offline, too slow, or a server error), so a new version always wins when online.
 *  - It only ever touches GET requests to this site's own address. Everything else (the optional
 *    cloud service, any other site) goes straight to the network, untouched and never stored.
 *  - A new version waits until the old one's tabs are closed, so open pages never get a mixture
 *    of old and new files.
 */

/* The build writes the file list and version below (scripts/precache.mjs); development sees an empty list. */
const PRECACHE_URLS = [
  // PRECACHE_URLS_START
  // PRECACHE_URLS_END
];
const VERSION = "dev";

const CACHE_PREFIX = "pictoe-";
const CACHE = CACHE_PREFIX + VERSION;
/** The page every navigation falls back to: the app has one screen. */
const SHELL = "/";
/** How long the network gets to answer a page load before the kept copy is used. */
const NAVIGATION_TIMEOUT_MS = 4000;

const precached = new Set(PRECACHE_URLS);

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        PRECACHE_URLS.map(async (url) => {
          // "reload": fetch fresh, not from the browser's own cache, so a new version is whole.
          const response = await fetch(new Request(url, { cache: "reload" }));
          if (!response.ok) throw new Error(`Could not keep ${url} (${response.status})`);
          await cache.put(url, response);
        }),
      );
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        // Only our own old versions; another app on this address keeps its caches.
        if (name.startsWith(CACHE_PREFIX) && name !== CACHE) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function openPage(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await withTimeout(fetch(request), NAVIGATION_TIMEOUT_MS);
    // A server error isn't a page worth showing when a good copy is kept. A 404 is a real answer.
    if (response.status < 500) return response;
    return (await cache.match(SHELL, { ignoreSearch: true })) ?? response;
  } catch {
    return (await cache.match(SHELL, { ignoreSearch: true })) ?? Response.error();
  }
}

async function keptFile(request, path) {
  const cache = await caches.open(CACHE);
  return (await cache.match(path)) ?? fetch(request);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // the cloud service, fonts, anything else
  if (request.mode === "navigate") {
    event.respondWith(openPage(request));
  } else if (precached.has(url.pathname)) {
    event.respondWith(keptFile(request, url.pathname));
  }
});
