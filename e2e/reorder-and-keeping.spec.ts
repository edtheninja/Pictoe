import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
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
 * M10 filmstrip, slice 4 (docs/filmstrip-design.md): putting photos in a different order, dropping
 * photos onto the editor, saying so when photos aren't being kept, and asking the browser to keep
 * them. Slices 1 to 3 are covered by library.spec, photos.spec and filmstrip.spec.
 */

const note = (page: Page) => page.getByRole("status").filter({ hasText: /browser|storage/ });

/** The photos' file names in the order the strip shows them. */
async function order(page: Page): Promise<string[]> {
  const names = await photoList(page)
    .getByRole("option")
    .evaluateAll((options) => options.map((o) => o.getAttribute("aria-label") ?? ""));
  return names.map((name) => name.replace(/, edited$/, ""));
}

async function savedOrder(page: Page): Promise<string[]> {
  return (await database(page)).meta?.order ?? [];
}

test.describe("putting photos in a different order", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the buttons beside the strip move the open photo, and the new order is kept", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    await expect.poll(() => order(page)).toEqual(["red.png", "green.png", "blue.png"]);
    await expect(page.getByRole("button", { name: "Move red.png earlier" })).toBeDisabled();

    await page.getByRole("button", { name: "Move red.png later" }).click();
    await expect.poll(() => order(page)).toEqual(["green.png", "red.png", "blue.png"]);
    await expect(heading(page, "red.png")).toBeVisible(); // moving does not change the open photo
    await expect(
      page.getByRole("status").filter({ hasText: "Moved red.png to position 2 of 3" }),
    ).toHaveCount(1);

    await page.getByRole("button", { name: "Move red.png later" }).click();
    await expect.poll(() => order(page)).toEqual(["green.png", "blue.png", "red.png"]);
    await expect(page.getByRole("button", { name: "Move red.png later" })).toBeDisabled();

    await page.waitForTimeout(400);
    expect((await savedOrder(page)).length).toBe(3);
    await page.reload({ waitUntil: "networkidle" });
    await expect.poll(() => order(page)).toEqual(["green.png", "blue.png", "red.png"]);
  });

  test("Shift with the arrow keys moves the photo that has focus, and focus stays on it", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    await photoButton(page, "green.png").focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(() => order(page)).toEqual(["red.png", "blue.png", "green.png"]);
    await expect(photoButton(page, "green.png")).toBeFocused();
    await expect(heading(page, "red.png")).toBeVisible(); // still the open photo
    await expect(
      page.getByRole("status").filter({ hasText: "Moved green.png to position 3 of 3" }),
    ).toHaveCount(1);

    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect.poll(() => order(page)).toEqual(["green.png", "red.png", "blue.png"]);
    await page.keyboard.press("Shift+ArrowLeft"); // already first: nothing happens
    await expect.poll(() => order(page)).toEqual(["green.png", "red.png", "blue.png"]);
  });

  test("a thumbnail can be dragged with the mouse to a new place, without opening it", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    const blue = (await photoButton(page, "blue.png").boundingBox())!;
    const red = (await photoButton(page, "red.png").boundingBox())!;

    // Blue to the front.
    await page.mouse.move(blue.x + blue.width / 2, blue.y + blue.height / 2);
    await page.mouse.down();
    await page.mouse.move(red.x + 4, red.y + red.height / 2, { steps: 12 });
    await page.mouse.up();

    await expect.poll(() => order(page)).toEqual(["blue.png", "red.png", "green.png"]);
    await page.waitForTimeout(700); // long enough for a photo that was wrongly opened to show
    await expect(heading(page, "red.png")).toBeVisible(); // dragging blue did not open it
    await expect(photoButton(page, "red.png")).toHaveAttribute("aria-selected", "true");

    await page.waitForTimeout(400);
    await page.reload({ waitUntil: "networkidle" });
    await expect.poll(() => order(page)).toEqual(["blue.png", "red.png", "green.png"]);
  });

  test("a photo dragged and let go in its own place is not opened by the click that ends the drag", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    const green = (await photoButton(page, "green.png").boundingBox())!;
    await page.mouse.move(green.x + 20, green.y + 20);
    await page.mouse.down();
    await page.mouse.move(green.x + 32, green.y + 20, { steps: 6 }); // a drag, but not past a neighbour
    await page.mouse.up();
    expect(await order(page)).toEqual(["red.png", "green.png", "blue.png"]);
    await page.waitForTimeout(700); // long enough for a photo that was wrongly opened to show
    await expect(heading(page, "red.png")).toBeVisible(); // green was dragged, not opened
    await expect(photoButton(page, "green.png")).toHaveAttribute("aria-selected", "false");
  });

  test("dragging to the right puts the photo after the ones it passes", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    const red = (await photoButton(page, "red.png").boundingBox())!;
    const blue = (await photoButton(page, "blue.png").boundingBox())!;
    await page.mouse.move(red.x + red.width / 2, red.y + red.height / 2);
    await page.mouse.down();
    await page.mouse.move(blue.x + blue.width + 20, blue.y + blue.height / 2, { steps: 12 });
    await page.mouse.up();
    await expect.poll(() => order(page)).toEqual(["green.png", "blue.png", "red.png"]);
  });

  test("a press that barely moves is a click: it opens the photo and changes no order", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    // All three must be in place before the press is aimed at one of them.
    await expect.poll(() => order(page)).toEqual(["red.png", "green.png", "blue.png"]);
    await expect(heading(page, "red.png")).toBeVisible();
    await photoButton(page, "green.png").hover(); // waits until it has stopped moving
    const green = (await photoButton(page, "green.png").boundingBox())!;
    await page.mouse.move(green.x + 20, green.y + 20);
    await page.mouse.down();
    await page.mouse.move(green.x + 22, green.y + 20);
    await page.mouse.up();
    await expect(heading(page, "green.png")).toBeVisible();
    expect(await order(page)).toEqual(["red.png", "green.png", "blue.png"]);
  });

  test("a press lands on the photo's tile, not on the picture inside it", async ({ page }) => {
    // The placeholder is replaced when the picture arrives. A browser drops the click if the
    // element that was pressed has gone, so the tile itself has to be what gets pressed.
    await openPhotos(page, await threePhotos(page));
    await expect.poll(() => order(page)).toEqual(["red.png", "green.png", "blue.png"]);
    const hit = await photoButton(page, "green.png").evaluate((tile) => {
      const box = tile.getBoundingClientRect();
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === tile;
    });
    expect(hit).toBe(true);
  });

  test("Escape in the middle of a drag puts everything back", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    const blue = (await photoButton(page, "blue.png").boundingBox())!;
    const red = (await photoButton(page, "red.png").boundingBox())!;
    await page.mouse.move(blue.x + blue.width / 2, blue.y + blue.height / 2);
    await page.mouse.down();
    await page.mouse.move(red.x + 4, red.y + 20, { steps: 10 });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(await order(page)).toEqual(["red.png", "green.png", "blue.png"]);
    await expect(heading(page, "red.png")).toBeVisible();
  });

  test("the order is kept when a photo is removed", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    await page.getByRole("button", { name: "Move red.png later" }).click(); // green, red, blue
    await photoButton(page, "green.png").focus();
    await page.keyboard.press("Delete");
    await expect.poll(() => order(page)).toEqual(["red.png", "blue.png"]);
    await page.waitForTimeout(400);
    await page.reload({ waitUntil: "networkidle" });
    await expect.poll(() => order(page)).toEqual(["red.png", "blue.png"]);
  });
});

