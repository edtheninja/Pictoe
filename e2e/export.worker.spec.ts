import { readFile } from "node:fs/promises";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { openTestPhoto } from "./helpers";

/**
 * Export renders and encodes in the Worker so a large export doesn't freeze the page. What has to
 * hold: the file is the same one the main thread would have made, the Worker really did the work,
 * and the page keeps running meanwhile. `?noworker` is the main-thread path, used as the reference.
 */

const tool = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const exposure = (page: Page) => page.getByRole("slider", { name: "Exposure" });

type Profile = { stage: string; samples: number }[];
const stage = (rows: Profile, name: string) => rows.find((r) => r.stage === name)?.samples ?? 0;

/**
 * A run starts from a clean browser, because the editor restores the last session on reload (so a
 * second run in the same browser would open with the photo already there).
 */
async function inFreshPage<T>(
  browser: Browser,
  baseURL: string | undefined,
  run: (page: Page) => Promise<T>,
) {
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    acceptDownloads: true,
  });
  try {
    return await run(await context.newPage());
  } finally {
    await context.close();
  }
}

async function exportWithEdits(page: Page, query: string, size?: { w: number; h: number }) {
  await openTestPhoto(page, size?.w, size?.h, query);
  // Adjust is the tool that opens first, so its sliders are already showing.
  await exposure(page).focus();
  await page.keyboard.press("End"); // a global edit
  await tool(page, "Local");
  await tool(page, "Radial");
  await exposure(page).focus();
  await page.keyboard.press("End"); // and an area, so the mask path is part of the export

  // Longest stretch the page was unable to respond during the export.
  await page.evaluate(() => {
    const w = window as unknown as { __longest: number };
    w.__longest = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__longest = Math.max(w.__longest, e.duration);
    }).observe({ type: "longtask", buffered: false });
  });

  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "PNG", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 110_000 }),
    page.getByRole("button", { name: "Save image" }).click(),
  ]);
  const file = await readFile((await download.path())!);
  const longest = await page.evaluate(() => (window as unknown as { __longest: number }).__longest);
  const profile = await page.evaluate(() =>
    (window as unknown as { __pictoeProfile: { summary(): Profile } }).__pictoeProfile.summary(),
  );
  return { file, longest, profile, picture: await pixelFingerprint(page, file) };
}

/** A fingerprint of the decoded pixels, so two PNGs compare by picture, not by encoder bytes. */
function pixelFingerprint(page: Page, file: Buffer) {
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const digest = await crypto.subtle.digest("SHA-256", pixels);
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    return `${bitmap.width}x${bitmap.height}:${hex}`;
  }, file.toString("base64"));
}

test.describe("export in the Worker", () => {
  test("is done by the Worker and gives exactly the picture the main thread would", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const viaWorker = await inFreshPage(browser, baseURL, (p) => exportWithEdits(p, "?profile"));
    expect(stage(viaWorker.profile, "worker export")).toBe(1);

    const onMainThread = await inFreshPage(browser, baseURL, (p) =>
      exportWithEdits(p, "?profile&noworker"),
    );
    expect(stage(onMainThread.profile, "worker export")).toBe(0);

    expect(viaWorker.picture).toMatch(/^800x600:/);
    expect(viaWorker.picture).toBe(onMainThread.picture);
  });

  test("the page keeps running during a large export", async ({ browser, baseURL }) => {
    test.setTimeout(300_000);
    const big = { w: 4000, h: 3000 }; // 12 MP
    const viaWorker = await inFreshPage(browser, baseURL, (p) =>
      exportWithEdits(p, "?profile", big),
    );
    expect(stage(viaWorker.profile, "worker export")).toBe(1);
    const onMainThread = await inFreshPage(browser, baseURL, (p) =>
      exportWithEdits(p, "?profile&noworker", big),
    );

    // How long the export stalls the page depends on the machine (a fast laptop saw 275 ms for
    // this photo, a slow one nearly a second), so nothing here assumes a particular speed. The
    // main-thread run only has to show that a stall was measured at all; what must hold is that
    // the Worker run is a clear improvement on it, and never a long stall in itself.
    const stalls = `longest stall (ms): Worker ${Math.round(viaWorker.longest)}, main thread ${Math.round(onMainThread.longest)}`;
    expect(onMainThread.longest, stalls).toBeGreaterThan(100);
    expect(viaWorker.longest, stalls).toBeLessThan(onMainThread.longest / 2);
    expect(viaWorker.longest, stalls).toBeLessThan(500);
  });
});
