import { describe, expect, it } from "vitest";
import { copyLook, DEFAULT_PASTE_GROUPS } from "@/engine/image/editClipboard";
import { DEFAULT_EDIT_STATE, type EditState } from "@/types/editor";
import { editWithLook, planUndo } from "./batchApply";

const exposed = (exposure: number): EditState => ({
  ...DEFAULT_EDIT_STATE,
  adjustments: { ...DEFAULT_EDIT_STATE.adjustments, exposure },
});

describe("batch apply", () => {
  it("changes the chosen groups, keeps framing, and says when nothing would change", () => {
    const target = { ...exposed(0), rotation: 90 };
    const next = editWithLook(target, copyLook(exposed(30)), DEFAULT_PASTE_GROUPS)!;
    expect(next).toMatchObject({ rotation: 90, adjustments: { exposure: 30 } });
    expect(editWithLook(next, copyLook(exposed(30)), DEFAULT_PASTE_GROUPS)).toBeNull();
  });

  it("holds back photos edited since, unless told to overwrite", () => {
    const batch = ["a", "b", "gone"].map((id) => ({ id, before: exposed(0), after: exposed(30) }));
    const now = (id: string) => (id === "a" ? exposed(30) : id === "b" ? exposed(50) : null);
    const careful = planUndo(batch, now, false);
    expect(careful.restore.map((r) => r.id)).toEqual(["a"]);
    expect(careful.changed.map((r) => r.id)).toEqual(["b"]);
    expect(planUndo(batch, now, true).restore.map((r) => r.id)).toEqual(["a", "b"]);
  });
});
