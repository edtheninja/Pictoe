import { expect, test } from "@playwright/test";
import { openTestPhoto } from "./helpers";

test("a saved version survives a reload, can be compared, and restores as one step", async ({
  page,
}) => {
  await openTestPhoto(page);
  const exposure = page.getByRole("slider", { name: "Exposure" });
  const versions = page.getByRole("button", { name: "Versions" });
  // Average brightness of the drawn photo.
  const picture = () =>
    page
      .locator("canvas")
      .first()
      .evaluate((c: HTMLCanvasElement) => {
        const data = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
        let sum = 0;
        for (let i = 0; i < data.length; i += 4) sum += data[i]! + data[i + 1]! + data[i + 2]!;
        return Math.round(sum / (data.length / 4) / 3);
      });
  await exposure.focus();
  await exposure.press("End");
  await versions.click();
  await page.getByRole("textbox", { name: "Version name" }).fill("Bright");
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByText("Bright", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  const bright = await picture();

  await exposure.focus();
  await exposure.press("Home");
  await expect.poll(picture).not.toBe(bright);
  const dark = await picture();
  // Autosave is delayed, so give it time before reloading.
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(exposure).toHaveAttribute("aria-valuenow", "-100");

  await versions.click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByText("Showing this version.")).toBeVisible();
  await expect.poll(picture).toBe(bright);
  await expect(exposure).toHaveAttribute("aria-valuenow", "-100");
  await page.keyboard.press("Escape");
  await expect.poll(picture).toBe(dark);

  await versions.click();
  await page.getByRole("button", { name: "Restore" }).click();
  await expect(exposure).toHaveAttribute("aria-valuenow", "100");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(exposure).toHaveAttribute("aria-valuenow", "-100");
});
