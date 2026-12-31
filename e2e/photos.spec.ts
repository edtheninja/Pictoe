import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { IMAGE } from "./helpers";
import {
  closeButton,
  database,
  dominantColour,
  exposure,
  heading,
  openPhoto,
  openPhotos,
  photoButton,
  photoList,
  photoRecords,
  removeWithDelete,
  threePhotos,
} from "./photoHelpers";

/**
 * Several photos in one session (M10 filmstrip, slice 2; docs/filmstrip-design.md): adding,
 * switching, removing, and finding them all again after a reload. The strip of thumbnails is
 * covered in filmstrip.spec.ts.
 */

test.describe("one photo", () => {
  test("shows no list of photos, and the Pictoe button is still the way back to the import screen", async ({
    page,
  }) => {
    const [first] = await threePhotos(page);
    await openPhotos(page, [first!]);
    await expect(photoList(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Return to import screen" })).toBeVisible();
    await expect(closeButton(page)).toHaveCount(0);
  });
});

test.describe("several photos", () => {
  test("choosing three at once opens the first and keeps all three", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    await expect(heading(page, "red.png")).toBeVisible();
    await expect(photoList(page).getByRole("option")).toHaveCount(3);
    await expect(photoButton(page, "red.png")).toHaveAttribute("aria-selected", "true");
    await expect(photoButton(page, "green.png")).not.toHaveAttribute("aria-selected", "true");
    await expect.poll(() => dominantColour(page)).toBe("red");
    await expect.poll(() => photoRecords(page)).toHaveLength(3);
  });

  test("each photo keeps its own edit while you move between them, and all survive a reload", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));

    // Edit each differently: red brighter, green darker, blue left alone.
    await exposure(page).focus();
    await page.keyboard.press("End");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");

    await openPhoto(page, "green.png");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "0"); // red's edit stays with red
    await exposure(page).focus();
    await page.keyboard.press("Home");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "-100");

    await openPhoto(page, "blue.png");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "0");

    // Back around: each has what it was given.
    await openPhoto(page, "red.png");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");
    await openPhoto(page, "green.png");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "-100");

    // The photos that were worked on are marked, and the untouched one is not.
    await expect(photoButton(page, "red.png")).toHaveAccessibleName("red.png, edited");
    await expect(photoButton(page, "green.png")).toHaveAccessibleName("green.png, edited");
    await expect(photoButton(page, "blue.png")).toHaveAccessibleName("blue.png");

    // Reload: all three are back, with their edits, and the photo that was open is open.
    await page.waitForTimeout(1500); // the last change is saved a moment after it is made
    await page.reload({ waitUntil: "networkidle" });
    await expect(heading(page, "green.png")).toBeVisible();
    await expect(photoList(page).getByRole("option")).toHaveCount(3);
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "-100");
    await openPhoto(page, "red.png");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");
    await openPhoto(page, "blue.png");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "0");
  });

  test("an edit made just before switching is not lost, even if the page is reloaded at once", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    await exposure(page).focus();
    await page.keyboard.press("End");
    await openPhoto(page, "green.png"); // switched straight away, long before the 800 ms save
    await page.waitForTimeout(1500);
    await page.reload({ waitUntil: "networkidle" });
    await openPhoto(page, "red.png");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");
  });

  test("the canvas shows the photo that was chosen, and only one photo is ever kept in the Worker", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    await expect.poll(() => dominantColour(page)).toBe("red");
    const workersBefore = page.workers().length;

    for (const [name, colour] of [
      ["green.png", "green"],
      ["blue.png", "blue"],
      ["red.png", "red"],
      ["blue.png", "blue"],
      ["green.png", "green"],
    ] as const) {
      await openPhoto(page, name);
      await expect.poll(() => dominantColour(page)).toBe(colour);
    }
    expect(page.workers().length).toBe(workersBefore);
  });

  test("clicking through photos quickly ends on the last one clicked", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    await photoButton(page, "green.png").click();
    await photoButton(page, "blue.png").click();
    await expect(heading(page, "blue.png")).toBeVisible();
    await expect(photoButton(page, "blue.png")).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => dominantColour(page)).toBe("blue");
    await expect(page.getByText("Opening…")).toHaveCount(0);
    // And it stays there: the earlier photo does not arrive late and take over.
    await page.waitForTimeout(500);
    await expect(heading(page, "blue.png")).toBeVisible();
  });

  test("undo history is kept for each photo while the tab is open", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    await exposure(page).focus();
    await page.keyboard.press("End");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");

    await openPhoto(page, "green.png");
    await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled(); // green has no history
    await openPhoto(page, "red.png");
    await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "0");
  });

  test("Add photos keeps the open photo open and adds the new ones beside it", async ({ page }) => {
    const [red, green, blue] = await threePhotos(page);
    await openPhotos(page, [red!]);
    await exposure(page).focus();
    await page.keyboard.press("End");

    await page.setInputFiles(
      "input[type=file]",
      [green!, blue!].map((p) => ({ name: p.name, mimeType: "image/png", buffer: p.buffer })),
    );
    await expect(photoList(page).getByRole("option")).toHaveCount(3);
    await expect(heading(page, "red.png")).toBeVisible();
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");
    await expect.poll(() => photoRecords(page)).toHaveLength(3);
    // In the order they were added.
    await expect.poll(async () => (await database(page)).meta?.order.length).toBe(3);
  });

  test("a file that isn't a usable photo is reported, and the others still open", async ({
    page,
  }) => {
    const [red, green] = await threePhotos(page);
    await openPhotos(page, [red!]);
    await page.setInputFiles("input[type=file]", [
      { name: "green.png", mimeType: "image/png", buffer: green!.buffer },
      { name: "notes.png", mimeType: "image/png", buffer: Buffer.from("this is not an image") },
    ]);
    await expect(photoList(page).getByRole("option")).toHaveCount(2);
    await expect(page.getByText(/couldn't open 1 of 2 photos/)).toBeVisible();
  });

  test("a photo that can't be opened is reported and the open photo stays open", async ({
    page,
  }) => {
    const [red, green] = await threePhotos(page);
    await openPhotos(page, [red!, green!]);
    await expect.poll(() => photoRecords(page)).toHaveLength(2);

    // Damage green's saved picture so it can't be decoded, then reload.
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open("pictoe", 1);
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction("session", "readwrite");
            const store = tx.objectStore("session");
            const keys = store.getAllKeys();
            keys.onsuccess = () => {
              for (const key of keys.result as string[]) {
                if (!String(key).startsWith("photo:")) continue;
                const get = store.get(key);
                get.onsuccess = () => {
                  const record = get.result;
                  if (record.name === "green.png") {
                    store.put({ ...record, imageBlob: new Blob(["not a picture"]) }, key);
                  }
                };
              }
            };
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
    );
    await page.reload({ waitUntil: "networkidle" });
    await expect(heading(page, "red.png")).toBeVisible();

    await photoButton(page, "green.png").click();
    await expect(page.getByText(/couldn't open green\.png/)).toBeVisible();
    await expect(heading(page, "red.png")).toBeVisible(); // red is still open, unchanged
    await expect(photoButton(page, "red.png")).toHaveAttribute("aria-selected", "true");
    await expect(photoButton(page, "green.png")).toBeVisible(); // and green is still in the strip
  });
});

test.describe("removing photos", () => {
  test("Close photo removes the open photo and opens its neighbour, asking first if it was edited", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    await openPhoto(page, "green.png");
    await exposure(page).focus();
    await page.keyboard.press("End");

    await closeButton(page).click();
    const question = page.getByRole("alertdialog");
    await expect(question).toContainText("Remove green.png?");
    await expect(question).toContainText("edits will be lost");

    // Keeping it changes nothing.
    await question.getByRole("button", { name: "Keep photo" }).click();
    await expect(heading(page, "green.png")).toBeVisible();
    await expect(photoList(page).getByRole("option")).toHaveCount(3);

    await closeButton(page).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove photo" }).click();
    await expect(heading(page, "blue.png")).toBeVisible(); // the neighbour that takes its place
    await expect(photoList(page).getByRole("option")).toHaveCount(2);
    await expect(photoButton(page, "green.png")).toHaveCount(0);
    await expect.poll(() => dominantColour(page)).toBe("blue");
  });

  test("a photo with no edits is removed without asking", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    await closeButton(page).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(heading(page, "green.png")).toBeVisible();
    await expect(photoList(page).getByRole("option")).toHaveCount(2);
  });

  test("a removed photo stays gone after a reload, even when it had an edit waiting to be saved", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    await expect.poll(() => photoRecords(page)).toHaveLength(3);
    await exposure(page).focus();
    await page.keyboard.press("End"); // a save is now waiting
    await removeWithDelete(page, "red.png"); // edited, so it asks
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove photo" }).click();
    await expect(heading(page, "green.png")).toBeVisible();

    await page.waitForTimeout(1800); // longer than the save delay
    await expect.poll(() => photoRecords(page)).toHaveLength(2);
    expect((await database(page)).meta?.order).toHaveLength(2);

    await page.reload({ waitUntil: "networkidle" });
    await expect(photoList(page).getByRole("option")).toHaveCount(2);
    await expect(photoButton(page, "red.png")).toHaveCount(0);
  });

  test("removing a photo that isn't open leaves the open one alone", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    await removeWithDelete(page, "blue.png");
    await expect(photoList(page).getByRole("option")).toHaveCount(2);
    await expect(heading(page, "red.png")).toBeVisible();
    await expect.poll(() => photoRecords(page)).toHaveLength(2);
  });

  test("removing down to one photo goes back to looking like a single photo, and the last one returns to the import screen", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    await closeButton(page).click(); // red, unedited: no question
    await expect(heading(page, "green.png")).toBeVisible(); // its neighbour has opened before the next click
    await closeButton(page).click(); // green, unedited
    await expect(heading(page, "blue.png")).toBeVisible();
    await expect(photoList(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Return to import screen" })).toBeVisible();
    await expect.poll(() => photoRecords(page)).toHaveLength(1);

    await page.getByRole("button", { name: "Return to import screen" }).click();
    await expect(page.locator(IMAGE)).toHaveCount(0);
    await expect.poll(async () => (await database(page)).keys).toEqual([]);
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator(IMAGE)).toHaveCount(0);
  });
});

test("a photo from a previous visit is still there beside new ones (the old single photo is moved, then added to)", async ({
  page,
}) => {
  const [red, green] = await threePhotos(page);
  await openPhotos(page, [red!]);
  await expect.poll(() => photoRecords(page)).toHaveLength(1);
  await page.waitForTimeout(1200);
  await page.reload({ waitUntil: "networkidle" });
  await expect(heading(page, "red.png")).toBeVisible();
  await page.setInputFiles("input[type=file]", {
    name: "green.png",
    mimeType: "image/png",
    buffer: green!.buffer,
  });
  await expect(photoList(page).getByRole("option")).toHaveCount(2);
  await openPhoto(page, "green.png");
  await expect.poll(() => dominantColour(page)).toBe("green");
});

test("the list of photos, the header with several photos, and the remove question have no accessibility violations", async ({
  page,
}) => {
  const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
  const scan = async () => (await new AxeBuilder({ page }).withTags(tags).analyze()).violations;

  await openPhotos(page, await threePhotos(page));
  await exposure(page).focus();
  await page.keyboard.press("End"); // so the photo is edited and Close photo asks
  expect(await scan()).toEqual([]);

  await closeButton(page).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  expect(await scan()).toEqual([]);
});
