import { expect, test, type Page } from "@playwright/test";
import {
  heading,
  manyPhotos,
  openPhotos,
  photoButton,
  photoList,
  threePhotos,
} from "./photoHelpers";

/**
 * Dragging a thumbnail in the strip, beyond what a mouse does in reorder-and-keeping.spec.ts
 * (M10 filmstrip, slice 5): holding a drag near an end of the strip scrolls it. A finger does not
 * drag (it scrolls the strip; touch screens use the move buttons).
 */

async function order(page: Page): Promise<string[]> {
  const names = await photoList(page)
    .getByRole("option")
    .evaluateAll((options) => options.map((o) => o.getAttribute("aria-label") ?? ""));
  return names.map((name) => name.replace(/, edited$/, ""));
}
const scrollLeft = (page: Page) => photoList(page).evaluate((el) => el.scrollLeft);

test.describe("a drag held near the end of the strip scrolls it (mouse)", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  async function pickUpFirst(page: Page) {
    await openPhotos(page, await manyPhotos(page, 24));
    await expect(photoList(page).getByRole("option")).toHaveCount(24);
    const first = (await photoButton(page, "p00.png").boundingBox())!;
    await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
    await page.mouse.down();
    await page.mouse.move(first.x + first.width / 2 + 20, first.y + first.height / 2, { steps: 4 });
    return (await photoList(page).boundingBox())!;
  }

  test("holding near the right end scrolls the strip, and dropping puts the photo where it was carried", async ({
    page,
  }) => {
    const strip = await pickUpFirst(page);
    expect(await scrollLeft(page)).toBe(0);

    await page.mouse.move(strip.x + strip.width - 12, strip.y + strip.height / 2, { steps: 8 });
    await page.waitForTimeout(900); // held still: only the strip moves
    const scrolled = await scrollLeft(page);
    expect(scrolled).toBeGreaterThan(150);

    await page.mouse.move(strip.x + strip.width / 2, strip.y + strip.height / 2, { steps: 6 });
    await page.mouse.up();

    const after = await order(page);
    expect(after).toHaveLength(24);
    expect(new Set(after).size).toBe(24); // nothing lost or doubled
    const at = after.indexOf("p00.png");
    expect(at).toBeGreaterThan(5); // carried well beyond where it began
    expect(at).toBeLessThan(24);
    // The others keep their relative order.
    expect(after.filter((n) => n !== "p00.png")).toEqual(
      Array.from({ length: 24 }, (_, i) => `p${String(i).padStart(2, "0")}.png`).filter(
        (n) => n !== "p00.png",
      ),
    );
  });

  test("holding near the left end scrolls back", async ({ page }) => {
    const strip = await pickUpFirst(page);
    await page.mouse.move(strip.x + strip.width - 12, strip.y + strip.height / 2, { steps: 8 });
    await page.waitForTimeout(700);
    const far = await scrollLeft(page);
    expect(far).toBeGreaterThan(100);

    await page.mouse.move(strip.x + 12, strip.y + strip.height / 2, { steps: 8 });
    await page.waitForTimeout(700);
    expect(await scrollLeft(page)).toBeLessThan(far - 100);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect((await order(page))[0]).toBe("p00.png"); // cancelled: nothing moved
  });

  test("a drag held in the middle does not scroll the strip", async ({ page }) => {
    const strip = await pickUpFirst(page);
    await page.mouse.move(strip.x + strip.width / 2, strip.y + strip.height / 2, { steps: 6 });
    await page.waitForTimeout(600);
    expect(await scrollLeft(page)).toBe(0);
    await page.keyboard.press("Escape");
    await page.mouse.up();
  });

  test("the strip stops scrolling when the drag ends", async ({ page }) => {
    const strip = await pickUpFirst(page);
    await page.mouse.move(strip.x + strip.width - 12, strip.y + strip.height / 2, { steps: 6 });
    await page.waitForTimeout(400);
    await page.mouse.up();
    const stopped = await scrollLeft(page);
    await page.waitForTimeout(500);
    expect(await scrollLeft(page)).toBe(stopped);
  });
});

test.describe("dragging with a finger", () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true });

  /** One finger, sent as real touch input: down, hold, move in steps, up. */
  async function finger(
    page: Page,
    from: { x: number; y: number },
    to: { x: number; y: number },
    holdMs: number,
  ) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
    await page.waitForTimeout(holdMs);
    const steps = 10;
    for (let i = 1; i <= steps; i++) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [
          { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps },
        ],
      });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  }
  const centre = (box: { x: number; y: number; width: number; height: number }) => ({
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  });

  test("holding a thumbnail still for a moment picks it up, and it can be carried to a new place", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    const green = centre((await photoButton(page, "green.png").boundingBox())!);
    const red = centre((await photoButton(page, "red.png").boundingBox())!);
    await finger(page, green, { x: red.x - 10, y: red.y }, 650);
    await expect.poll(() => order(page)).toEqual(["green.png", "red.png", "blue.png"]);
    await page.waitForTimeout(600);
    await expect(heading(page, "red.png")).toBeVisible(); // carried, not opened
  });

  test("moving straight away scrolls the strip instead: nothing is picked up or moved", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    const green = centre((await photoButton(page, "green.png").boundingBox())!);
    const red = centre((await photoButton(page, "red.png").boundingBox())!);
    await finger(page, green, { x: red.x - 10, y: red.y }, 0);
    await page.waitForTimeout(700);
    expect(await order(page)).toEqual(["red.png", "green.png", "blue.png"]);
  });

  test("a swipe along a long strip scrolls it, even when it starts on a thumbnail, and opens nothing", async ({
    page,
  }) => {
    await openPhotos(page, await manyPhotos(page, 24));
    await expect(photoList(page).getByRole("option")).toHaveCount(24);
    const first = centre((await photoButton(page, "p03.png").boundingBox())!);
    await finger(page, first, { x: first.x - 200, y: first.y }, 0);
    await expect.poll(() => scrollLeft(page)).toBeGreaterThan(100);
    await page.waitForTimeout(500);
    await expect(heading(page, "p00.png")).toBeVisible(); // nothing was opened by the swipe
    expect((await order(page))[0]).toBe("p00.png");
  });

  test("a tap still opens the photo, and nothing moves", async ({ page }) => {
    await openPhotos(page, await threePhotos(page));
    const green = centre((await photoButton(page, "green.png").boundingBox())!);
    await page.touchscreen.tap(green.x, green.y);
    await expect(heading(page, "green.png")).toBeVisible();
    expect(await order(page)).toEqual(["red.png", "green.png", "blue.png"]);
  });

  test("holding and letting go without moving does not open the photo or move anything", async ({
    page,
  }) => {
    await openPhotos(page, await threePhotos(page));
    const green = centre((await photoButton(page, "green.png").boundingBox())!);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [green] });
    await page.waitForTimeout(700);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
    await page.waitForTimeout(500);
    expect(await order(page)).toEqual(["red.png", "green.png", "blue.png"]);
    await expect(heading(page, "red.png")).toBeVisible();
  });
});
