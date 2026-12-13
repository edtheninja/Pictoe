import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test as base, type Page } from "@playwright/test";
import { openTestPhoto } from "../helpers";

/**
 * Against the real production build (the service worker doesn't exist in development): the app
 * serves its own fonts, can be installed, and opens and works with no connection after one visit.
 *
 * "No connection" is real: the app is reached through a small forwarding server in this file, and
 * going offline means shutting that server down, so the browser gets a refused connection. That is
 * stricter than the browser's offline switch, which doesn't cover everything a service worker does.
 */

const APP = "http://127.0.0.1:8082";

type Site = { url: string; stop: () => Promise<void> };

async function startSite(): Promise<Site> {
  const server = http.createServer((req, res) => {
    const upstream = http.request(
      APP + (req.url ?? "/"),
      {
        method: req.method,
        headers: { ...req.headers, host: "127.0.0.1:8082" },
        agent: false, // a fresh connection each time: the app's server closes idle ones
      },
      (reply) => {
        res.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (res.headersSent) res.destroy();
      else {
        res.writeHead(502);
        res.end();
      }
    });
    req.pipe(upstream);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  let stopped = false;
  return {
    url: `http://127.0.0.1:${port}`,
    stop: async () => {
      if (stopped) return;
      stopped = true;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections(); // keep-alive connections would otherwise stay open
      });
    },
  };
}

/** `site` is a fresh address for the app; `app` is a fresh browser (so no worker carries over). */
const test = base.extend<{ site: Site; app: Page }>({
  // eslint-disable-next-line no-empty-pattern
  site: async ({}, provide) => {
    const site = await startSite();
    await provide(site);
    await site.stop();
  },
  app: async ({ browser, site }, provide) => {
    const context = await browser.newContext({ baseURL: site.url, acceptDownloads: true });
    await provide(await context.newPage());
    await context.close();
  },
});

/** Waits until the worker has installed, kept the app's files, and taken charge of the page. */
async function workerReady(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}

const filesTheWorkerKeeps = (source: string) =>
  [...source.matchAll(/^\s+"(\/[^"]*)",$/gm)].map((m) => m[1]!).sort();

test.describe("installable", () => {
  test("has a manifest and icons that browsers accept, and the browser agrees it can be installed", async ({
    app,
  }) => {
    await app.goto("/");
    await workerReady(app);

    const manifest = (await (await app.request.get("/manifest.webmanifest")).json()) as {
      name: string;
      short_name: string;
      display: string;
      start_url: string;
      scope: string;
      theme_color: string;
      icons: { src: string; sizes: string; type: string; purpose: string }[];
    };
    expect(manifest).toMatchObject({
      name: "Pictoe",
      short_name: "Pictoe",
      display: "standalone",
      start_url: "/",
      scope: "/",
      theme_color: "#0c0d0f",
    });
    expect(await app.locator('link[rel="manifest"]').getAttribute("href")).toBe(
      "/manifest.webmanifest",
    );

    // Every PNG icon exists and really is the size the manifest says.
    for (const icon of manifest.icons.filter((i) => i.type === "image/png")) {
      const response = await app.request.get(icon.src);
      expect(response.status(), icon.src).toBe(200);
      const png = await response.body();
      const [w, h] = icon.sizes.split("x").map(Number);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], icon.src).toEqual([w, h]);
    }
    expect(manifest.icons.some((i) => i.purpose === "maskable")).toBe(true);

    // Chromium's own installability check.
    const cdp = await app.context().newCDPSession(app);
    const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
    expect(installabilityErrors).toEqual([]);
  });
});

test.describe("fonts and privacy", () => {
  test("loads its own font and makes no request to any other address", async ({ app, site }) => {
    const hosts = new Set<string>();
    app.on("request", (request) => {
      const url = new URL(request.url());
      if (url.protocol.startsWith("http")) hosts.add(url.host);
    });
    await app.goto("/", { waitUntil: "networkidle" });
    await app.evaluate(() => document.fonts.ready);
    expect([...hosts]).toEqual([new URL(site.url).host]);

    // Inter was drawn from this site's own files.
    const loaded = await app.evaluate(
      () =>
        [...document.fonts].filter(
          (f) => f.family.replace(/"/g, "") === "Inter" && f.status === "loaded",
        ).length,
    );
    expect(loaded).toBeGreaterThan(0);
  });
});

test.describe("offline", () => {
  test("keeps every file the build lists, and nothing else", async ({ app }) => {
    await app.goto("/");
    await workerReady(app);
    const listed = filesTheWorkerKeeps(await (await app.request.get("/sw.js")).text());
    expect(listed).toContain("/");
    expect(listed.some((u) => u.startsWith("/assets/") && u.endsWith(".js"))).toBe(true);
    expect(listed.some((u) => u.includes("inter-latin-wght"))).toBe(true);
    expect(listed).not.toContain("/sw.js");

    const kept = await app.evaluate(async () => {
      const stores = (await caches.keys()).filter((n) => n.startsWith("pictoe-"));
      const cache = await caches.open(stores[0]!);
      return {
        stores: stores.length,
        paths: (await cache.keys()).map((r) => new URL(r.url).pathname).sort(),
      };
    });
    expect(kept.stores).toBe(1);
    expect(kept.paths).toEqual(listed);
  });

  test("opens and works with no connection after one visit", async ({ app, site }) => {
    test.setTimeout(120_000);
    await app.goto("/");
    await workerReady(app);

    await site.stop(); // the connection is really gone from here

    // Opening the app again is answered by the worker's kept copy.
    const response = await app.goto("/", { waitUntil: "load" });
    expect(response!.fromServiceWorker()).toBe(true);

    // And the app works: open a photo, edit it, save it. All of it happens in the browser.
    await openTestPhoto(app);
    const exposure = app.getByRole("slider", { name: "Exposure" });
    await exposure.focus();
    await app.keyboard.press("End");
    await expect(exposure).toHaveAttribute("aria-valuenow", "100");
    await app.getByRole("button", { name: "Export", exact: true }).click();
    await app.getByRole("button", { name: "PNG", exact: true }).click();
    const [download] = await Promise.all([
      app.waitForEvent("download"),
      app.getByRole("button", { name: "Save image" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.png$/);
  });

  test("?nosw removes the worker and everything it kept", async ({ app }) => {
    await app.goto("/");
    await workerReady(app);
    await app.goto("/?nosw");
    await expect
      .poll(() =>
        app.evaluate(async () => ({
          workers: (await navigator.serviceWorker.getRegistrations()).length,
          stores: (await caches.keys()).filter((n) => n.startsWith("pictoe-")).length,
        })),
      )
      .toEqual({ workers: 0, stores: 0 });
  });
});
