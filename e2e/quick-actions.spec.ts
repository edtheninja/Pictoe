import { expect, test } from "@playwright/test";
import { openTestPhoto } from "./helpers";

test("a quick action previews without saving, and Apply is one undo step", async ({ page }) => {
  await openTestPhoto(page);
  await page.getByRole("button", { name: /^More controls/ }).click();
  const shadows = page.getByRole("slider", { name: "Shadows" });
  const action = page.getByRole("button", { name: "Open shadows" });
  const picture = () =>
    page
      .locator("canvas")
      .first()
      .evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const untouched = await picture();
  await page.getByRole("button", { name: "Add warmth" }).click();
  await expect.poll(picture).not.toBe(untouched);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.poll(picture).toBe(untouched);
  await action.click();
  await expect(page.getByText("shadows: 0 → 40")).toBeVisible();
  await expect(shadows).toHaveAttribute("aria-valuenow", "0");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(shadows).toHaveAttribute("aria-valuenow", "0");
  await action.click();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(shadows).toHaveAttribute("aria-valuenow", "40");
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(shadows).toHaveAttribute("aria-valuenow", "0");
});

test("noise sliders are in Detail", async ({ page }) => {
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Detail" }).click();
  await expect(page.getByRole("slider", { name: "Noise reduction" })).toBeVisible();
  await expect(page.getByRole("slider", { name: "Colour noise" })).toBeVisible();
});

test("an edit made during a preview puts it out of date until recomputed", async ({ page }) => {
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Open shadows" }).click();
  const exposure = page.getByRole("slider", { name: "Exposure" });
  await exposure.focus();
  await exposure.press("ArrowRight");
  await expect(page.getByText("this preview is out of date")).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply" })).toHaveCount(0);
  await page.getByRole("button", { name: "Recompute" }).click();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(exposure).toHaveAttribute("aria-valuenow", "1");
});
