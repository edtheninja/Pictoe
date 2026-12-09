import { expect, test } from "@playwright/test";
import { openTestPhoto } from "./helpers";

/** Hosts the page loads fonts from. Not the cloud tier, and not what this test is about. */
const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];

/** A build with no gateway address behaves as the editor always has: no cloud control, and no
 *  request to anywhere but the app itself (and its font host). */
test("without a cloud gateway there is no cloud control and no outside request", async ({
  page,
}) => {
  const outside: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    const local = ["127.0.0.1", "localhost"].includes(url.hostname);
    if (!local && !FONT_HOSTS.includes(url.hostname) && url.protocol.startsWith("http")) {
      outside.push(r.url());
    }
  });
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Local", exact: true }).click();
  await expect(page.getByRole("button", { name: "Radial", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Select subject" })).toHaveCount(0);
  await expect(page.getByText("Cloud tools")).toHaveCount(0);
  expect(outside).toEqual([]);
});
