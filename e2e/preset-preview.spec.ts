import { expect, test, type Page } from "@playwright/test";
import { openTestPhoto } from "./helpers";

const picture = (page: Page) =>
  page
    .locator("canvas")
    .first()
    .evaluate((c: HTMLCanvasElement) => c.toDataURL());
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const preset = (page: Page) => page.getByRole("button", { name: "B&W", exact: false }).first();

async function openPresets(page: Page) {
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Presets", exact: true }).click();
}

test("hovering a preset previews it, leaving restores, and nothing enters history", async ({
  page,
}) => {
  await openPresets(page);
  const before = await picture(page);
  await preset(page).hover();
  await expect.poll(() => picture(page)).not.toBe(before);
  await expect(undo(page)).toBeDisabled();
  await page.mouse.move(0, 0);
  await expect.poll(() => picture(page)).toBe(before);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("a tap previews, Cancel restores, and Apply is one undo step", async ({ page }) => {
    await openPresets(page);
    const before = await picture(page);
    await preset(page).tap();
    await expect.poll(() => picture(page)).not.toBe(before);
    await expect(undo(page)).toBeDisabled();
    await page.getByRole("button", { name: "Cancel preview" }).tap();
    await expect.poll(() => picture(page)).toBe(before);

    await preset(page).tap();
    await page.getByRole("button", { name: "Apply preset" }).tap();
    await expect(undo(page)).toBeEnabled();
    await undo(page).tap();
    await expect.poll(() => picture(page)).toBe(before);
  });
});
