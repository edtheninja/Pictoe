import { expect, test } from "@playwright/test";
import { openTestPhoto } from "./helpers";

test("a brightness range can be shown on the photo and undone", async ({ page }) => {
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Local" }).click();
  const picture = () =>
    page
      .locator("canvas")
      .first()
      .evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const before = await picture();
  await page.getByRole("button", { name: "Brightness", exact: true }).click();
  const from = page.getByRole("slider", { name: "From" });
  await from.focus();
  await from.press("Home");
  const show = page.getByRole("button", { name: "Show selection" });
  await show.click();
  await expect.poll(picture).not.toBe(before);
  await show.click();
  await expect.poll(picture).toBe(before);
});
