import { describe, expect, it } from "vitest";
import { movedAnnouncement, moveFocus, openedAnnouncement, photoLabel } from "./filmstripKeys";

const ids = ["a", "b", "c", "d"];

describe("moveFocus", () => {
  it("moves one photo with the arrow keys", () => {
    expect(moveFocus(ids, "b", "ArrowRight")).toBe("c");
    expect(moveFocus(ids, "b", "ArrowLeft")).toBe("a");
  });

  it("stops at the ends instead of wrapping", () => {
    expect(moveFocus(ids, "d", "ArrowRight")).toBe("d");
    expect(moveFocus(ids, "a", "ArrowLeft")).toBe("a");
  });

  it("goes to the first and last with Home and End", () => {
    expect(moveFocus(ids, "c", "Home")).toBe("a");
    expect(moveFocus(ids, "b", "End")).toBe("d");
  });

  it("starts from the first photo when the focused one is no longer there", () => {
    expect(moveFocus(ids, "gone", "ArrowRight")).toBe("b");
  });

  it("stays put when there is nothing to move to", () => {
    expect(moveFocus([], "a", "ArrowRight")).toBe("a");
    expect(moveFocus(["a"], "a", "End")).toBe("a");
  });
});

describe("spoken text", () => {
  it("announces which photo opened and where it is", () => {
    expect(openedAnnouncement("beach.jpg", 1, 5)).toBe("Opened beach.jpg, 2 of 5");
  });

  it("announces where a photo was moved to", () => {
    expect(movedAnnouncement("beach.jpg", 0, 4)).toBe("Moved beach.jpg to position 1 of 4");
  });

  it("names a photo, adding 'edited' only when it has been", () => {
    expect(photoLabel({ name: "a.png", edited: false })).toBe("a.png");
    expect(photoLabel({ name: "a.png", edited: true })).toBe("a.png, edited");
  });
});
