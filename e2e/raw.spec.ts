import { expect, test } from "@playwright/test";
import { IMAGE, pixelAt } from "./helpers";
import { heading } from "./photoHelpers";

/**
 * Opening a RAW file by its embedded preview. The file is built here: a TIFF directory with a
 * quarter-turn orientation, pointing at a real JPEG (red left, blue right) made by the browser.
 */
test.use({ viewport: { width: 1280, height: 800 } });

test("a sideways RAW preview opens upright and stays upright after a reload", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1600;
    canvas.height = 1000;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "rgb(220,20,20)";
    ctx.fillRect(0, 0, 800, 1000);
    ctx.fillStyle = "rgb(20,20,220)";
    ctx.fillRect(800, 0, 800, 1000);
    return canvas.toDataURL("image/jpeg", 0.9).split(",")[1]!;
  });
  const jpeg = Buffer.from(base64, "base64");

  const entries = [
    [0x0112, 6],
    [0x0201, 50],
    [0x0202, jpeg.length],
  ];
  const head = Buffer.alloc(50);
  head.write("II");
  head.writeUInt16LE(42, 2);
  head.writeUInt32LE(8, 4);
  head.writeUInt16LE(entries.length, 8);
  entries.forEach(([tag, value], i) => {
    head.writeUInt16LE(tag!, 10 + i * 12);
    head.writeUInt16LE(4, 12 + i * 12);
    head.writeUInt32LE(1, 14 + i * 12);
    head.writeUInt32LE(value!, 18 + i * 12);
  });

  await page.setInputFiles("input[type=file]", {
    name: "IMG_1.nef",
    mimeType: "",
    buffer: Buffer.concat([head, jpeg]),
  });

  const upright = async () => {
    await expect(heading(page, "IMG_1.jpg")).toBeVisible();
    await expect
      .poll(async () => (await pixelAt(page, { x: 0.5, y: 0.25 }))[0])
      .toBeGreaterThan(150);
    await expect
      .poll(async () => (await pixelAt(page, { x: 0.5, y: 0.75 }))[2])
      .toBeGreaterThan(150);
    const box = (await page.locator(IMAGE).boundingBox())!;
    expect(box.height).toBeGreaterThan(box.width);
  };
  await upright();
  await page.waitForTimeout(1500); // autosave is debounced
  await page.reload({ waitUntil: "networkidle" });
  await upright();
});