test.describe("putting photos in a different order, on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the sheet has buttons that move the open photo, and say where it went", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    await page.getByRole("button", { name: "Photos (3)" }).click();
    const sheet = page.getByRole("dialog", { name: /^Photos/ });
    await expect(sheet.getByRole("button", { name: "Move open photo earlier" })).toBeDisabled();
    for (const name of ["Move open photo earlier", "Move open photo later"]) {
      const box = (await sheet.getByRole("button", { name }).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
    }

    await sheet.getByRole("button", { name: "Move open photo later" }).click();
    await expect(
      sheet.getByRole("status").filter({ hasText: "Moved red.png to position 2 of 3" }),
    ).toHaveCount(1);
    const tiles = await sheet
      .locator("ul button[aria-label]:not([aria-label^='Remove'])")
      .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label")));
    expect(tiles).toEqual(["green.png", "red.png", "blue.png"]);
  });
});

/** A small PNG as the text a page can turn back into a file. */
async function pngBase64(page: Page): Promise<string> {
  return (await solidPng(page, [10, 140, 200])).toString("base64");
}

/** A drag carrying a file (or only text), as the browser would hand to the page. */
async function dragOf(page: Page, kind: "file" | "text", base64: string) {
  return page.evaluateHandle(
    ({ kind, base64 }) => {
      const data = new DataTransfer();
      if (kind === "file") {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        data.items.add(new File([bytes], "dropped.png", { type: "image/png" }));
      } else {
        data.setData("text/plain", "just some words");
      }
      return data;
    },
    { kind, base64 },
  );
}

