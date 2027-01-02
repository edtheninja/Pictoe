import { describe, expect, it } from "vitest";
import { assetKey, openStoredAssets, removeStored, saveAsset, versionsKey } from "./library";
import { normalizeEdit } from "./sessionSchema";
import { memoryKv } from "./memoryKv.testutil";

const png = () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
const names = (id: string) =>
  normalizeEdit({ overlays: [{ id: "layer", kind: "image", assetId: id }] });

async function library() {
  const { kv } = memoryKv();
  for (const id of ["open", "version", "saved", "orphan"]) await saveAsset(kv, "a", id, png());
  await saveAsset(kv, "b", "other", png());
  await kv.put(versionsKey("a"), [{ id: "v", name: "V", edit: names("version") }]);
  await kv.put("photo:a", { edit: names("saved") });
  return kv;
}

describe("stored pictures", () => {
  it("deletes only what nothing names, and returns what is in use", async () => {
    const kv = await library();
    const found = await openStoredAssets(kv, "a", ["open", "missing"]);
    expect([...found.keys()]).toEqual(["open"]);
    expect(found.get("open")!.type).toBe("image/png");
    const left = (await kv.keys()).filter((k) => k.startsWith("asset:")).sort();
    expect(left).toEqual(
      [
        assetKey("a", "open"),
        assetKey("a", "saved"),
        assetKey("a", "version"),
        assetKey("b", "other"),
      ].sort(),
    );
  });

  it("goes with its photo, and only with its photo", async () => {
    const kv = await library();
    await removeStored(kv, "a", ["b"], "b");
    expect((await kv.keys()).filter((k) => k.startsWith("asset:"))).toEqual([
      assetKey("b", "other"),
    ]);
  });
});
