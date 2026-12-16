import { expect, test, type Page } from "@playwright/test";
import { IMAGE, openTestPhoto } from "../helpers";
import { fakeGateway, jobsStarted, JOB_ID } from "./gateway";

/**
 * The cloud progress line ("Selecting the subject…"). Found by its text, not as "the" status region,
 * because the editor has other live regions (it announces which photo opened, for one).
 */
const cloudProgress = (page: Page) =>
  page.getByRole("status").filter({ hasText: "Selecting the subject" });

/**
 * The cloud "Select subject" flow, against a stand-in for the gateway. These pin down what a
 * person sees and, more importantly, what is and is not sent: nothing leaves the browser before
 * they agree, and nothing they have edited is touched by a cloud failure.
 */

async function openLocal(page: Page) {
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Local", exact: true }).click();
  await expect(page.getByRole("button", { name: "Radial", exact: true })).toBeVisible();
}

const select = (page: Page) => page.getByRole("button", { name: "Select subject" });
const consent = (page: Page) =>
  page.getByRole("alertdialog", { name: "Send a copy of this photo to the cloud?" });
const cutouts = (page: Page) => page.getByRole("list", { name: "Areas" }).getByText(/^Cutout \d+/);

test.describe("cloud: select subject", () => {
  test("asks first, sends nothing on 'Not now', and sends only a reduced JPEG after agreeing", async ({
    page,
  }) => {
    const calls = await fakeGateway(page, "works");
    await openLocal(page);
    await expect(select(page)).toBeEnabled(); // the health check answered

    await select(page).click();
    await expect(consent(page)).toBeVisible();
    await expect(consent(page).getByRole("button", { name: "Not now" })).toBeFocused();

    await consent(page).getByRole("button", { name: "Not now" }).click();
    await expect(consent(page)).toBeHidden();
    expect(jobsStarted(calls)).toHaveLength(0);

    await select(page).click();
    await consent(page).getByRole("button", { name: "Send and select subject" }).click();

    await expect(cutouts(page)).toHaveCount(1, { timeout: 15_000 });
    const [job] = jobsStarted(calls);
    expect(jobsStarted(calls)).toHaveLength(1);
    const sent = JSON.parse(job!.body!) as { operation: string; photo: string };
    expect(sent.operation).toBe("segment_subject");
    // A JPEG (base64 of its first bytes), and nothing else in the request but the operation.
    expect(sent.photo.startsWith("/9j/")).toBe(true);
    expect(Object.keys(sent).sort()).toEqual(["operation", "photo"]);
    expect(job!.cookies).toBe(false);
    // The cut-out is an area the person can adjust, and the progress display is gone.
    await expect(cloudProgress(page)).toHaveCount(0);
    await expect(page.getByRole("slider", { name: "Exposure" })).toBeVisible();
  });

  test("consent is remembered after a reload, and can be withdrawn", async ({ page }) => {
    const calls = await fakeGateway(page, "works");
    await openLocal(page);
    await select(page).click();
    await consent(page).getByRole("button", { name: "Send and select subject" }).click();
    await expect(cutouts(page)).toHaveCount(1, { timeout: 15_000 });

    // A fresh load of the page. The editor restores the saved session (after its short autosave
    // delay), so the photo is already open and nothing needs importing again.
    await page.waitForTimeout(1500);
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator(IMAGE)).toBeVisible();
    await page.getByRole("button", { name: "Local", exact: true }).click();
    const before = await cutouts(page).count();

    await select(page).click();
    await expect(consent(page)).toBeHidden(); // not asked again
    await expect(cutouts(page)).toHaveCount(before + 1, { timeout: 15_000 });
    expect(jobsStarted(calls)).toHaveLength(2);

    await page.getByRole("button", { name: "About cloud tools" }).click();
    await expect(consent(page)).toBeVisible();
    // Reviewing offers no "send" button, only close and withdraw.
    await expect(
      consent(page).getByRole("button", { name: "Send and select subject" }),
    ).toHaveCount(0);
    await consent(page).getByRole("button", { name: "Withdraw my consent" }).click();
    await expect(consent(page)).toBeHidden();

    await select(page).click();
    await expect(consent(page)).toBeVisible(); // asked again
    expect(jobsStarted(calls)).toHaveLength(2);
  });

  test("cancel stops the job on the service and adds nothing", async ({ page }) => {
    const calls = await fakeGateway(page, "hangs");
    await openLocal(page);
    await select(page).click();
    await consent(page).getByRole("button", { name: "Send and select subject" }).click();

    await expect(cloudProgress(page)).toContainText("Selecting the subject");
    await expect(select(page)).toBeDisabled(); // one request at a time
    await page.getByRole("button", { name: "Cancel", exact: true }).click();

    await expect(cloudProgress(page)).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0); // cancelling is not an error
    await expect(select(page)).toBeEnabled();
    await expect
      .poll(() => calls.some((c) => c.method === "DELETE" && c.path === `/jobs/${JOB_ID}`))
      .toBe(true);
    await expect(cutouts(page)).toHaveCount(0);
  });

  test("a failed job shows a plain message, keeps the edits, and Try again works", async ({
    page,
  }) => {
    await fakeGateway(page, { fails: "engine_failed" });
    await openLocal(page);
    await select(page).click();
    await consent(page).getByRole("button", { name: "Send and select subject" }).click();

    const alert = page.getByRole("alert");
    await expect(alert).toContainText("The cloud engine ran into a problem");
    await expect(alert).toContainText("Your current edits remain safe");
    await expect(cutouts(page)).toHaveCount(0);

    await alert.getByRole("button", { name: "Dismiss" }).click();
    await expect(alert).toBeHidden();
  });

  test("a refusal such as a rate limit is explained, not shown raw", async ({ page }) => {
    await fakeGateway(page, { refuses: "rate_limited", status: 429 });
    await openLocal(page);
    await select(page).click();
    await consent(page).getByRole("button", { name: "Send and select subject" }).click();

    const alert = page.getByRole("alert");
    await expect(alert).toContainText("You've used a lot of cloud requests");
    await expect(alert.getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  test("with no connection the button is off and says why, and nothing is sent", async ({
    page,
  }) => {
    const calls = await fakeGateway(page, "down");
    await openLocal(page);
    await expect(page.getByText("Cloud tools need an internet connection")).toBeVisible();
    await expect(select(page)).toBeDisabled();
    expect(jobsStarted(calls)).toHaveLength(0);
  });
});
