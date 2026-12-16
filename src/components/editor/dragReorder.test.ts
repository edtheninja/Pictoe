import { describe, expect, it } from "vitest";
import { DRAG_START_PX, dropIndexFor, shiftFor } from "./dragReorder";

describe("dropIndexFor", () => {
  const centres = [30, 100, 170]; // the other three photos

  it("is first when the pointer hasn't passed any photo", () => {
    expect(dropIndexFor(centres, 0)).toBe(0);
    expect(dropIndexFor(centres, 30)).toBe(0); // exactly on a centre has not passed it
  });

  it("counts the photos the pointer has passed", () => {
    expect(dropIndexFor(centres, 31)).toBe(1);
    expect(dropIndexFor(centres, 120)).toBe(2);
  });

  it("is last when the pointer is past every photo", () => {
    expect(dropIndexFor(centres, 400)).toBe(3);
  });

  it("is zero when there are no other photos", () => {
    expect(dropIndexFor([], 50)).toBe(0);
  });
});

describe("shiftFor", () => {
  it("moves the photos a drag to the right passes one step left", () => {
    // photo 0 dragged to index 2: photos 1 and 2 slide left
    expect([1, 2, 3].map((i) => shiftFor(i, 0, 2))).toEqual([-1, -1, 0]);
  });

  it("moves the photos a drag to the left passes one step right", () => {
    // photo 3 dragged to index 1: photos 1 and 2 slide right
    expect([0, 1, 2].map((i) => shiftFor(i, 3, 1))).toEqual([0, 1, 1]);
  });

  it("moves nothing when the photo stays where it is", () => {
    expect([0, 1, 2, 3].map((i) => shiftFor(i, 2, 2))).toEqual([0, 0, 0, 0]);
  });
});

it("a press that hardly moves is a click, not a drag", () => {
  expect(DRAG_START_PX).toBeGreaterThanOrEqual(4);
});
