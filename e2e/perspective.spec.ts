import { expect, test } from "@playwright/test";
import { openTestPhoto } from "./helpers";

test("perspective changes the picture, leaves no gap, and is one undo step", async ({ page }) => {
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Perspective" }).click();
  const canvas = page.locator("canvas").first();
  const picture = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const before = await picture();
  const slider = page.getByRole("slider", { name: "Vertical perspective" });
  await slider.focus();
  await slider.press("End");
  await expect(slider).toHaveAttribute("aria-valuenow", "100");
  await expect.poll(picture).not.toBe(before);
  const corner = () =>
    canvas.evaluate((c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(0, 0, 1, 1).data[3]);
  await expect.poll(corner).toBe(255);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(slider).toHaveAttribute("aria-valuenow", "0");
  await expect.poll(picture).toBe(before);
});
