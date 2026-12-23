import { expect, test } from "@playwright/test";
import { openTestPhoto } from "./helpers";

test("straighten turns the photo and is one undo step", async ({ page }) => {
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Crop" }).click();
  const slider = page.getByRole("slider", { name: "Straighten" });
  const size = page.getByText(/^\d+ × \d+ px$/).last();
  const before = await size.textContent();
  await slider.focus();
  await slider.press("End");
  await expect(slider).toHaveAttribute("aria-valuenow", "45");
  await expect(size).not.toHaveText(before!);
  // No empty corner: every corner of the drawn frame is solid.
  const corners = () =>
    page
      .locator("canvas")
      .first()
      .evaluate((c: HTMLCanvasElement) => {
        const ctx = c.getContext("2d")!;
        const at = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data[3];
        return [at(0, 0), at(c.width - 1, 0), at(0, c.height - 1), at(c.width - 1, c.height - 1)];
      });
  await expect.poll(corners).toEqual([255, 255, 255, 255]);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(slider).toHaveAttribute("aria-valuenow", "0");
  await expect(size).toHaveText(before!);
});
