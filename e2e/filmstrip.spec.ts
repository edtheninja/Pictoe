import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { IMAGE } from "./helpers";
import {
  closeButton,
  database,
  exposure,
  heading,
  openPhotos,
  photoButton,
  photoList,
  solidPng,
  threePhotos,
} from "./photoHelpers";

/**
 * The filmstrip and the phone sheet (M10 filmstrip, slice 3; docs/filmstrip-design.md, section 5):
 * thumbnails that show the edit, the strip's layout at every size, its keyboard and screen-reader
 * behaviour, and the sheet that stands in for it on a phone.
 */

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const violations = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map((v) => ({
    id: v.id,
    help: v.help,
    nodes: v.nodes.map((n) => n.html.slice(0, 160)),
  }));

const strip = (page: Page) => page.getByRole("region", { name: "Photo strip" });
const thumbKeys = async (page: Page) =>
  (await database(page)).keys.filter((key) => key.startsWith("thumb:"));

/** The average colour and size of the picture inside a photo's strip option. */
async function thumbnail(page: Page, name: string) {
  return page.evaluate(async (name) => {
    const option = [...document.querySelectorAll('[role="option"]')].find((o) =>
      o.getAttribute("aria-label")?.startsWith(name),
    );
    const img = option?.querySelector("img");
    if (!img) return null;
    await img.decode().catch(() => {});
    if (img.naturalWidth === 0) return null; // not a picture yet
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i]! + data[i + 1]! + data[i + 2]!;
    return {
      brightness: sum / (data.length / 4),
      width: img.naturalWidth,
      height: img.naturalHeight,
    };
  }, name);
}

const sizes = [
  { name: "desktop", width: 1280, height: 800, touch: false, strip: true },
  { name: "tablet", width: 768, height: 1024, touch: true, strip: true },
  { name: "phone", width: 390, height: 844, touch: true, strip: false },
  { name: "small phone", width: 360, height: 640, touch: true, strip: false },
];

