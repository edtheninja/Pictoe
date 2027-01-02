import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { IMAGE, pixelAt } from "./helpers";
import { exposure, heading, openPhoto, openPhotos, solidPng, threePhotos } from "./photoHelpers";

/**
 * Batch export of the whole session (docs/filmstrip-design.md, D8): every photo in the library is
 * written with the edit it has, not one look for all. The open photo counts with its live edit.
 */

const dialog = (page: Page) => page.getByRole("dialog", { name: "Apply a look to many photos" });

async function openBatch(page: Page) {
  await page.getByRole("button", { name: "Presets", exact: true }).click();
  await page.getByRole("button", { name: "Apply to many photos…" }).click();
  await expect(dialog(page)).toBeVisible();
}

/** The stored files of a zip, read with the format's own end record and directory. */
function readZip(zip: Buffer): { name: string; data: Buffer }[] {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const files: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < count; i++) {
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    files.push({
      name: zip.subarray(at + 46, at + 46 + nameLength).toString("utf8"),
      data: zip.subarray(start, start + size),
    });
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return files;
}

/** For each picture, red + green + blue added up at a typical pixel (the average over the picture). */
const brightness = (page: Page, files: { data: Buffer }[]) =>
  page.evaluate(
    async (base64s) => {
      const out: number[] = [];
      for (const base64 of base64s) {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0);
        const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let sum = 0;
        for (let i = 0; i < px.length; i += 4) sum += px[i]! + px[i + 1]! + px[i + 2]!;
        out.push(sum / (px.length / 4));
      }
      return out;
    },
    files.map((f) => f.data.toString("base64")),
  );

test.use({ viewport: { width: 1280, height: 800 } });

test("with one photo there is no choice to make: the dialog is the one it has always been", async ({
  page,
}) => {
  const [red] = await threePhotos(page);
  await openPhotos(page, [red!]);
  await expect(page.locator(IMAGE)).toBeVisible();
  await openBatch(page);
  await expect(dialog(page).getByText("What to save")).toHaveCount(0);
  await expect(dialog(page).getByText(/or drop them here/)).toBeVisible();
});

test("saves every photo in the session, each with its own edit", async ({ page }) => {
  await openPhotos(page, await threePhotos(page));

  // Red darker, green brighter (the open photo, so its edit is still the live one), blue untouched.
  await exposure(page).focus();
  await page.keyboard.press("Home");
  await openPhoto(page, "green.png");
  await exposure(page).focus();
  await page.keyboard.press("End");
  await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");

  await openBatch(page);
  await expect(dialog(page).getByText("What to save")).toBeVisible();
  await dialog(page)
    .getByLabel(/Every photo in this session/)
    .check();
  const list = dialog(page).getByRole("list", { name: "Photos in this session" });
  await expect(list.getByRole("listitem")).toHaveText([
    "red.png (edited)",
    "green.png (edited)",
    "blue.png",
  ]);
  await expect(dialog(page).getByRole("group", { name: "Look" })).toHaveCount(0); // no look to pick
  await dialog(page).getByRole("button", { name: "Save 3 photos" }).click();
  await expect(dialog(page).getByText("3 photos saved.")).toBeVisible({ timeout: 60_000 });

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog(page).getByRole("button", { name: "Download zip" }).click(),
  ]);
  const files = readZip(await readFile((await download.path())!));
  expect(files.map((f) => f.name)).toEqual([
    "red-pictoe.jpg",
    "green-pictoe.jpg",
    "blue-pictoe.jpg",
  ]);

  const [red, green, blue] = await brightness(page, files);
  // Each is red + green + blue at a typical pixel. The test photos are 200/30/30, 30/200/30 and
  // 30/30/200, so an untouched one is 260.
  expect(red!).toBeLessThan(160); // darkened
  expect(green!).toBeGreaterThan(300); // brightened
  expect(blue!).toBeGreaterThan(230); // left as it was
  expect(blue!).toBeLessThan(290);
});

test("the photo that is open is not changed by saving, and the choice goes back to a look for chosen photos", async ({
  page,
}) => {
  await openPhotos(page, await threePhotos(page));
  await exposure(page).focus();
  await page.keyboard.press("End");
  await openBatch(page);
  await dialog(page)
    .getByLabel(/Every photo in this session/)
    .check();
  await dialog(page)
    .getByLabel(/Photos I choose/)
    .check();
  await expect(dialog(page).getByText(/or drop them here/)).toBeVisible();
  await expect(
    dialog(page).getByRole("button", { name: "Choose photos to start", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await page.getByRole("button", { name: "Adjust", exact: true }).click(); // Presets was showing
  await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");
});

test("a picture layer is exported even when its photo was not opened in this visit", async ({
  page,
}) => {
  const [red, , blue] = await threePhotos(page);
  const yellow = await solidPng(page, [240, 230, 20]);
  await openPhotos(page, [red!, blue!]);
  await page
    .getByRole("navigation", { name: "Editing tools" })
    .getByRole("button", { name: "Layers", exact: true })
    .click();
  await page
    .getByLabel("Picture file")
    .setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: yellow });
  await expect.poll(async () => (await pixelAt(page, { x: 0.5, y: 0.5 }))[1]).toBeGreaterThan(180);
  await openPhoto(page, "blue.png");
  await page.waitForTimeout(1500); // autosave is debounced
  await page.reload({ waitUntil: "networkidle" });
  await expect(heading(page, "blue.png")).toBeVisible();

  await openBatch(page);
  await dialog(page)
    .getByLabel(/Every photo in this session/)
    .check();
  await dialog(page).getByRole("button", { name: "Save 2 photos" }).click();
  await expect(dialog(page).getByText("2 photos saved.")).toBeVisible({ timeout: 60_000 });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog(page).getByRole("button", { name: "Download zip" }).click(),
  ]);
  const files = readZip(await readFile((await download.path())!));
  const centre = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    return [...ctx.getImageData(bitmap.width / 2, bitmap.height / 2, 1, 1).data];
  }, files[0]!.data.toString("base64"));
  expect(centre[0]).toBeGreaterThan(200);
  expect(centre[1]).toBeGreaterThan(180); // yellow picture over the red photo
});
