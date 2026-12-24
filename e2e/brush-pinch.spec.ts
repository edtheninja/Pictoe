import { expect, test } from "@playwright/test";
import { openTestPhoto } from "./helpers";

test.use({ hasTouch: true });

test("a second finger takes back the brush dab the first one made", async ({ page }) => {
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Local" }).click();
  await page.getByRole("button", { name: "Brush", exact: true }).click();
  const box = (await page.locator("canvas").first().boundingBox())!;
  const first = { x: box.x + box.width * 0.4, y: box.y + box.height / 2, id: 1 };
  const second = { x: box.x + box.width * 0.6, y: box.y + box.height / 2, id: 2 };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchEnd", touchPoints: (typeof first)[]) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints });

  await touch("touchStart", [first]);
  await touch("touchStart", [first, second]);
  await touch("touchEnd", []);

  // Nothing was painted, and one Undo removes the area itself, so no stroke step was added.
  await expect(page.getByRole("button", { name: "Area 1(not painted yet)" })).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Area 1/ })).toHaveCount(0);
});