for (const vp of sizes) {
  test.describe(`photos at ${vp.name} size`, () => {
    test.use({
      viewport: { width: vp.width, height: vp.height },
      hasTouch: vp.touch,
      isMobile: vp.touch && vp.width < 700,
    });

    test("one photo looks exactly as it always has: no strip, no Photos button", async ({
      page,
    }) => {
      const [first] = await threePhotos(page);
      await openPhotos(page, [first!]);
      await expect(strip(page)).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Photos \(/ })).toHaveCount(0);
    });

    test("the page never scrolls sideways, and nothing in the header is cut off", async ({
      page,
    }) => {
      await openPhotos(page, await threePhotos(page));
      await expect(heading(page, "red.png")).toBeVisible();
      const widths = await page.evaluate(() => ({
        page: document.documentElement.scrollWidth,
        view: document.documentElement.clientWidth,
        header: document.querySelector("header")!.scrollWidth,
        headerView: document.querySelector("header")!.clientWidth,
      }));
      expect(widths.page).toBeLessThanOrEqual(widths.view);
      expect(widths.header).toBeLessThanOrEqual(widths.headerView);
      for (const button of await page.locator("header button").all()) {
        if (!(await button.isVisible())) continue;
        const box = (await button.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 0.5);
      }
    });

    test("has no accessibility violations, with the strip or the sheet in view", async ({
      page,
    }) => {
      await openPhotos(page, await threePhotos(page));
      await expect(heading(page, "red.png")).toBeVisible();
      expect(await violations(page)).toEqual([]);
      if (!vp.strip) {
        await page.getByRole("button", { name: "Photos (3)" }).click();
        await expect(page.getByRole("dialog", { name: "Photos (3)" })).toBeVisible();
        await page.waitForTimeout(400); // the sheet slides in
        expect(await violations(page)).toEqual([]);
      }
    });

    if (vp.strip) {
      test("the strip sits under the photo and above the tools, and no tool panel covers the photo", async ({
        page,
      }) => {
        await openPhotos(page, await threePhotos(page));
        await expect(strip(page)).toBeVisible();
        for (const tool of ["Color", "Crop", "Presets"]) {
          const button = page.getByRole("button", { name: tool, exact: true });
          const panel = page.locator('section[aria-label$="controls"]');
          await button.click();
          // The panel takes a moment to appear; only if it never does was the click a close.
          if (
            !(await panel.waitFor({ timeout: 1500 }).then(
              () => true,
              () => false,
            ))
          ) {
            await button.click();
          }
          await expect(panel).toBeVisible();
          await page.waitForTimeout(300);

          const image = (await page.locator(IMAGE).boundingBox())!;
          const bar = (await strip(page).boundingBox())!;
          const dock = (await button.boundingBox())!;
          const sheet = (await panel.boundingBox())!;
          expect(bar.y + bar.height, "strip is above the tool dock").toBeLessThanOrEqual(
            dock.y + 1,
          );
          expect(image.y + image.height, `${tool}: photo is above the strip`).toBeLessThanOrEqual(
            bar.y + 1,
          );
          const overlap =
            vp.width >= 1024 ? image.x + image.width - sheet.x : image.y + image.height - sheet.y;
          expect(overlap, `${tool} panel overlaps the photo by ${overlap}px`).toBeLessThanOrEqual(
            1,
          );
        }
      });

      test("every thumbnail is a small real picture and big enough to touch", async ({ page }) => {
        await openPhotos(page, await threePhotos(page));
        await expect.poll(() => thumbnail(page, "blue.png"), { timeout: 10000 }).not.toBeNull();
        for (const name of ["red.png", "green.png", "blue.png"]) {
          const picture = (await thumbnail(page, name))!;
          expect(picture.width, `${name} width`).toBeGreaterThan(0);
          expect(Math.max(picture.width, picture.height), `${name} size`).toBeLessThanOrEqual(160);
          const box = (await photoButton(page, name).boundingBox())!;
          expect(box.width, `${name} touch width`).toBeGreaterThanOrEqual(44);
          expect(box.height, `${name} touch height`).toBeGreaterThanOrEqual(44);
        }
      });
    }

    if (!vp.strip) {
      test("a Photos button opens a sheet of thumbnails, and choosing one opens it and closes the sheet", async ({
        page,
      }) => {
        await openPhotos(page, await threePhotos(page));
        await expect(strip(page)).toBeHidden();
        const trigger = page.getByRole("button", { name: "Photos (3)" });
        const triggerBox = (await trigger.boundingBox())!;
        expect(triggerBox.width).toBeGreaterThanOrEqual(44);
        expect(triggerBox.height).toBeGreaterThanOrEqual(44);

        await trigger.click();
        const sheet = page.getByRole("dialog", { name: "Photos (3)" });
        await expect(sheet).toBeVisible();
        await expect(sheet.getByRole("button", { name: "red.png", exact: true })).toHaveAttribute(
          "aria-current",
          "true",
        );
        for (const name of ["red.png", "green.png", "blue.png"]) {
          for (const control of [
            sheet.getByRole("button", { name, exact: true }),
            sheet.getByRole("button", { name: `Remove ${name}` }),
          ]) {
            const box = (await control.boundingBox())!;
            expect(Math.round(box.width * 10) / 10, `${name} control width`).toBeGreaterThanOrEqual(
              44,
            );
            expect(
              Math.round(box.height * 10) / 10,
              `${name} control height`,
            ).toBeGreaterThanOrEqual(44);
          }
        }

        await sheet.getByRole("button", { name: "green.png", exact: true }).click();
        await expect(heading(page, "green.png")).toBeVisible();
        await expect(sheet).toBeHidden();
        await expect(page.getByRole("button", { name: "Photos (3)" })).toBeVisible();
      });

      test("a photo can be removed from the sheet, asking first when it has edits", async ({
        page,
      }) => {
        await openPhotos(page, await threePhotos(page));
        await exposure(page).focus();
        await page.keyboard.press("End"); // red now has an edit

        await page.getByRole("button", { name: "Photos (3)" }).click();
        const sheet = page.getByRole("dialog", { name: /^Photos \(/ }); // its count changes
        await sheet.getByRole("button", { name: "Remove blue.png" }).click(); // no edits: gone
        await expect(page.getByRole("alertdialog")).toHaveCount(0);
        await expect(sheet.getByRole("button", { name: "blue.png", exact: true })).toHaveCount(0);

        await sheet.getByRole("button", { name: "Remove red.png" }).click();
        const question = page.getByRole("alertdialog");
        await expect(question).toContainText("Remove red.png?");
        await question.getByRole("button", { name: "Keep photo" }).click();
        await expect(sheet.getByRole("button", { name: "red.png, edited" })).toBeVisible();
      });
    }
  });
}

