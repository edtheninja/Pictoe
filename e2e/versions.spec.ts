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

test("versions framed differently are shown whole, side by side, with a warning", async ({
  page,
}) => {
  await openTestPhoto(page);
  const versions = page.getByRole("button", { name: "Versions" });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await versions.click();
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByText("Version 1", { exact: true })).toBeVisible();
  // Framed the same, so there is nothing to put side by side.
  await expect(page.getByRole("button", { name: "Side by side" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Crop" }).click();
  await page
    .getByRole("button", { name: /rotate/i })
    .first()
    .click();
  await versions.click();
  await page.getByRole("button", { name: "Side by side" }).click();

  await expect(page.getByText("These are framed differently", { exact: false })).toBeVisible();
  const shape = (name: string) =>
    page
      .getByRole("img", { name, exact: true })
      .evaluate((c: HTMLCanvasElement) => c.width > c.height);
  await expect
    .poll(async () => (await shape("Current edit")) !== (await shape("Version 1")))
    .toBe(true);
  await page.keyboard.press("Escape");
  await undo.click(); // the only step to undo is the rotation
  await expect(undo).toBeDisabled();
});

test("a version can be renamed, and the new name survives a reload", async ({ page }) => {
  await openTestPhoto(page);
  const versions = page.getByRole("button", { name: "Versions" });
  await versions.click();
  await page.getByRole("button", { name: "Save version" }).click();
  await page.getByRole("button", { name: "Rename Version 1" }).click();
  const field = page.getByRole("textbox", { name: "New name for Version 1" });
  await field.fill("Warm");
  await field.press("Enter");
  await expect(page.getByText("Warm", { exact: true })).toBeVisible();
  await page.reload();
  await versions.click();
  await expect(page.getByText("Warm", { exact: true })).toBeVisible();
});
