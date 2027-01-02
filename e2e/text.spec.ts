import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { IMAGE, openTestPhoto } from "./helpers";

/** The Text tool: adding, editing, moving and removing text on a photo. */
test.use({ viewport: { width: 1280, height: 800 } });

/** Where the pure white lettering is: how much, and its middle as fractions of the picture. */
const white = (page: Page) =>
  page.evaluate((selector) => {
    const c = document.querySelector<HTMLCanvasElement>(selector)!;
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    let x = 0;
    let y = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i]! > 240 && d[i + 1]! > 240 && d[i + 2]! > 240) {
        n++;
        x += (i / 4) % c.width;
        y += Math.floor(i / 4 / c.width);
      }
    }
    return {
      share: n / (c.width * c.height),
      x: n ? x / n / c.width : 0,
      y: n ? y / n / c.height : 0,
    };
  }, IMAGE);

const handle = (page: Page) => page.getByRole("button", { name: /^Move text:/ });
const textButton = (page: Page) =>
  page
    .getByRole("navigation", { name: "Editing tools" })
    .getByRole("button", { name: "Layers", exact: true });

async function addText(page: Page, words: string) {
  await textButton(page).click();
  await page.getByRole("button", { name: "Add text" }).click();
  await page.getByRole("textbox", { name: "Text", exact: true }).fill(words);
}

test("add, move with pointer and keys, undo, reload and delete", async ({ page }) => {
  await openTestPhoto(page);
  await addText(page, "HELLO");
  await expect.poll(async () => (await white(page)).share).toBeGreaterThan(0.002);
  await expect.poll(async () => (await white(page)).x).toBeCloseTo(0.5, 1);

  const box = (await handle(page).boundingBox())!;
  const frame = (await page.locator(IMAGE).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - frame.width * 0.2, box.y + box.height / 2, {
    steps: 5,
  });
  await page.mouse.up();
  await expect.poll(async () => (await white(page)).x).toBeCloseTo(0.3, 1);

  // The whole drag is one step back.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await white(page)).x).toBeCloseTo(0.5, 1);

  await handle(page).focus();
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await expect.poll(async () => (await white(page)).y).toBeCloseTo(0.6, 1);

  await page.waitForTimeout(1500); // autosave is debounced
  await page.reload({ waitUntil: "networkidle" });
  await expect.poll(async () => (await white(page)).y).toBeCloseTo(0.6, 1);

  await textButton(page).click();
  await page.getByRole("button", { name: "Delete HELLO" }).click();
  await expect.poll(async () => (await white(page)).share).toBe(0);
});

test("hiding, and typing undone as one step", async ({ page }) => {
  await openTestPhoto(page);
  await addText(page, "");
  await page.getByRole("textbox", { name: "Text", exact: true }).pressSequentially("Goa 2027");
  await page.getByRole("button", { name: "Hide Goa 2027" }).click();
  await expect.poll(async () => (await white(page)).share).toBe(0);
  await expect(handle(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Show Goa 2027" }).click();
  await expect.poll(async () => (await white(page)).share).toBeGreaterThan(0.002);

  // Show, hide, then all the typing.
  const undo = page.getByRole("button", { name: "Undo" });
  await undo.click();
  await undo.click();
  await undo.click();
  await expect(page.getByRole("button", { name: "Delete Your text" })).toBeVisible();
});

test("the panel has no accessibility violations, and fits a phone", async ({ page }) => {
  await openTestPhoto(page);
  await addText(page, "HELLO");
  const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
  expect((await new AxeBuilder({ page }).withTags(tags).analyze()).violations).toEqual([]);

  await page.setViewportSize({ width: 390, height: 780 });
  await expect(handle(page)).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
