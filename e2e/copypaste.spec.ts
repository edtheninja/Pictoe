import { expect, test, type Page } from "@playwright/test";
import { makePng, openTestPhoto, pixelAt, IMAGE } from "./helpers";

/** A patch of the plain blue background in the test photo, away from the green square and red blemish. */
const BACKGROUND = { x: 0.5, y: 0.9 } as const;
const greenOfBackground = async (page: Page) => (await pixelAt(page, BACKGROUND))[1]!;

/**
 * The background's green once the picture has stopped changing. A preview can render more than
 * once after an edit, so a single read right after a poll passes can land on an in-between frame.
 */
async function settledGreen(page: Page) {
  let last = await greenOfBackground(page);
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(150);
    const next = await greenOfBackground(page);
    if (Math.abs(next - last) <= 1) return next;
    last = next;
  }
  return last;
}

const tool = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const copyButton = (page: Page) => page.getByRole("button", { name: "Copy edits", exact: true });
const pasteButton = (page: Page) => page.getByRole("button", { name: "Paste edits", exact: true });

/** Darkens the background by pulling the middle of the RGB curve down, and returns its new green. */
async function darkenWithCurve(page: Page) {
  const before = await greenOfBackground(page);
  await tool(page, "Curves");
  await page.getByRole("button", { name: "Add point" }).click();
  const point = page.getByRole("slider", { name: "RGB curve point 2 of 3" });
  await point.focus();
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowDown");
  await expect.poll(() => greenOfBackground(page)).toBeLessThan(before - 8);
  return { before, after: await settledGreen(page) };
}

/** Opens another photo without reloading the page, so only in-memory state can carry over. */
async function openAnotherPhoto(page: Page) {
  await page.getByRole("button", { name: "Return to import screen" }).click();
  const buffer = await makePng(page);
  await page.setInputFiles("input[type=file]", {
    name: "second.png",
    mimeType: "image/png",
    buffer,
  });
  await expect(page.locator(IMAGE)).toBeVisible();
}

test.describe("copy and paste edits", () => {
  test("a look copied from one photo can be pasted onto the next", async ({ page }) => {
    await openTestPhoto(page);
    const { before, after } = await darkenWithCurve(page);

    await tool(page, "Presets");
    await copyButton(page).click();
    await expect(page.getByText(/Copied: curves/)).toBeVisible();

    await openAnotherPhoto(page);
    await expect.poll(() => greenOfBackground(page)).toBeGreaterThan(before - 3); // untouched

    await tool(page, "Presets");
    await pasteButton(page).click();
    await expect.poll(() => greenOfBackground(page)).toBeLessThan(before - 8);
    expect(Math.abs((await settledGreen(page)) - after)).toBeLessThan(4);
  });

  test("a paste is one undo step", async ({ page }) => {
    await openTestPhoto(page);
    await darkenWithCurve(page);
    await tool(page, "Presets");
    await copyButton(page).click();

    await openAnotherPhoto(page);
    // Wait for the new photo to be drawn: read too early, the pixel is still empty.
    await expect.poll(() => greenOfBackground(page)).toBeGreaterThan(0);
    const untouched = await settledGreen(page);
    await tool(page, "Presets");
    await pasteButton(page).click();
    await expect.poll(() => greenOfBackground(page)).toBeLessThan(untouched - 8);

    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => greenOfBackground(page)).toBeGreaterThan(untouched - 3);
  });

  test("the copied look is still there after the page is reloaded", async ({ page }) => {
    await openTestPhoto(page);
    await darkenWithCurve(page);
    await tool(page, "Presets");
    await copyButton(page).click();

    // Reload: only storage can carry the copied look over. The photo itself comes back too (the
    // session is saved shortly after each edit), so wait for that save before reloading.
    await page.waitForTimeout(1500);
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator(IMAGE)).toBeVisible();
    await tool(page, "Presets");
    // The page restores the same photo with the same edit, so pasting would change nothing and
    // Paste is correctly off. What carried over is the copied look itself, which the panel names.
    await expect(page.getByText(/Copied: curves/)).toBeVisible();
    await expect(pasteButton(page)).toBeDisabled();

    // On a photo with a different look, the copied look can be pasted.
    await page.getByRole("button", { name: "Warm Film", exact: true }).click();
    await expect(pasteButton(page)).toBeEnabled();
  });

  test("nothing to copy, nothing to paste: both are off", async ({ page }) => {
    await page.addInitScript(() => window.localStorage.clear());
    await openTestPhoto(page);
    await tool(page, "Presets");
    await expect(copyButton(page)).toBeDisabled();
    await expect(pasteButton(page)).toBeDisabled();
  });
});

test("paste takes tone by default and leaves effects unless they are ticked", async ({ page }) => {
  await openTestPhoto(page);
  const exposure = page.getByRole("slider", { name: "Exposure" });
  const grain = page.getByRole("slider", { name: "Grain" });
  await exposure.focus();
  await exposure.press("ArrowRight");
  await tool(page, "Effects");
  await grain.focus();
  await grain.press("End");
  await tool(page, "Presets");
  await copyButton(page).click();

  await openAnotherPhoto(page);
  await tool(page, "Presets");
  await expect(page.getByText("Paste will replace: Light, Colour, Curves.")).toBeVisible();
  await pasteButton(page).click();
  await tool(page, "Effects");
  await expect(grain).toHaveAttribute("aria-valuenow", "0");

  await tool(page, "Presets");
  await page.getByRole("checkbox", { name: "Effects" }).check();
  await pasteButton(page).click();
  await tool(page, "Effects");
  await expect(grain).toHaveAttribute("aria-valuenow", "100");
  await tool(page, "Adjust");
  await expect(exposure).toHaveAttribute("aria-valuenow", "1");
});
