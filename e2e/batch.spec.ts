import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { makePng, openTestPhoto } from "./helpers";

/**
 * Batch export, as a person uses it: Presets, "Apply to many photos…", choose photos, pick a look,
 * and get a zip. Checks what is in the zip (names, sizes, the look really applied), that nothing
 * can start without photos, that a bad photo is skipped without stopping the rest, and that
 * Cancel works. The open photo in the editor must never be touched.
 */

const tool = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const dialog = (page: Page) => page.getByRole("dialog", { name: "Apply a look to many photos" });
const choose = (page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) =>
  page.getByLabel("Choose photos").setInputFiles(files);
const png = (name: string, buffer: Buffer) => ({ name, mimeType: "image/png", buffer });

async function openBatch(page: Page) {
  await openTestPhoto(page);
  await tool(page, "Presets");
  await page.getByRole("button", { name: "Apply to many photos…" }).click();
  await expect(dialog(page)).toBeVisible();
}

/** Reads the stored files out of a zip, following the format's own end record and directory. */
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

test.describe("batch export", () => {
  test("applies a look to every photo and hands back a zip", async ({ page }) => {
    await openBatch(page);
    const first = await makePng(page, 800, 600);
    const second = await makePng(page, 640, 480);
    await choose(page, [
      png("beach.png", first),
      png("city.png", second),
      png("beach.png", await makePng(page, 800, 400)), // same name, a different photo
      { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not a photo") },
    ]);

    await expect(dialog(page).getByText("3 photos chosen")).toBeVisible();
    await expect(
      page.getByRole("list", { name: "Left out" }).getByText("notes.txt was left out."),
    ).toBeVisible();

    await dialog(page).getByLabel("Moody B&W").check();
    await dialog(page).getByRole("button", { name: "50%", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Apply to 3 photos" }).click();

    await expect(dialog(page).getByText("3 photos saved.")).toBeVisible({ timeout: 60_000 });
    const results = page.getByRole("list", { name: "Results" });
    await expect(results.getByText("beach-pictoe.jpg")).toBeVisible();
    await expect(results.getByText("beach-pictoe-2.jpg")).toBeVisible(); // not overwritten

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog(page).getByRole("button", { name: "Download zip" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^pictoe-batch-\d{4}-\d{2}-\d{2}\.zip$/);
    const files = readZip(await readFile((await download.path())!));
    expect(files.map((f) => f.name)).toEqual([
      "beach-pictoe.jpg",
      "city-pictoe.jpg",
      "beach-pictoe-2.jpg",
    ]);

    // Real JPEGs, at half size, in black and white: the look was applied to the pixels.
    const looks = await page.evaluate(
      async (base64s) => {
        const out: { width: number; height: number; chroma: number }[] = [];
        for (const base64 of base64s) {
          const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
          const canvas = document.createElement("canvas");
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(bitmap, 0, 0);
          const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let chroma = 0;
          for (let i = 0; i < px.length; i += 4) {
            chroma = Math.max(
              chroma,
              Math.abs(px[i]! - px[i + 1]!),
              Math.abs(px[i + 1]! - px[i + 2]!),
            );
          }
          out.push({ width: bitmap.width, height: bitmap.height, chroma });
        }
        return out;
      },
      files.map((f) => f.data.toString("base64")),
    );
    expect(files.every((f) => f.data[0] === 0xff && f.data[1] === 0xd8)).toBe(true);
    expect(looks.map(({ width, height }) => [width, height])).toEqual([
      [400, 300],
      [320, 240],
      [400, 200],
    ]);
    for (const { chroma } of looks) expect(chroma).toBeLessThan(25); // grey, not the coloured original

    // The photo open in the editor was never touched.
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  });

  test("nothing starts until there are photos and a usable size", async ({ page }) => {
    await openBatch(page);
    const start = dialog(page).getByRole("button", { name: /^(Choose photos to start|Apply to)/ });
    await expect(start).toBeDisabled();
    await expect(start).toHaveText("Choose photos to start");

    // Only unsupported files: they are named, and there is still nothing to run.
    await choose(page, [
      { name: "doc.pdf", mimeType: "application/pdf", buffer: Buffer.from("x") },
    ]);
    await expect(page.getByRole("list", { name: "Left out" })).toContainText(
      "doc.pdf was left out",
    );
    await expect(start).toBeDisabled();

    await choose(page, [png("a.png", await makePng(page, 400, 300))]);
    await expect(start).toBeEnabled();
    await expect(start).toHaveText("Apply to 1 photo");

    await dialog(page).getByRole("button", { name: "Longest side", exact: true }).click();
    const side = dialog(page).getByLabel("Longest side in pixels");
    await side.fill("abc");
    await expect(start).toBeDisabled();
    await expect(dialog(page).getByText("Enter a whole number of pixels.")).toBeVisible();
    await side.fill("200");
    await expect(start).toBeEnabled();

    await dialog(page).getByRole("button", { name: "Clear list" }).click();
    await expect(start).toBeDisabled();
  });

  test("a photo that can't be opened is skipped, and the rest are still saved", async ({
    page,
  }) => {
    await openBatch(page);
    const broken = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from("this is not really a picture"),
    ]);
    await choose(page, [png("good.png", await makePng(page, 400, 300)), png("broken.png", broken)]);
    await dialog(page).getByText("File names", { exact: true }).click();
    await expect(page.getByRole("list", { name: "File names" })).toContainText("good-pictoe.jpg");
    await dialog(page)
      .getByRole("button", { name: /^Apply to 2 photos/ })
      .click();

    await expect(dialog(page).getByText("1 photo saved, 1 skipped.")).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByRole("list", { name: "Results" })).toContainText(
      "broken.png was skipped. Pictoe couldn't open this image.",
    );
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog(page).getByRole("button", { name: "Download zip" }).click(),
    ]);
    expect(readZip(await readFile((await download.path())!)).map((f) => f.name)).toEqual([
      "good-pictoe.jpg",
    ]);

    // Retrying runs the failed photo only; the finished one stays as it was.
    await dialog(page).getByRole("button", { name: "Retry 1 failed" }).click();
    await expect(dialog(page).getByText("1 photo saved, 1 skipped.")).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByRole("list", { name: "Results" }).getByRole("listitem")).toHaveCount(2);
  });

  test("cannot be closed while running, and Cancel stops it but keeps what is done", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openBatch(page);
    const big = await makePng(page, 4000, 3000);
    await choose(
      page,
      Array.from({ length: 5 }, (_, i) => png(`big-${i + 1}.png`, big)).map((f, i) => ({
        ...f,
        // the same bytes under different names would be one photo; the name tells them apart
        name: `big-${i + 1}.png`,
      })),
    );
    await dialog(page).getByRole("button", { name: "Apply to 5 photos" }).click();
    await expect(dialog(page).getByRole("progressbar", { name: "Batch progress" })).toBeVisible();

    await page.keyboard.press("Escape"); // can't be closed while it is going
    await expect(dialog(page)).toBeVisible();

    // Cancel once at least one photo is done (so there is something to keep), but well before
    // the last, however fast this machine is.
    await expect(dialog(page).getByText(/[1-4] of 5 done/)).toBeVisible();
    await dialog(page).getByRole("button", { name: "Cancel" }).click();
    // "Stopping after this photo…" is only on screen for a moment (the batch stops at the next
    // gap between photos, which on a fast machine is almost at once), so it is not asserted here.
    await expect(dialog(page).getByText(/^Stopped\. \d+ photos? saved/)).toBeVisible({
      timeout: 90_000,
    });
    await expect(dialog(page).getByText(/weren't started|wasn't started/)).toBeVisible();
    await expect(dialog(page).getByRole("button", { name: "Download zip" })).toBeEnabled();

    await dialog(page).getByRole("button", { name: "Start another batch" }).click();
    await expect(dialog(page).getByText("Choose photos to start")).toBeVisible();
  });
});
