import { describe, expect, it } from "vitest";
import { MAX_OVERLAYS } from "@/types/editor";
import {
  addLayer,
  moveLayer,
  newTextLayer,
  nudged,
  putPicture,
  removeLayer,
  updateLayer,
} from "./layers";

const three = ["a", "b", "c"].map(newTextLayer);
const ids = (layers: { id: string }[]) => layers.map((l) => l.id).join("");

describe("text layer list", () => {
  it("adds up to the limit", () => {
    const full = Array.from({ length: MAX_OVERLAYS }, (_, i) => newTextLayer(`${i}`));
    expect(addLayer(full, newTextLayer("x"))).toBe(full);
    expect(ids(addLayer(three, newTextLayer("d")))).toBe("abcd");
  });

  it("changes, removes and reorders without touching the original", () => {
    expect(updateLayer(three, "b", { text: "hi" })[1]).toMatchObject({ text: "hi" });
    expect(ids(removeLayer(three, "b"))).toBe("ac");
    expect(ids(moveLayer(three, "a", 1))).toBe("bac");
    expect(moveLayer(three, "c", 1)).toBe(three);
    expect(ids(three)).toBe("abc");
  });

  it("replaces the one picture in place", () => {
    const added = putPicture(three, "p", "first", 1);
    const swapped = putPicture(added.layers, "q", "second", 2);
    expect(swapped.id).toBe("p");
    expect(swapped.layers).toHaveLength(4);
    expect(swapped.layers[3]).toMatchObject({ assetId: "second", aspect: 2 });
  });

  it("keeps a moved layer inside the picture", () => {
    expect(nudged(three[0]!, 0.9, -0.9)).toEqual({ x: 1, y: 0 });
  });
});
