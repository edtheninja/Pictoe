import { expect, test } from "@playwright/test";
import { openTestPhoto } from "./helpers";

test("vignette darkens the corners of the photo and undoes in one step", async ({ page }) => {
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Effects" }).click();
  const corner = () =>
    page
      .locator("canvas")
      .first()
      .evaluate((c: HTMLCanvasElement) => {
        return c.getContext("2d")!.getImageData(1, 1, 1, 1).data[0]!;
      });
  const before = await corner();
  const slider = page.getByRole("slider", { name: "Vignette" });
  await slider.focus();
  await slider.press("Home");
  await expect.poll(corner).toBeLessThan(before);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect.poll(corner).toBe(before);
});

test("dehaze and texture sliders are there and can be undone", async ({ page }) => {
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Effects" }).click();
  for (const name of ["Dehaze", "Texture"]) {
    const slider = page.getByRole("slider", { name });
    await slider.focus();
    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuenow", "100");
    await page.getByRole("button", { name: /^Undo/ }).click();
    await expect(slider).toHaveAttribute("aria-valuenow", "0");
  }
});
