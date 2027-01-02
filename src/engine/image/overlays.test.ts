import { describe, expect, it } from "vitest";
import type { TextOverlay } from "@/types/editor";
import { normalizeEdit, normalizeOverlays } from "@/engine/storage/sessionSchema";
import { summarizeEditChange } from "@/state/editor/historyLabels";
import type { AnyCtx2D } from "./canvasFactory";
import { registerAsset } from "./overlayAssets";
import { drawOverlays } from "./overlays";

const layer: TextOverlay = {
  id: "a",
  kind: "text",
  x: 0.5,
  y: 0.25,
  angle: 0,
  opacity: 50,
  blend: "multiply",
  text: "one\ntwo",
  font: "serif",
  size: 0.1,
  color: "#ff0000",
  bold: true,
  align: "left",
  shadow: false,
};

function recorder() {
  const calls: unknown[][] = [];
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(state, {
    get: (target, key: string) => {
      if (key === "measureText") return (t: string) => ({ width: t.length * 10 });
      if (key in target) return target[key];
      return (...args: unknown[]) => calls.push([key, ...args]);
    },
  });
  return { ctx: ctx as unknown as AnyCtx2D, calls, state };
}

describe("text layers", () => {
  it("draws each line relative to the output frame", () => {
    const { ctx, calls, state } = recorder();
    drawOverlays(ctx, 400, 200, [layer]);
    expect(calls).toContainEqual(["translate", 200, 50]);
    expect(calls.filter((c) => c[0] === "fillText")).toEqual([
      ["fillText", "one", -15, -12],
      ["fillText", "two", -15, 12],
    ]);
    expect(state).toMatchObject({
      font: "700 20px serif",
      globalAlpha: 0.5,
      globalCompositeOperation: "multiply",
    });
  });

  it("skips hidden, transparent and empty layers", () => {
    const { ctx, calls } = recorder();
    drawOverlays(ctx, 400, 200, [
      { ...layer, visible: false },
      { ...layer, opacity: 0 },
      { ...layer, text: "  " },
    ]);
    expect(calls).toEqual([]);
  });

  it("keeps valid layers, repairs values and drops what it can't use", () => {
    expect(normalizeOverlays([layer])).toEqual([layer]);
    const [fixed] = normalizeOverlays([
      { id: "b", kind: "text", text: "x".repeat(500), size: 9, blend: "nope", color: "red" },
      { kind: "text", text: "no id" },
      { id: "c", kind: "shape" },
    ]);
    expect(fixed).toMatchObject({ size: 1, blend: "normal", color: "#ffffff", opacity: 100 });
    expect((fixed as TextOverlay).text).toHaveLength(200);
    expect(normalizeOverlays(Array.from({ length: 30 }, () => layer))).toHaveLength(10);
  });

  it("gives an old save no layers, and names history steps", () => {
    const before = normalizeEdit({});
    expect(before.overlays).toEqual([]);
    const added = { ...before, overlays: [layer] };
    expect(summarizeEditChange(before, added)).toBe("Added text");
    expect(summarizeEditChange(added, before)).toBe("Deleted text");
    expect(summarizeEditChange(added, { ...before, overlays: [{ ...layer, x: 0 }] })).toBe(
      "Edited text",
    );
  });
});

describe("picture layers", () => {
  const picture = {
    id: "p",
    kind: "image" as const,
    assetId: "asset-1",
    aspect: 2,
    x: 0.5,
    y: 0.5,
    angle: 0,
    opacity: 100,
    blend: "screen" as const,
    size: 0.4,
  };

  it("is kept, one per photo, and named in history", () => {
    expect(normalizeOverlays([picture, { ...picture, id: "q" }])).toEqual([picture]);
    expect(normalizeOverlays([{ ...picture, assetId: "" }])).toEqual([]);
    const before = normalizeEdit({});
    expect(summarizeEditChange(before, { ...before, overlays: [picture] })).toBe("Added picture");
  });

  it("is left out when its bytes are not loaded, and drawn at its aspect when they are", () => {
    const { ctx, calls } = recorder();
    drawOverlays(ctx, 400, 200, [picture]);
    expect(calls).toEqual([]);
    const image = {} as ImageBitmap;
    registerAsset("asset-1", image);
    drawOverlays(ctx, 400, 200, [picture]);
    expect(calls).toContainEqual(["drawImage", image, -40, -20, 80, 40]);
  });
});
