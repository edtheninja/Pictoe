import { expect, test, type Page } from "@playwright/test";
import { openTestPhoto } from "./helpers";

const tool = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const redo = (page: Page) => page.getByRole("button", { name: "Redo", exact: true });
const areaButton = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const exposure = (page: Page) => page.getByRole("slider", { name: "Exposure" });

async function addRadialArea(page: Page) {
  await tool(page, "Local");
  await tool(page, "Radial");
  await expect(areaButton(page, "Radial 1")).toBeVisible();
}

/** The History panel's rows, newest first as shown. */
async function openHistory(page: Page) {
  await page.getByRole("button", { name: "History", exact: true }).click();
  return page.getByRole("list").filter({ has: page.getByRole("button", { name: "Original" }) });
}

test.describe("one history for edits and areas", () => {
  test("Undo undoes an area from another tool, and Redo brings it back", async ({ page }) => {
    await openTestPhoto(page);
    await addRadialArea(page);

    await tool(page, "Adjust"); // not the Local tool
    await undo(page).click();
    await tool(page, "Local");
    await expect(areaButton(page, "Radial 1")).toHaveCount(0);

    await tool(page, "Adjust");
    await redo(page).click();
    await tool(page, "Local");
    await expect(areaButton(page, "Radial 1")).toBeVisible();
  });

  test("Ctrl+Z works for an area from any tool", async ({ page }) => {
    await openTestPhoto(page);
    await addRadialArea(page);
    await tool(page, "Curves");
    await page.keyboard.press("Control+z");
    await tool(page, "Local");
    await expect(areaButton(page, "Radial 1")).toHaveCount(0);
  });

  test("edits and areas undo in the order they happened", async ({ page }) => {
    await openTestPhoto(page);
    await exposure(page).focus();
    await page.keyboard.press("End"); // 1: an edit
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");
    await addRadialArea(page); // 2: an area

    await tool(page, "Adjust");
    await undo(page).click(); // undoes the area, not the edit
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");
    await tool(page, "Local");
    await expect(areaButton(page, "Radial 1")).toHaveCount(0);

    await tool(page, "Adjust");
    await undo(page).click(); // now the edit
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "0");
  });

  test("the History panel lists area steps by name, and jumping to one restores everything", async ({
    page,
  }) => {
    await openTestPhoto(page);
    await exposure(page).focus();
    await page.keyboard.press("End");
    await addRadialArea(page);
    await page.getByRole("button", { name: "Hide Radial 1" }).click();

    const list = await openHistory(page);
    // In the page the rows run oldest first (the panel only shows them the other way round).
    await expect(list.getByRole("button")).toHaveText([
      /Original/,
      /Exposure \+100/,
      /Added Radial 1/,
      /Hid Radial 1/,
    ]);

    await list.getByRole("button", { name: /Added Radial 1/ }).click(); // jump back to just after adding
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Hide Radial 1" })).toBeVisible(); // not hidden any more

    await openHistory(page);
    await page.getByRole("button", { name: /Original/ }).click(); // all the way back
    await page.keyboard.press("Escape");
    await expect(areaButton(page, "Radial 1")).toHaveCount(0);
    await tool(page, "Adjust");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "0");
  });

  test("dragging an area handle is one step, in the same history", async ({ page }) => {
    await openTestPhoto(page);
    await addRadialArea(page);
    const centre = page.locator('button[data-handle="centre"]');
    const box = (await centre.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 80, box.y + 40, { steps: 8 });
    await page.mouse.up();

    const list = await openHistory(page);
    // the newest step is last in the page (the panel shows it first)
    await expect(list.getByRole("button").last()).toContainText(/Reshaped Radial 1/);
    await page.keyboard.press("Escape");
    await tool(page, "Adjust");
    await undo(page).click(); // one undo puts the drag back, from another tool
    await tool(page, "Local");
    await expect(areaButton(page, "Radial 1")).toBeVisible(); // the area itself is still there
    const again = await openHistory(page);
    await expect(again.locator('[aria-current="step"]')).toContainText("Added Radial 1");
  });

  test("a run of arrow presses on an area slider is one undo step", async ({ page }) => {
    await openTestPhoto(page);
    await addRadialArea(page);
    const slider = page.getByRole("slider", { name: "Exposure" });
    await slider.focus();
    for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveValue("10");

    await undo(page).click(); // one undo takes back the whole run, like a drag
    await expect(slider).toHaveValue("0");
  });

  test("a pause between arrow presses on an area slider starts a new undo step", async ({
    page,
  }) => {
    await openTestPhoto(page);
    await addRadialArea(page);
    const slider = page.getByRole("slider", { name: "Exposure" });
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(700); // longer than the 500 ms that ends a run
    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveValue("2");

    await undo(page).click();
    await expect(slider).toHaveValue("1");
    await undo(page).click();
    await expect(slider).toHaveValue("0");
  });
});
