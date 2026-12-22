import { expect, test } from "@playwright/test";
import { openTestPhoto } from "./helpers";

test("the histogram is drawn, and Auto tone is one undo step", async ({ page }) => {
  await openTestPhoto(page);
  const path = page.getByRole("img", { name: "Brightness histogram" }).locator("path");
  await expect(path).toHaveAttribute("d", /^M0 100 L0/);
  const exposure = page.getByRole("slider", { name: "Exposure" });
  const sliders = page.getByRole("slider");
  const values = () =>
    sliders.evaluateAll((all) => all.map((s) => s.getAttribute("aria-valuenow")));
  const before = await values();
  await page.getByRole("button", { name: "Auto tone" }).click();
  await expect.poll(values).not.toEqual(before);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect.poll(values).toEqual(before);
  await expect(exposure).toBeVisible();
});
