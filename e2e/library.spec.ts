import { expect, test, type Page } from "@playwright/test";
import { IMAGE, makePng, openTestPhoto } from "./helpers";

/**
 * How photos are kept between visits. With one photo open the app must behave exactly as it always
 * has; underneath, the photo now lives in the library layout (docs/filmstrip-design.md). The most
 * important case is a photo saved by the previous version: it must still open, and must be moved.
 */

const slider = (page: Page, name: string) => page.getByRole("slider", { name });

/** What is in the database, as the page sees it. */
/** The saved keys without the thumbnails, which are made a little after the photo is saved. */
const withoutThumbnails = (keys: string[]) => keys.filter((k) => !k.startsWith("thumb:"));

const database = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ keys: string[]; meta: unknown }>((resolve, reject) => {
        const open = indexedDB.open("pictoe", 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const store = db.transaction("session", "readonly").objectStore("session");
          const keys = store.getAllKeys();
          const meta = store.get("meta");
          store.transaction.oncomplete = () => {
            db.close();
            resolve({ keys: (keys.result as string[]).map(String).sort(), meta: meta.result });
          };
        };
      }),
  );

/** Saves a photo the way the previous version did: one record under the key `current`. */
function saveOldStyle(page: Page, png: Buffer) {
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("pictoe", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("session");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("session", "readwrite");
        tx.objectStore("session").put(
          {
            imageBlob: new Blob([bytes], { type: "image/png" }),
            name: "old-photo.png",
            type: "image/png",
            edit: { adjustments: { exposure: 40 } },
            maskLayers: [],
            maskSpace: "source",
            schemaVersion: 1,
          },
          "current",
        );
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, png.toString("base64"));
}

test.describe("photo storage", () => {
  test("a photo saved by the previous version still opens, edit and all, and is moved to the new layout", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await saveOldStyle(page, await makePng(page, 640, 480));
    expect((await database(page)).keys).toEqual(["current"]);

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator(IMAGE)).toBeVisible();
    await expect(slider(page, "Exposure")).toHaveAttribute("aria-valuenow", "40");
    await expect(
      page.getByRole("heading", { name: "Editing old-photo.png in Pictoe" }),
    ).toBeVisible();

    // Moved: the old record is gone, and there is one photo record and an index naming it.
    await expect
      .poll(async () => (await database(page)).keys.filter((k) => k === "current").length)
      .toBe(0);
    await expect.poll(async () => (await database(page)).keys).toContain("original:migrated");
    const { keys, meta } = await database(page);
    const photos = keys.filter((k) => k.startsWith("photo:"));
    // The old edit data is kept once as it was, because this build saves a newer version of it.
    expect(keys.filter((k) => !k.startsWith("photo:") && !k.startsWith("thumb:"))).toEqual([
      "meta",
      "original:migrated",
    ]);
    expect(photos).toHaveLength(1);
    expect(meta).toMatchObject({
      libraryVersion: 1,
      order: [photos[0]!.slice("photo:".length)],
      activeId: photos[0]!.slice("photo:".length),
    });

    // And it keeps working after another reload, from the new layout alone.
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator(IMAGE)).toBeVisible();
    await expect(slider(page, "Exposure")).toHaveAttribute("aria-valuenow", "40");
    // (A thumbnail is saved beside each photo too; filmstrip.spec.ts covers those.)
    expect(withoutThumbnails((await database(page)).keys)).toEqual([
      "meta",
      "original:migrated",
      photos[0]!,
    ]);
  });

  test("a new photo and its edits are saved under its own id, and restored after a reload", async ({
    page,
  }) => {
    await openTestPhoto(page);
    await slider(page, "Exposure").focus();
    await page.keyboard.press("End");
    await expect
      .poll(async () => (await database(page)).keys.filter((k) => k.startsWith("photo:")).length, {
        timeout: 10_000,
      })
      .toBe(1);
    const { keys: allKeys, meta } = await database(page);
    const keys = withoutThumbnails(allKeys);
    expect(keys.sort()).toEqual(["meta", keys.find((k) => k.startsWith("photo:"))!].sort());
    expect((meta as { activeId: string }).activeId).toBe(
      keys.find((k) => k.startsWith("photo:"))!.slice("photo:".length),
    );

    await page.waitForTimeout(1500); // the last edit is saved a moment after it is made
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator(IMAGE)).toBeVisible();
    await expect(slider(page, "Exposure")).toHaveAttribute("aria-valuenow", "100");
    // The same photo, under the same id: reloading doesn't make a second copy.
    expect((await database(page)).keys.filter((k) => k.startsWith("photo:"))).toEqual([
      keys.find((k) => k.startsWith("photo:"))!,
    ]);
  });

  test("closing the photo removes everything saved, so a reload starts empty", async ({ page }) => {
    await openTestPhoto(page);
    await slider(page, "Exposure").focus();
    await page.keyboard.press("End");
    await expect
      .poll(async () => (await database(page)).keys.length, { timeout: 10_000 })
      .toBeGreaterThan(0);

    await page.getByRole("button", { name: "Return to import screen" }).click();
    await expect(page.locator(IMAGE)).toHaveCount(0);
    await expect.poll(async () => (await database(page)).keys).toEqual([]);

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator(IMAGE)).toHaveCount(0);
    await expect(page.locator("input[type=file]")).toBeAttached();
  });
});