test.describe("the strip on a desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("shows the three photos in order, with the open one selected", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    await expect(strip(page)).toBeVisible();
    await expect(photoList(page).getByRole("option")).toHaveCount(3);
    await expect(photoList(page).getByRole("option")).toHaveText(["", "", ""]); // pictures, no text
    await expect(photoButton(page, "red.png")).toHaveAttribute("aria-selected", "true");
    await expect(photoButton(page, "red.png")).toHaveAttribute("aria-posinset", "1");
    await expect(photoButton(page, "blue.png")).toHaveAttribute("aria-setsize", "3");
  });

  test("a thumbnail shows its photo's edit, a moment after the edit stops", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    for (const name of ["red.png", "green.png", "blue.png"]) {
      await expect
        .poll(async () => (await thumbnail(page, name))?.brightness, { timeout: 10000 })
        .toBeGreaterThan(0);
    }
    const before = (await thumbnail(page, "red.png"))!.brightness;
    const greenBefore = (await thumbnail(page, "green.png"))!.brightness;

    await exposure(page).focus();
    await page.keyboard.press("End"); // as bright as it goes
    await expect
      .poll(async () => (await thumbnail(page, "red.png"))?.brightness, { timeout: 8000 })
      .toBeGreaterThan(before + 60);
    expect((await thumbnail(page, "green.png"))!.brightness).toBeCloseTo(greenBefore, 0);
    await expect(photoButton(page, "red.png")).toHaveAccessibleName("red.png, edited");
  });

  test("the thumbnail is brought up to date when you leave the photo, however quickly", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    await expect
      .poll(async () => (await thumbnail(page, "red.png"))?.brightness)
      .toBeGreaterThan(0);
    const before = (await thumbnail(page, "red.png"))!.brightness;
    await exposure(page).focus();
    await page.keyboard.press("End");
    await photoButton(page, "green.png").click(); // gone before the moment's wait is up
    await expect(heading(page, "green.png")).toBeVisible();
    await expect
      .poll(async () => (await thumbnail(page, "red.png"))?.brightness, { timeout: 8000 })
      .toBeGreaterThan(before + 60);
  });

  test("thumbnails are kept: saved with the photos, back after a reload, and deleted with a photo", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    await expect.poll(() => thumbKeys(page), { timeout: 8000 }).toHaveLength(3);
    await page.reload({ waitUntil: "networkidle" });
    await expect(photoList(page).getByRole("option")).toHaveCount(3);
    await expect.poll(async () => (await thumbnail(page, "blue.png"))?.width).toBeGreaterThan(0);

    await photoButton(page, "blue.png").focus();
    await page.keyboard.press("Delete");
    // An untouched photo goes without being asked about, even after a reload.
    await expect(photoList(page).getByRole("option")).toHaveCount(2);
    await expect.poll(() => thumbKeys(page)).toHaveLength(2);
  });

  test("photos saved without thumbnails (by the last version) get them on the next visit", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    await expect.poll(() => thumbKeys(page), { timeout: 8000 }).toHaveLength(3);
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
                if (String(key).startsWith("thumb:")) store.delete(key);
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
    expect(await thumbKeys(page)).toHaveLength(0);
    await page.reload({ waitUntil: "networkidle" });
    await expect.poll(() => thumbKeys(page), { timeout: 10000 }).toHaveLength(3);
    for (const name of ["red.png", "green.png", "blue.png"]) {
      await expect.poll(async () => (await thumbnail(page, name))?.width).toBeGreaterThan(0);
    }
  });

  test("has one stop in the Tab order, and the arrow keys, Home and End move between photos without opening them", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    const options = photoList(page).getByRole("option");
    await expect(options.nth(0)).toHaveAttribute("tabindex", "0");
    await expect(options.nth(1)).toHaveAttribute("tabindex", "-1");
    await expect(options.nth(2)).toHaveAttribute("tabindex", "-1");

    await options.nth(0).focus();
    await page.keyboard.press("ArrowRight");
    await expect(options.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(options.nth(2)).toBeFocused();
    await page.keyboard.press("ArrowRight"); // stops at the end
    await expect(options.nth(2)).toBeFocused();
    await expect(heading(page, "red.png")).toBeVisible(); // moving did not open anything
    await page.keyboard.press("Home");
    await expect(options.nth(0)).toBeFocused();
    await page.keyboard.press("End");
    await expect(options.nth(2)).toBeFocused();
    // The stop in the Tab order is where focus was left.
    await expect(options.nth(2)).toHaveAttribute("tabindex", "0");
    await expect(options.nth(0)).toHaveAttribute("tabindex", "-1");

    await page.keyboard.press("Tab"); // leaves the strip: it is one stop
    await expect(page.locator('[role="option"]:focus')).toHaveCount(0);
  });

  test("Enter and Space open the photo that has focus", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    const options = photoList(page).getByRole("option");
    await options.nth(0).focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(heading(page, "green.png")).toBeVisible();
    await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(options.nth(0)).toHaveAttribute("aria-selected", "false");
    await page.keyboard.press("End");
    await page.keyboard.press(" ");
    await expect(heading(page, "blue.png")).toBeVisible();
    await expect(options.nth(2)).toBeFocused(); // focus stays where the person is working
  });

  test("announces which photo opened, and says nothing when photos are only added", async ({
    page,
  }) => {
    const [red, green, blue] = await threePhotos(page);
    await openPhotos(page, [red!]);
    const spoken = (text: string | RegExp) => page.locator('[role="status"]', { hasText: text });
    await expect(page.locator('[role="status"]', { hasText: /Opened/ })).toHaveCount(0);

    await page.setInputFiles(
      "input[type=file]",
      [green!, blue!].map((p) => ({ name: p.name, mimeType: "image/png", buffer: p.buffer })),
    );
    await expect(photoList(page).getByRole("option")).toHaveCount(3);
    await expect(page.locator('[role="status"]', { hasText: /Opened/ })).toHaveCount(0);

    await photoButton(page, "green.png").click();
    await expect(spoken("Opened green.png, 2 of 3")).toHaveCount(1);
    await photoButton(page, "blue.png").click();
    await expect(spoken("Opened blue.png, 3 of 3")).toHaveCount(1);

    // Closing the open photo opens its neighbour, and that is announced too.
    await closeButton(page).click();
    // Blue was last, so the one before it opens. It may be announced at once or a moment later.
    await expect(spoken("Opened green.png, 2 of 2")).toHaveCount(1);
  });

  test("keeps the open photo in view when there are more photos than fit", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const many = [];
    for (let i = 0; i < 24; i++) {
      many.push({
        name: `p${String(i).padStart(2, "0")}.png`,
        buffer: await solidPng(page, [(i * 12) % 256, 80, (i * 7) % 256]),
      });
    }
    await openPhotos(page, many);
    await expect(photoList(page).getByRole("option")).toHaveCount(24);

    const list = photoList(page);
    expect(await list.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await photoButton(page, "p00.png").focus();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await expect(heading(page, "p23.png")).toBeVisible();

    const inView = async () => {
      const box = (await photoButton(page, "p23.png").boundingBox())!;
      const bar = (await list.boundingBox())!;
      return box.x >= bar.x - 1 && box.x + box.width <= bar.x + bar.width + 1;
    };
    await expect.poll(inView).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
});
