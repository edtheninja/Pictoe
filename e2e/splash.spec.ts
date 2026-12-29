import { expect, test } from "@playwright/test";

test("the opening screen shows, then gets out of the way", async ({ page }) => {
  await page.goto("/", { waitUntil: "commit" });
  const splash = page.locator(".splash");
  await expect(splash).toBeVisible();
  await expect(splash).toBeHidden();
});
