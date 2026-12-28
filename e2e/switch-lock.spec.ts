import { expect, test } from "@playwright/test";
import { makePng, openTestPhoto } from "./helpers";
import { photoButton } from "./photoHelpers";

test("the controls are locked while another photo is still loading", async ({ page }) => {
  // Lets the test hold back the loading of pictures.
  await page.addInitScript(() => {
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      ...src,
      set(value: string) {
        const wait = (window as { slow?: number }).slow ?? 0;
        if (wait) setTimeout(() => src.set!.call(this, value), wait);
        else src.set!.call(this, value);
      },
    });
  });
  await openTestPhoto(page);
  const buffer = await makePng(page, 320, 240);
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles({ name: "other.png", mimeType: "image/png", buffer });
  const heading = (name: string) =>
    page.getByRole("heading", { name: `Editing ${name} in Pictoe` });
  await photoButton(page, "test.png").click();
  await expect(heading("test.png")).toBeVisible();

  const busy = page.locator("[aria-busy=true][inert]");
  await page.evaluate(() => ((window as { slow?: number }).slow = 2000));
  await photoButton(page, "other.png").click();
  await expect(busy).toHaveCount(1);
  await expect(heading("other.png")).toBeVisible({ timeout: 15_000 });
  await expect(busy).toHaveCount(0);
});
