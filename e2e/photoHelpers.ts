import { expect, type Page } from "@playwright/test";
import { IMAGE, pixelAt } from "./helpers";

/**
 * Shared by the specs that work with several photos (photos.spec.ts and filmstrip.spec.ts):
 * making one-colour test photos, importing them together, finding them in the strip, and looking
 * at what is saved in the database.
 */

export const slider = (page: Page, name: string) => page.getByRole("slider", { name });
export const exposure = (page: Page) => slider(page, "Exposure");
export const photoList = (page: Page) => page.getByRole("listbox", { name: "Photos" });
/** A photo in the strip, found by its file name (its name there also says if it was edited). */
export const photoButton = (page: Page, name: string) =>
  photoList(page).getByRole("option", { name, exact: false }).first();
/** Removes a photo the way the strip does: focus it, press Delete. */
export async function removeWithDelete(page: Page, name: string) {
  await photoButton(page, name).focus();
  await page.keyboard.press("Delete");
}
export const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name: `Editing ${name} in Pictoe` });
export const closeButton = (page: Page) => page.getByRole("button", { name: "Close this photo" });

/** A plain one-colour photo, so which photo is on the canvas can be told from a pixel. */
export async function solidPng(page: Page, rgb: [number, number, number]): Promise<Buffer> {
  const base64 = await page.evaluate((rgb) => {
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 240;
    const g = c.getContext("2d")!;
    g.fillStyle = `rgb(${rgb.join(",")})`;
    g.fillRect(0, 0, 320, 240);
    return c.toDataURL("image/png").split(",")[1] ?? "";
  }, rgb);
  return Buffer.from(base64, "base64");
}

export type Photo = { name: string; buffer: Buffer };

/** Opens the app and imports the photos together, like choosing several in the file picker. */
export async function openPhotos(page: Page, photos: Photo[]) {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.setInputFiles(
    "input[type=file]",
    photos.map((p) => ({ name: p.name, mimeType: "image/png", buffer: p.buffer })),
  );
  await expect(page.locator(IMAGE)).toBeVisible();
}

export async function threePhotos(page: Page): Promise<Photo[]> {
  await page.goto("/", { waitUntil: "networkidle" });
  return [
    { name: "red.png", buffer: await solidPng(page, [200, 30, 30]) },
    { name: "green.png", buffer: await solidPng(page, [30, 200, 30]) },
    { name: "blue.png", buffer: await solidPng(page, [30, 30, 200]) },
  ];
}

/** Which of red, green or blue the middle of the canvas is, once the preview has caught up. */
export async function dominantColour(page: Page): Promise<"red" | "green" | "blue" | "other"> {
  const [r = 0, g = 0, b = 0] = await pixelAt(page, { x: 0.5, y: 0.5 });
  if (r > 120 && g < 90 && b < 90) return "red";
  if (g > 120 && r < 90 && b < 90) return "green";
  if (b > 120 && r < 90 && g < 90) return "blue";
  return "other";
}

export async function openPhoto(page: Page, name: string) {
  await photoButton(page, name).click();
  await expect(heading(page, name)).toBeVisible();
}

/** What is in the database, as the page sees it. */
export const database = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ keys: string[]; meta: { order: string[]; activeId: string | null } | null }>(
        (resolve, reject) => {
          const open = indexedDB.open("pictoe", 1);
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const store = db.transaction("session", "readonly").objectStore("session");
            const keys = store.getAllKeys();
            const meta = store.get("meta");
            store.transaction.oncomplete = () => {
              db.close();
              resolve({
                keys: (keys.result as string[]).map(String).sort(),
                meta: (meta.result as never) ?? null,
              });
            };
          };
        },
      ),
  );
export const photoRecords = async (page: Page) =>
  (await database(page)).keys.filter((k) => k.startsWith("photo:"));

/** `count` small one-colour photos named p00.png, p01.png, ... (more than fit in the strip at once). */
export async function manyPhotos(page: Page, count: number): Promise<Photo[]> {
  await page.goto("/", { waitUntil: "networkidle" });
  const photos: Photo[] = [];
  for (let i = 0; i < count; i++) {
    photos.push({
      name: `p${String(i).padStart(2, "0")}.png`,
      buffer: await solidPng(page, [(i * 12) % 256, 80, (i * 7) % 256]),
    });
  }
  return photos;
}
