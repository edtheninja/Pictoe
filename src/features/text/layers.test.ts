import { describe, expect, it } from "vitest";
import { MAX_OVERLAYS } from "@/types/editor";
import { addLayer, moveLayer, newTextLayer, nudged, removeLayer, updateLayer } from "./layers";

const three = ["a", "b", "c"].map(newTextLayer);
const ids = (layers: { id: string }[]) => layers.map((l) => l.id).join("");

describe("text layer list", () => {
  it("adds up to the limit", () => {
    const full = Array.from({ length: MAX_OVERLAYS }, (_, i) => newTextLayer(`${i}`));
    expect(addLayer(full, newTextLayer("x"))).toBe(full);
    expect(ids(addLayer(three, newTextLayer("d")))).toBe("abcd");
  });

  it("changes, removes and reorders without touching the original", () => {
    expect(updateLayer(three, "b", { text: "hi" })[1]!.text).toBe("hi");
    expect(ids(removeLayer(three, "b"))).toBe("ac");
    expect(ids(moveLayer(three, "a", 1))).toBe("bac");
    expect(moveLayer(three, "c", 1)).toBe(three);
    expect(ids(three)).toBe("abc");
  });

  it("keeps a moved layer inside the picture", () => {
    expect(nudged(three[0]!, 0.9, -0.9)).toEqual({ x: 1, y: 0 });
  });
});
