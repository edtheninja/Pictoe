import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { IMAGE, pixelAt } from "./helpers";
import { database, exposure, heading, openPhotos, photoList, threePhotos } from "./photoHelpers";

/**
 * Opening TIFF photos (FR-04). A browser can't draw a TIFF, so Pictoe converts it to a PNG on
 * opening. The fixtures are real TIFFs made by an encoder: a plain RGB one, an LZW-compressed one
 * (red left, blue right), the same picture with a rotation tag (a quarter turn), and a 16-bit grey
 * ramp (black on the left to white on the right).
 */

const fixture = (name: string) => readFile(new URL(`./fixtures/${name}`, import.meta.url));
const tif = (name: string, buffer: Buffer, mimeType = "image/tiff") => ({ name, mimeType, buffer });

async function open(page: Page, file: ReturnType<typeof tif>) {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.setInputFiles("input[type=file]", file);
}

const rgb = async (page: Page, x: number, y: number) => {
  const [r = 0, g = 0, b = 0] = await pixelAt(page, { x, y });
  return { r, g, b };
};
const colourAt = async (page: Page, x: number, y: number) => {
  const { r, g, b } = await rgb(page, x, y);
  return r > 120 && g < 90 && b < 90 ? "red" : b > 120 && r < 90 && g < 90 ? "blue" : "other";
};

test.use({ viewport: { width: 1280, height: 800 } });

test("a plain TIFF opens, as a PNG with its own name", async ({ page }) => {
  await open(page, tif("red-120x80.tif", await fixture("red-120x80.tif")));
  await expect(page.locator(IMAGE)).toBeVisible();
  await expect(heading(page, "red-120x80.png")).toBeVisible();
  await expect.poll(() => colourAt(page, 0.5, 0.5)).toBe("red");
});

test("a compressed (LZW) TIFF opens the right way round and in the right colours", async ({
  page,
}) => {
  await open(page, tif("scan.tiff", await fixture("red-blue-lzw-160x100.tif")));
  await expect(heading(page, "scan.png")).toBeVisible();
  await expect.poll(() => colourAt(page, 0.25, 0.5)).toBe("red");
  await expect.poll(() => colourAt(page, 0.75, 0.5)).toBe("blue");
});

test("a TIFF's own rotation is applied: a quarter-turned picture is shown upright", async ({
  page,
}) => {
  await open(page, tif("turned.tif", await fixture("orientation6-160x100.tif")));
  await expect(page.locator(IMAGE)).toBeVisible();
  // Stored 160 wide and 100 tall with red on the left; turned a quarter clockwise it is 100 by 160
  // with red on top.
  await expect.poll(() => colourAt(page, 0.5, 0.25)).toBe("red");
  await expect.poll(() => colourAt(page, 0.5, 0.75)).toBe("blue");
  const box = (await page.locator(IMAGE).boundingBox())!;
  expect(box.height).toBeGreaterThan(box.width); // taller than wide
});

test("a 16-bit grey TIFF keeps its tones, dark on the left and bright on the right", async ({
  page,
}) => {
  await open(page, tif("ramp.tif", await fixture("gray16-100x60.tif")));
  await expect(page.locator(IMAGE)).toBeVisible();
  await expect.poll(async () => (await rgb(page, 0.08, 0.5)).r).toBeLessThan(60);
  await expect.poll(async () => (await rgb(page, 0.92, 0.5)).r).toBeGreaterThan(190);
});

test("a TIFF that the system gave no type to opens too (judged by its name and its contents)", async ({
  page,
}) => {
  await open(page, tif("old-scan.tif", await fixture("red-120x80.tif"), ""));
  await expect(heading(page, "old-scan.png")).toBeVisible();
  await expect.poll(() => colourAt(page, 0.5, 0.5)).toBe("red");
});

test("the import screen and the Add photos button offer TIFF", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.getByText("JPG · PNG · WebP · AVIF · TIFF")).toBeVisible();
  expect(await page.locator("input[type=file]").getAttribute("accept")).toContain("image/tiff");
  await page.setInputFiles("input[type=file]", tif("a.tif", await fixture("red-120x80.tif")));
  await expect(page.locator(IMAGE)).toBeVisible();
  expect(await page.locator("input[type=file]").getAttribute("accept")).toContain(".tif");
});

test("edits to a TIFF are kept across a reload (it is saved as the PNG it became)", async ({
  page,
}) => {
  await open(page, tif("red-120x80.tif", await fixture("red-120x80.tif")));
  await expect(page.locator(IMAGE)).toBeVisible();
  await exposure(page).focus();
  await page.keyboard.press("End");
  await page.waitForTimeout(1500);
  await page.reload({ waitUntil: "networkidle" });
  await expect(heading(page, "red-120x80.png")).toBeVisible();
  await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");
});

test("a TIFF can be added beside other photos, with its own thumbnail", async ({ page }) => {
  const [red] = await threePhotos(page);
  await openPhotos(page, [red!]);
  await page.setInputFiles(
    "input[type=file]",
    tif("c.tif", await fixture("red-blue-lzw-160x100.tif")),
  );
  await expect(photoList(page).getByRole("option")).toHaveCount(2);
  await expect
    .poll(async () => (await database(page)).keys.filter((k) => k.startsWith("thumb:")).length, {
      timeout: 10_000,
    })
    .toBe(2);
});

test.describe("when a TIFF can't be opened, it says why", () => {
  test("too large to convert: refused from its header, with the size", async ({ page }) => {
    const bytes = Buffer.from(await fixture("red-120x80.tif"));
    const ifd = bytes.readUInt32LE(4);
    const count = bytes.readUInt16LE(ifd);
    for (let i = 0; i < count; i++) {
      const at = ifd + 2 + i * 12;
      const tag = bytes.readUInt16LE(at);
      if (tag === 256) bytes.writeUInt16LE(8000, at + 8); // width
      if (tag === 257) bytes.writeUInt16LE(7000, at + 8); // height: 56 megapixels
    }
    await open(page, tif("huge.tif", bytes));
    await expect(page.getByText(/This TIFF is 8,000 × 7,000.*50 megapixels/)).toBeVisible();
    await expect(page.locator(IMAGE)).toHaveCount(0);
  });

  test("BigTIFF", async ({ page }) => {
    await open(page, tif("big.tif", Buffer.from([0x49, 0x49, 43, 0, 8, 0, 0, 0, 0, 0, 0, 0])));
    await expect(page.getByText(/BigTIFF/)).toBeVisible();
  });

  test("a file called a TIFF that isn't one", async ({ page }) => {
    await open(page, tif("fake.tif", Buffer.from("this is just some text, not a picture")));
    await expect(page.getByText(/couldn't open this file as a TIFF/)).toBeVisible();
    await expect(page.locator(IMAGE)).toHaveCount(0);
  });

  test("a TIFF that is cut off", async ({ page }) => {
    const bytes = (await fixture("gray16-100x60.tif")).subarray(0, 300);
    await open(page, tif("cut.tif", bytes));
    await expect(page.getByText(/This TIFF is incomplete/)).toBeVisible();
    await expect(page.locator(IMAGE)).toHaveCount(0);
  });
});

test("other file types are still refused, and the message lists TIFF", async ({ page }) => {
  await open(page, { name: "a.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
  await expect(
    page.getByText(
      "Pictoe supports JPG, PNG, WebP, AVIF, TIFF, HEIC (in Safari) and RAW previews right now.",
    ),
  ).toBeVisible();
});
