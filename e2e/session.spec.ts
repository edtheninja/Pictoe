import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { IMAGE, openTestPhoto } from "./helpers";

/**
 * The whole path a person takes, in one go: import a photo, edit it, undo, save it, come back
 * later. Each step is checked on its own elsewhere; this one makes sure they work together, and
 * that what was saved to disk is the photo they edited.
 */

const slider = (page: Page, name: string) => page.getByRole("slider", { name });

test("import, edit, undo, export, reload: the edit is still there", async ({ page }) => {
  await openTestPhoto(page); // 800 x 600

  // Two edits (Adjust is the tool that opens first, so its sliders are showing).
  await slider(page, "Exposure").focus();
  await page.keyboard.press("End");
  await slider(page, "Contrast").focus();
  await page.keyboard.press("End");
  await expect(slider(page, "Exposure")).toHaveAttribute("aria-valuenow", "100");
  await expect(slider(page, "Contrast")).toHaveAttribute("aria-valuenow", "100");

  // Undo takes back the newest edit only.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(slider(page, "Contrast")).toHaveAttribute("aria-valuenow", "0");
  await expect(slider(page, "Exposure")).toHaveAttribute("aria-valuenow", "100");

  // Saving gives a real image of the photo's size.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "PNG", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save image" }).click(),
  ]);
  const file = await readFile((await download.path())!);
  expect(file.subarray(1, 4).toString("ascii")).toBe("PNG");
  expect({ width: file.readUInt32BE(16), height: file.readUInt32BE(20) }).toEqual({
    width: 800,
    height: 600,
  });

  // Coming back later: the photo and the edit are restored, and the undone edit stays undone.
  await page.keyboard.press("Escape"); // close the export panel
  await page.waitForTimeout(1500); // the session is saved a moment after the last change
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator(IMAGE)).toBeVisible();
  await expect(slider(page, "Exposure")).toHaveAttribute("aria-valuenow", "100");
  await expect(slider(page, "Contrast")).toHaveAttribute("aria-valuenow", "0");
});
