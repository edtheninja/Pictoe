import { expect, test, type Page } from "@playwright/test";
import { IMAGE, openTestPhoto } from "./helpers";

const tool = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const thumbs = (page: Page) => page.getByTestId("preset-thumbnail");
const preset = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** The average colour of a canvas, taken by shrinking it to 16 x 12 first. */
async function average(page: Page, locator: ReturnType<Page["locator"]>) {
  return locator.evaluate((el) => {
    const source = el as HTMLCanvasElement;
    const small = document.createElement("canvas");
    small.width = 16;
    small.height = 12;
    const ctx = small.getContext("2d")!;
    ctx.drawImage(source, 0, 0, 16, 12);
    const d = ctx.getImageData(0, 0, 16, 12).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) sum[c]! += d[i + c]!;
    return sum.map((v) => v / (d.length / 4));
  });
}
const close = (a: number[], b: number[], tolerance: number) =>
  a.every((v, i) => Math.abs(v - b[i]!) <= tolerance);

test.describe("preset thumbnails", () => {
  test("every preset has a thumbnail with a picture in it", async ({ page }) => {
    await openTestPhoto(page);
    await tool(page, "Presets");
    await expect(thumbs(page)).toHaveCount(5); // the five built-ins
    for (let i = 0; i < 5; i++) {
      await expect
        .poll(async () => (await average(page, thumbs(page).nth(i))).some((v) => v > 0))
        .toBe(true);
    }
  });

  test("they look different from each other, as the presets do", async ({ page }) => {
    await openTestPhoto(page);
    await tool(page, "Presets");
    const looks: number[][] = [];
    for (let i = 0; i < 5; i++) looks.push(await average(page, thumbs(page).nth(i)));
    for (let i = 0; i < 5; i++) {
      for (let j = i + 1; j < 5; j++)
        expect(close(looks[i]!, looks[j]!, 2), `${i} and ${j}`).toBe(false);
    }
    // Moody B&W is black and white: its three channels agree.
    const [r, g, b] = looks[1]!;
    expect(Math.abs(r! - g!)).toBeLessThan(6);
    expect(Math.abs(g! - b!)).toBeLessThan(6);
  });

  test("a thumbnail is an honest preview: it matches the photo once the preset is applied", async ({
    page,
  }) => {
    await openTestPhoto(page);
    await tool(page, "Presets");
    for (const [index, name] of [
      [0, "Warm Film"],
      [1, "Moody B&W"],
      [2, "Vivid Pop"],
      [3, "Cool Blue"],
      [4, "Soft Portrait"],
    ] as const) {
      const preview = await average(page, thumbs(page).nth(index));
      await preset(page, name).click();
      // wait for the main canvas to catch up with the click, then compare
      await expect
        .poll(async () => close(await average(page, page.locator(IMAGE)), preview, 14), {
          message: `${name}: the thumbnail should match the applied photo`,
        })
        .toBe(true);
    }
  });

  test("the thumbnails follow the photo's rotation", async ({ page }) => {
    await openTestPhoto(page);
    await tool(page, "Presets");
    const shape = () =>
      thumbs(page)
        .first()
        .evaluate((el) => (el as HTMLCanvasElement).width / (el as HTMLCanvasElement).height);
    await expect.poll(shape).toBeGreaterThan(1.2); // a landscape photo: wider than tall

    await tool(page, "Crop");
    await page.getByRole("button", { name: "Rotate right" }).click();
    await tool(page, "Presets");
    await expect.poll(shape).toBeLessThan(0.9); // now taller than wide
  });

  test("they update while the panel stays open, when an undo changes the photo's shape", async ({
    page,
  }) => {
    await openTestPhoto(page);
    await tool(page, "Crop");
    await page.getByRole("button", { name: "Rotate right" }).click();
    await tool(page, "Presets");
    const shape = () =>
      thumbs(page)
        .first()
        .evaluate((el) => (el as HTMLCanvasElement).width / (el as HTMLCanvasElement).height);
    await expect.poll(shape).toBeLessThan(0.9); // rotated: taller than wide

    await page.getByRole("button", { name: "Undo" }).click(); // the panel never closes
    await expect.poll(shape).toBeGreaterThan(1.2); // back to landscape
  });

  test("a preset you save gets a thumbnail too, showing its look", async ({ page }) => {
    await openTestPhoto(page);
    const brightness = async (locator: ReturnType<Page["locator"]>) =>
      (await average(page, locator)).reduce((a, b) => a + b, 0);
    const before = await brightness(page.locator(IMAGE)); // the unedited photo

    await page.getByRole("slider", { name: "Exposure" }).focus();
    await page.keyboard.press("End"); // as bright as it goes
    await tool(page, "Presets");
    await page.getByRole("button", { name: "Save current as preset" }).click();
    await page.getByPlaceholder("Preset name").fill("Bright test");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(preset(page, "Bright test")).toBeVisible();
    await expect(thumbs(page)).toHaveCount(6);
    await expect.poll(async () => (await brightness(thumbs(page).nth(5))) > before + 30).toBe(true); // brighter than the unedited photo
  });
});
