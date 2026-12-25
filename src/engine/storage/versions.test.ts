import { describe, expect, it } from "vitest";
import { DEFAULT_EDIT_STATE } from "@/types/editor";
import { framingDiffers, normalizeVersions } from "./versions";

describe("versions", () => {
  it("keeps good entries and drops damaged ones", () => {
    const good = { id: "a", name: "Natural", edit: DEFAULT_EDIT_STATE, maskLayers: [] };
    expect(normalizeVersions([good, null, { id: 3 }])).toEqual([good]);
    expect(normalizeVersions(undefined)).toEqual([]);
  });

  it("notices a different framing, but not a different grade", () => {
    const graded = {
      ...DEFAULT_EDIT_STATE,
      adjustments: { ...DEFAULT_EDIT_STATE.adjustments, exposure: 20 },
    };
    expect(framingDiffers(DEFAULT_EDIT_STATE, graded)).toBe(false);
    expect(framingDiffers(DEFAULT_EDIT_STATE, { ...graded, straighten: 2 })).toBe(true);
  });
});