test.describe("dropping photos onto the editor", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("dropped photos are added beside the open one, which stays open", async ({ page }) => {
    const [red] = await threePhotos(page);
    await openPhotos(page, [red!]);
    const base64 = await pngBase64(page);
    const drag = await dragOf(page, "file", base64);

    await page.locator("main").dispatchEvent("dragenter", { dataTransfer: drag });
    await page.locator("main").dispatchEvent("dragover", { dataTransfer: drag });
    await expect(page.getByText("Drop photos to add them")).toBeVisible();

    await page.locator("main").dispatchEvent("drop", { dataTransfer: drag });
    await expect(page.getByText("Drop photos to add them")).toHaveCount(0);
    await expect(photoList(page).getByRole("option")).toHaveCount(2);
    await expect(heading(page, "red.png")).toBeVisible();
    expect(await order(page)).toEqual(["red.png", "dropped.png"]);
    await expect
      .poll(async () => (await database(page)).keys.filter((k) => k.startsWith("photo:")).length)
      .toBe(2);
  });

  test("the hint goes away when the drag leaves, and nothing is added", async ({ page }) => {
    const [red] = await threePhotos(page);
    await openPhotos(page, [red!]);
    const drag = await dragOf(page, "file", await pngBase64(page));
    await page.locator("main").dispatchEvent("dragenter", { dataTransfer: drag });
    await expect(page.getByText("Drop photos to add them")).toBeVisible();
    await page.locator("main").dispatchEvent("dragleave", { dataTransfer: drag });
    await expect(page.getByText("Drop photos to add them")).toHaveCount(0);
    await expect(photoList(page)).toHaveCount(0);
  });

  test("dragging text over the editor does nothing", async ({ page }) => {
    const [red] = await threePhotos(page);
    await openPhotos(page, [red!]);
    const drag = await dragOf(page, "text", "");
    await page.locator("main").dispatchEvent("dragenter", { dataTransfer: drag });
    await page.locator("main").dispatchEvent("dragover", { dataTransfer: drag });
    await expect(page.getByText("Drop photos to add them")).toHaveCount(0);
    await page.locator("main").dispatchEvent("drop", { dataTransfer: drag });
    await expect(photoList(page)).toHaveCount(0);
  });
});

