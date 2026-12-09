import { expect, test, type Page } from "@playwright/test";
import { openTestPhoto } from "../helpers";
import { fakeGateway, jobsStarted } from "./gateway";

/**
 * Typing a cloud request into the Intent Bar. It must lead to the same safe flow as the Local
 * panel (consent first, nothing sent until the person agrees), and a request the editor can't
 * do yet must say so and send nothing.
 */

async function openIntent(page: Page) {
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Intent", exact: true }).click();
  await expect(page.getByLabel("Describe the change you want")).toBeVisible();
}

async function ask(page: Page, text: string) {
  await page.getByLabel("Describe the change you want").fill(text);
  await page.getByRole("button", { name: "Suggest", exact: true }).click();
}

const select = (page: Page) => page.getByRole("button", { name: "Select subject" });
const consent = (page: Page) =>
  page.getByRole("alertdialog", { name: "Send a copy of this photo to the cloud?" });

test.describe("cloud: Intent Bar routing", () => {
  test("'select the subject' offers the cloud action, asks first, and ends with a new area", async ({
    page,
  }) => {
    const calls = await fakeGateway(page, "works");
    await openIntent(page);
    await ask(page, "select the subject");

    await expect(page.getByText("This runs online.")).toBeVisible();
    await expect(page.getByText("didn't recognise that yet")).toHaveCount(0);
    expect(jobsStarted(calls)).toHaveLength(0); // typing a request sends nothing

    await expect(select(page)).toBeEnabled();
    await select(page).click();
    await expect(consent(page)).toBeVisible();
    await consent(page).getByRole("button", { name: "Not now" }).click();
    expect(jobsStarted(calls)).toHaveLength(0);

    await select(page).click();
    await consent(page).getByRole("button", { name: "Send and select subject" }).click();
    await expect(page.getByText("The subject is now an area called Cutout 1")).toBeVisible({
      timeout: 15_000,
    });
    expect(jobsStarted(calls)).toHaveLength(1);
    expect(JSON.parse(jobsStarted(calls)[0]!.body!)).toMatchObject({
      operation: "segment_subject",
    });

    // The area is where the message says it is.
    await page.getByRole("button", { name: "Local", exact: true }).click();
    await expect(page.getByRole("list", { name: "Areas" }).getByText("Cutout 1")).toBeVisible();
  });

  test("an operation that isn't built yet says so and sends nothing", async ({ page }) => {
    const calls = await fakeGateway(page, "works");
    await openIntent(page);
    await ask(page, "remove the person");

    await expect(page.getByText("isn't available yet")).toBeVisible();
    await expect(select(page)).toHaveCount(0);
    await expect(page.getByText("didn't recognise that yet")).toHaveCount(0);
    expect(jobsStarted(calls)).toHaveLength(0);
  });

  test("with no connection it says so instead of offering a button that can't work", async ({
    page,
  }) => {
    const calls = await fakeGateway(page, "down");
    await openIntent(page);
    await expect(async () => {
      await ask(page, "cut out the subject");
      await expect(page.getByText("needs an internet connection")).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 10_000 }); // the first reachability check may still be running
    await expect(select(page)).toHaveCount(0);
    expect(jobsStarted(calls)).toHaveLength(0);
  });

  test("'make the subject stand out' stays a local edit and reaches for no cloud", async ({
    page,
  }) => {
    const calls = await fakeGateway(page, "works");
    await openIntent(page);
    await ask(page, "make the subject stand out");

    await expect(page.getByRole("button", { name: "Apply" }).first()).toBeVisible();
    await expect(page.getByText("This runs online.")).toHaveCount(0);
    expect(jobsStarted(calls)).toHaveLength(0);
  });
});
