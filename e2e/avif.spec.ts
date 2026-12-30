import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { IMAGE, pixelAt } from "./helpers";
import { database, exposure, heading, openPhotos, photoList, threePhotos } from "./photoHelpers";

/**
 * Opening AVIF photos (FR-04). The two fixtures are real AVIF files made by an encoder:
 * red-120x80 is one colour; red-blue-160x100 is red on its left half and blue on its right, so a
 * photo that came out flipped, rotated or mis-coloured would show.
 */

const fixture = (name: string) => readFile(new URL(`./fixtures/${name}`, import.meta.url));
const avif = (name: string, buffer: Buffer) => ({ name, mimeType: "image/avif", buffer });

async function open(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.setInputFiles("input[type=file]", file);
}

async function colourAt(page: Page, x: number, y: number) {
  const [r = 0, g = 0, b = 0] = await pixelAt(page, { x, y });
  return r > 120 && g < 90 && b < 90 ? "red" : b > 120 && r < 90 && g < 90 ? "blue" : "other";
}

test.use({ viewport: { width: 1280, height: 800 } });

test("an AVIF photo opens, drawn the right way round and in the right colours", async ({
  page,
}) => {
  await open(page, avif("red-blue-160x100.avif", await fixture("red-blue-160x100.avif")));
  await expect(page.locator(IMAGE)).toBeVisible();
  await expect(heading(page, "red-blue-160x100.avif")).toBeVisible();
  await expect.poll(() => colourAt(page, 0.25, 0.5)).toBe("red"); // the left half
  await expect.poll(() => colourAt(page, 0.75, 0.5)).toBe("blue"); // the right half
});

test("the import screen and the Add photos button offer AVIF", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.getByText("JPG · PNG · WebP · AVIF")).toBeVisible();
  expect(await page.locator("input[type=file]").getAttribute("accept")).toContain("image/avif");

  await page.setInputFiles("input[type=file]", avif("a.avif", await fixture("red-120x80.avif")));
  await expect(page.locator(IMAGE)).toBeVisible();
  expect(await page.locator("input[type=file]").getAttribute("accept")).toContain("image/avif");
});

test("edits to an AVIF photo are kept across a reload, and it exports at its own size", async ({
  page,
}) => {
  await open(page, avif("red-120x80.avif", await fixture("red-120x80.avif")));
  await expect(page.locator(IMAGE)).toBeVisible();
  await exposure(page).focus();
  await page.keyboard.press("End");
  await page.waitForTimeout(1500); // saved a moment after the edit

  await page.reload({ waitUntil: "networkidle" });
  await expect(heading(page, "red-120x80.avif")).toBeVisible();
  await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");

  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "PNG", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save image" }).click(),
  ]);
  const bytes = await readFile((await download.path())!);
  expect(bytes.subarray(1, 4).toString("ascii")).toBe("PNG");
  expect({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }).toEqual({
    width: 120,
    height: 80,
  });
});

test("an AVIF can be added beside other photos, with its own thumbnail", async ({ page }) => {
  const [red] = await threePhotos(page);
  await openPhotos(page, [red!]);
  await page.setInputFiles(
    "input[type=file]",
    avif("c.avif", await fixture("red-blue-160x100.avif")),
  );
  await expect(photoList(page).getByRole("option")).toHaveCount(2);
  await expect
    .poll(async () => (await database(page)).keys.filter((k) => k.startsWith("thumb:")).length, {
      timeout: 10_000,
    })
    .toBe(2);
});

test("an AVIF that claims to be enormous is refused with a plain message", async ({ page }) => {
  const bytes = Buffer.from(await fixture("red-120x80.avif"));
  const at = bytes.indexOf("ispe") + 8; // width, then height, after the version and flags
  bytes.writeUInt32BE(60_000, at);
  bytes.writeUInt32BE(60_000, at + 4);
  await open(page, avif("huge.avif", bytes));
  await expect(
    page.getByText(/larger than Pictoe can open|more than a browser can handle/),
  ).toBeVisible();
  await expect(page.locator(IMAGE)).toHaveCount(0);
});

test("a damaged AVIF says so, and names AVIF", async ({ page }) => {
  const bytes = (await fixture("red-120x80.avif")).subarray(0, 200); // cut off inside the header
  await open(page, avif("broken.avif", bytes));
  await expect(page.getByText(/couldn't open this AVIF image/)).toBeVisible();
  await expect(page.locator(IMAGE)).toHaveCount(0);
});

test("other file types are still refused, and the message lists the supported types", async ({
  page,
}) => {
  await open(page, { name: "a.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
  await expect(
    page.getByText(
      "Pictoe supports JPG, PNG, WebP, AVIF, TIFF, HEIC (in Safari) and RAW previews right now.",
    ),
  ).toBeVisible();
});
