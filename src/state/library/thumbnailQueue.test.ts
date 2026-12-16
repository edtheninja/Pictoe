import { describe, expect, it } from "vitest";
import { nextMissingThumbnail } from "./thumbnailQueue";

const blob = new Blob(["t"]);
const photos = (...spec: [string, boolean][]) =>
  spec.map(([id, has]) => ({ id, thumbnail: has ? blob : null }));

describe("nextMissingThumbnail", () => {
  it("is nothing when every photo has one", () => {
    expect(nextMissingThumbnail(photos(["a", true], ["b", true]), "a", new Set())).toBeNull();
  });

  it("is nothing for an empty library", () => {
    expect(nextMissingThumbnail([], null, new Set())).toBeNull();
  });

  it("takes the photos in order", () => {
    expect(
      nextMissingThumbnail(photos(["a", true], ["b", false], ["c", false]), "a", new Set()),
    ).toBe("b");
  });

  it("does the open photo first, wherever it is", () => {
    expect(
      nextMissingThumbnail(photos(["a", false], ["b", false], ["c", false]), "c", new Set()),
    ).toBe("c");
  });

  it("skips photos already being made or that failed, so one bad photo can't stop the rest", () => {
    expect(
      nextMissingThumbnail(
        photos(["a", false], ["b", false], ["c", false]),
        "a",
        new Set(["a", "b"]),
      ),
    ).toBe("c");
    expect(nextMissingThumbnail(photos(["a", false]), "a", new Set(["a"]))).toBeNull();
  });
});
