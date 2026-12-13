// Writes the service worker into the built app, with the list of the app's files filled in.
//
// It has to happen inside the Vite build: the server build (Nitro) takes an inventory of the
// built files, with their sizes, when it assembles the output, and serves each file by that
// size. A file changed after the build is cut off or padded. So the worker is written as the
// last step of building the browser files, before that inventory is taken.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildPrecache, injectIntoWorker, listFiles } from "./precache.mjs";

/**
 * @param {{ template?: string }} [options] where the worker's source is (it is not in public/,
 *   so Vite doesn't copy it as it is).
 */
export function pictoeServiceWorker({ template = "src/pwa/sw.js" } = {}) {
  let publicDir = "";
  return {
    name: "pictoe-service-worker",
    apply: "build",
    configResolved(config) {
      publicDir = config.publicDir || "";
    },
    writeBundle(options) {
      // Only the browser build: the server build has no files for a browser to keep.
      if (this.environment?.name !== "client" || !options.dir) return;
      // The built files, plus the files in public/, which Vite copies to the same place but only
      // after this step.
      const built = listFiles(options.dir);
      const copied = publicDir && existsSync(publicDir) ? listFiles(publicDir) : [];
      const known = new Set(built.map((f) => f.url));
      const { urls, version } = buildPrecache([
        ...built,
        ...copied.filter((f) => !known.has(f.url)),
      ]);
      const worker = injectIntoWorker(readFileSync(template, "utf8"), urls, version);
      writeFileSync(join(options.dir, "sw.js"), worker);
      console.log(`sw.js: ${urls.length} files kept for offline use (version ${version})`);
    },
  };
}
