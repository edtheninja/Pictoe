import { expect, test } from "@playwright/test";
import { makePng, openTestPhoto } from "./helpers";
import { photoButton } from "./photoHelpers";

test("a look goes to nine photos at once, and undo spares one edited since", async ({ page }) => {
  await openTestPhoto(page);
  const more = [];
  for (let n = 2; n <= 10; n++) {
    const buffer = await makePng(page, 300 + n * 10, 240);
    more.push({ name: `photo-${n}.png`, mimeType: "image/png", buffer });
  }
  await page.locator("input[type=file]").first().setInputFiles(more);
  const exposure = page.getByRole("slider", { name: "Exposure" });
  const value = (v: string) => expect(exposure).toHaveAttribute("aria-valuenow", v);
  const open = async (name: string) => {
    await photoButton(page, name).click();
    await expect(page.getByRole("heading", { name: `Editing ${name} in Pictoe` })).toBeVisible();
  };
  const nudge = async () => {
    await exposure.focus();
    await exposure.press("ArrowRight");
  };
  await open("test.png");
  await nudge();
  await value("1");

  const openDialog = async () => {
    await page.getByRole("button", { name: "Presets", exact: true }).click();
    await page.getByRole("button", { name: "Apply to other photos…" }).click();
  };
  await openDialog();
  await expect(page.getByText("9 of 9 photos selected")).toBeVisible();
  await page.getByRole("button", { name: "Apply to 9 photos" }).click();
  await expect(page.getByText("Changed 9 of 9 photos.")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Adjust", exact: true }).click();
  await open("photo-5.png");
  await value("1");
  await nudge();
  await value("2");

  await open("test.png");
  await openDialog();
  await page.getByRole("button", { name: "Undo batch" }).click();
  await expect(page.getByText("1 photo edited after the batch was left alone.")).toBeVisible();
  await expect(page.getByText("Put back 8 photos.")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Adjust", exact: true }).click();
  await open("photo-4.png");
  await value("0");
  await open("photo-5.png");
  await value("2");
});

test("a look applied to another photo is still there after a reload", async ({ page }) => {
  await openTestPhoto(page);
  const buffer = await makePng(page, 320, 240);
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles({ name: "other.png", mimeType: "image/png", buffer });
  await photoButton(page, "test.png").click();
  await expect(page.getByRole("heading", { name: "Editing test.png in Pictoe" })).toBeVisible();
  const exposure = page.getByRole("slider", { name: "Exposure" });
  await exposure.focus();
  await exposure.press("ArrowRight");
  await page.getByRole("button", { name: "Presets", exact: true }).click();
  await page.getByRole("button", { name: "Apply to other photos…" }).click();
  await page.getByRole("button", { name: "Apply to 1 photo" }).click();
  await expect(page.getByText("Changed 1 of 1 photo.")).toBeVisible();
  await page.waitForTimeout(1500); // the open photo's own autosave is delayed
  await page.reload();
  await page.getByRole("button", { name: "Adjust", exact: true }).click();
  await photoButton(page, "other.png").click();
  await expect(page.getByRole("heading", { name: "Editing other.png in Pictoe" })).toBeVisible();
  await expect(exposure).toHaveAttribute("aria-valuenow", "1");

  // The batch can still be undone after the reload.
  await photoButton(page, "test.png").click();
  await expect(page.getByRole("heading", { name: "Editing test.png in Pictoe" })).toBeVisible();
  await page.getByRole("button", { name: "Presets", exact: true }).click();
  await page.getByRole("button", { name: "Apply to other photos…" }).click();
  await page.getByRole("button", { name: "Undo batch" }).click();
  await expect(page.getByText("Put back 1 photo.")).toBeVisible();
});
