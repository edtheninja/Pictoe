import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { IMAGE, openTestPhoto, pixelAt } from "./helpers";
import { solidPng } from "./photoHelpers";

/** A logo or sticker on a photo: adding, moving, keeping it across a reload, and removing it. */
test.use({ viewport: { width: 1280, height: 800 } });

const CENTRE = { x: 0.5, y: 0.5 };
const yellow = async (page: Page, at = CENTRE) => {
  const [r = 0, g = 0, b = 0] = await pixelAt(page, at);
  return r > 200 && g > 200 && b < 80;
};

const layersButton = (page: Page) =>
  page
    .getByRole("navigation", { name: "Editing tools" })
    .getByRole("button", { name: "Layers", exact: true });

const choose = async (page: Page, name: string, mimeType: string, buffer: Buffer) =>
  page.getByLabel("Picture file").setInputFiles({ name, mimeType, buffer });

async function addYellow(page: Page) {
  await layersButton(page).click();
  await choose(page, "logo.png", "image/png", await solidPng(page, [240, 230, 20]));
  await expect.poll(() => yellow(page)).toBe(true);
}

test("add, move, keep across a reload, and delete", async ({ page }) => {
  await openTestPhoto(page);
  await addYellow(page);

  await page.getByRole("button", { name: "Move picture", exact: true }).focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(() => yellow(page)).toBe(false);
  await expect.poll(() => yellow(page, { x: 0.2, y: 0.5 })).toBe(true);

  await page.waitForTimeout(1500); // autosave is debounced
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator(IMAGE)).toBeVisible();
  await expect.poll(() => yellow(page, { x: 0.2, y: 0.5 })).toBe(true);

  await layersButton(page).click();
  await page.getByRole("button", { name: "Delete Picture" }).click();
  await expect.poll(() => yellow(page, { x: 0.2, y: 0.5 })).toBe(false);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => yellow(page, { x: 0.2, y: 0.5 })).toBe(true);
});

test("replacing keeps one picture, and a wrong file says why", async ({ page }) => {
  await openTestPhoto(page);
  await addYellow(page);
  await expect(page.getByRole("button", { name: "Replace picture" })).toBeVisible();

  await choose(page, "other.png", "image/png", await solidPng(page, [20, 20, 20]));
  await expect.poll(async () => (await pixelAt(page, CENTRE))[0]).toBeLessThan(60);
  await expect(page.getByRole("button", { name: "Delete Picture" })).toHaveCount(1);

  await choose(page, "notes.txt", "text/plain", Buffer.from("hello"));
  await expect(page.getByRole("alert")).toHaveText("Choose a PNG, JPG or WebP picture.");

  const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
  expect((await new AxeBuilder({ page }).withTags(tags).analyze()).violations).toEqual([]);
});
