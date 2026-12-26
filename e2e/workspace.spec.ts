import { expect, test } from "@playwright/test";
import { makePng, openTestPhoto } from "./helpers";
import { photoButton, photoList } from "./photoHelpers";

test("ten photos keep their own edits, versions and place across switching and reload", async ({
  page,
}) => {
  await openTestPhoto(page);
  const more = [];
  for (let n = 2; n <= 10; n++) {
    const buffer = await makePng(page, 300 + n * 10, 240);
    more.push({ name: `photo-${n}.png`, mimeType: "image/png", buffer });
  }
  await page.locator("input[type=file]").first().setInputFiles(more);
  await expect(photoList(page).getByRole("option")).toHaveCount(10);

  const exposure = page.getByRole("slider", { name: "Exposure" });
  const value = (v: string) => expect(exposure).toHaveAttribute("aria-valuenow", v);
  // Switching takes a moment; the heading says when the photo on screen has changed.
  const open = async (name: string) => {
    await photoButton(page, name).click();
    await expect(page.getByRole("heading", { name: `Editing ${name} in Pictoe` })).toBeVisible();
  };
  const nudge = async (name: string, presses: number) => {
    await open(name);
    await value("0");
    await exposure.focus();
    for (let i = 0; i < presses; i++) await exposure.press("ArrowRight");
    await value(String(presses));
  };
  await nudge("photo-2.png", 2);
  await nudge("photo-7.png", 7);
  await page.getByRole("button", { name: "Versions" }).click();
  await page.getByRole("textbox", { name: "Version name" }).fill("Seven");
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByText("Seven", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  // Rapid switching, then finish on one of the edited photos.
  for (let n = 3; n <= 10; n++) await photoButton(page, `photo-${n}.png`).click();
  await open("photo-2.png");
  await value("2");
  await page.waitForTimeout(1500); // autosave is delayed
  await page.reload();

  await expect(photoList(page).getByRole("option")).toHaveCount(10);
  await value("2"); // the same photo is open again
  await open("photo-3.png");
  await value("0");
  await open("photo-7.png");
  await value("7");
  await page.getByRole("button", { name: "Versions" }).click();
  await expect(page.getByText("Seven", { exact: true })).toBeVisible();
});