test.describe("saying so when photos aren't being kept", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  /** Makes writes to the browser's database fail, on cue. */
  async function failWritesOnCue(page: Page) {
    await page.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        const mode = (window as unknown as { __failWrites?: string }).__failWrites;
        if (mode === "quota") throw new DOMException("full", "QuotaExceededError");
        if (mode === "failed") throw new Error("this browser won't store it");
        return put.apply(this, args);
      };
    });
  }
  const setFailing = (page: Page, mode: "quota" | "failed" | null) =>
    page.evaluate(
      (mode) => ((window as unknown as { __failWrites?: string | null }).__failWrites = mode),
      mode,
    );

  test("says nothing while photos are being kept", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    await exposure(page).focus();
    await page.keyboard.press("End");
    await page.waitForTimeout(1500);
    await expect(note(page)).toHaveCount(0);
  });

  test("tells you plainly when storage is full, keeps working, and goes away once a save works", async ({
    page,
  }) => {
    await failWritesOnCue(page);
    const [red] = await threePhotos(page);
    await openPhotos(page, [red!]);
    await setFailing(page, "quota");
    await exposure(page).focus();
    await page.keyboard.press("End");

    await expect(note(page)).toContainText("storage for Pictoe is full");
    await expect(note(page)).toContainText("won't be kept after you close this tab");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100"); // the editor carries on

    await setFailing(page, null);
    await page.keyboard.press("Home"); // an edit, so a save is tried again
    await expect(note(page)).toHaveCount(0, { timeout: 8000 });
  });

  test("says the browser isn't keeping photos when it won't store them at all", async ({
    page,
  }) => {
    await failWritesOnCue(page);
    // From the first moment: a browser that never stores anything (a private window, say).
    await page.addInitScript(() => {
      (window as unknown as { __failWrites?: string }).__failWrites = "failed";
    });
    const [red] = await threePhotos(page);
    await openPhotos(page, [red!]);
    await expect(note(page)).toContainText("isn't keeping your photos");
  });

  test("removing a photo makes room, and the note goes without waiting for another edit", async ({
    page,
  }) => {
    await failWritesOnCue(page);
    await openPhotos(page, await threePhotos(page));
    await expect.poll(async () => (await database(page)).keys.length).toBeGreaterThan(3);
    await setFailing(page, "quota");
    await exposure(page).focus();
    await page.keyboard.press("End");
    await expect(note(page)).toContainText("storage for Pictoe is full");

    await setFailing(page, null); // there is room again (as if something had been cleared)
    await photoButton(page, "blue.png").focus();
    await page.keyboard.press("Delete"); // no edits on blue: removed at once
    await expect(note(page)).toHaveCount(0, { timeout: 8000 });
  });

  test("the note, the drop hint and the move buttons have no accessibility violations", async ({
    page,
  }) => {
    await failWritesOnCue(page);
    await openPhotos(page, await threePhotos(page));
    await setFailing(page, "quota");
    await exposure(page).focus();
    await page.keyboard.press("End");
    await expect(note(page)).toContainText("storage for Pictoe is full");
    const drag = await dragOf(page, "file", await pngBase64(page));
    await page.locator("main").dispatchEvent("dragenter", { dataTransfer: drag });
    await expect(page.getByText("Drop photos to add them")).toBeVisible();
    const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
    const found = (await new AxeBuilder({ page }).withTags(tags).analyze()).violations;
    expect(
      found.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.html.slice(0, 120)) })),
    ).toEqual([]);
  });

  test("warns, without blocking anything, when the browser says its storage is nearly full", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(StorageManager.prototype, "estimate", {
        value: async () => ({ usage: 90, quota: 100 }),
        configurable: true,
      });
    });
    await openPhotos(page, await threePhotos(page));
    await expect(note(page)).toContainText("nearly full");
    await exposure(page).focus();
    await page.keyboard.press("End");
    await expect(exposure(page)).toHaveAttribute("aria-valuenow", "100");
  });
});

test.describe("asking the browser to keep the photos", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  const calls = (page: Page) =>
    page.evaluate(() => (window as unknown as { __persistCalls?: number }).__persistCalls ?? 0);

  test("asks once, when there are two photos, and not before or again", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __persistCalls: number }).__persistCalls = 0;
      Object.defineProperty(StorageManager.prototype, "persisted", {
        value: async () => false,
        configurable: true,
      });
      Object.defineProperty(StorageManager.prototype, "persist", {
        value: async () => {
          (window as unknown as { __persistCalls: number }).__persistCalls++;
          return false; // the browser may say no; that is fine
        },
        configurable: true,
      });
    });
    const [red, green, blue] = await threePhotos(page);
    await openPhotos(page, [red!]);
    await page.waitForTimeout(300);
    expect(await calls(page)).toBe(0);

    await page.setInputFiles("input[type=file]", {
      name: "green.png",
      mimeType: "image/png",
      buffer: green!.buffer,
    });
    await expect(photoList(page).getByRole("option")).toHaveCount(2);
    await expect.poll(() => calls(page)).toBe(1);

    await page.setInputFiles("input[type=file]", {
      name: "blue.png",
      mimeType: "image/png",
      buffer: blue!.buffer,
    });
    await expect(photoList(page).getByRole("option")).toHaveCount(3);
    await page.waitForTimeout(300);
    expect(await calls(page)).toBe(1);
    await expect(note(page)).toHaveCount(0); // a no from the browser is not shown as a problem
  });
});
