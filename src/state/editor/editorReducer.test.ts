import { describe, expect, it } from "vitest";
import {
  canRedoState,
  canUndoState,
  editorInitialState,
  editorReducer as reducer,
  type EditorState,
} from "./editorReducer";
import {
  DEFAULT_EDIT_STATE,
  type ImageAnalysis,
  type MaskStroke,
  type SourceImage,
} from "@/types/editor";
import { defaultShape } from "@/engine/image/maskShapes";

const fresh = (): EditorState => ({ ...editorInitialState });

/** A committed exposure edit, as if a slider were moved and released. */
const withExposure = (state: EditorState, exposure: number): EditorState =>
  reducer(state, {
    type: "applyEdit",
    edit: { adjustments: { ...state.edit.adjustments, exposure } },
  });

const exposureOf = (state: EditorState) => state.edit.adjustments.exposure;
const stroke = (): MaskStroke => ({ x: 0.5, y: 0.5, radius: 0.06 });

describe("global history", () => {
  it("a committed edit records the previous state", () => {
    const s = withExposure(fresh(), 10);
    expect(exposureOf(s)).toBe(10);
    expect(s.past).toHaveLength(1);
    expect(s.past[0]!.edit).toEqual(DEFAULT_EDIT_STATE);
    expect(s.past[0]!.maskLayers).toEqual([]);
  });

  it("setAdjustment updates live without touching history", () => {
    const s = reducer(fresh(), { type: "setAdjustment", key: "contrast", value: 25 });
    expect(s.edit.adjustments.contrast).toBe(25);
    expect(s.past).toHaveLength(0);
  });

  it("commit records a snapshot only when something actually changed", () => {
    const base = fresh();
    expect(reducer(base, { type: "commit", snapshot: base.edit })).toBe(base);

    const live = reducer(base, { type: "setAdjustment", key: "exposure", value: 30 });
    const committed = reducer(live, { type: "commit", snapshot: base.edit });
    expect(committed.past).toHaveLength(1);
    expect(exposureOf(committed)).toBe(30);
  });

  it("undo and redo round-trip", () => {
    const s2 = withExposure(withExposure(fresh(), 10), 20);
    const undone = reducer(s2, { type: "undo" });
    expect(exposureOf(undone)).toBe(10);
    expect(undone.past).toHaveLength(1);
    expect(undone.future).toHaveLength(1);

    const redone = reducer(undone, { type: "redo" });
    expect(exposureOf(redone)).toBe(20);
    expect(redone.past).toHaveLength(2);
    expect(redone.future).toHaveLength(0);
  });

  it("a new edit after undo clears the redo stack", () => {
    const undone = reducer(withExposure(withExposure(fresh(), 10), 20), { type: "undo" });
    expect(withExposure(undone, 5).future).toHaveLength(0);
  });

  it("undo and redo with nothing to do leave the state untouched", () => {
    const base = fresh();
    expect(reducer(base, { type: "undo" })).toBe(base);
    expect(reducer(base, { type: "redo" })).toBe(base);
  });

  it("history is capped at 100 entries", () => {
    let s = fresh();
    for (let i = 1; i <= 110; i++) s = withExposure(s, i);
    expect(s.past).toHaveLength(100);
    expect(exposureOf(s)).toBe(110);
  });

  it("resetAll restores defaults but stays undoable", () => {
    const edited = withExposure(fresh(), 10);
    const reset = reducer(edited, { type: "resetAll" });
    expect(reset.edit).toEqual(DEFAULT_EDIT_STATE);
    expect(exposureOf(reducer(reset, { type: "undo" }))).toBe(10);
  });

  it("closeImage returns to the initial state", () => {
    expect(reducer(withExposure(fresh(), 10), { type: "closeImage" })).toEqual(editorInitialState);
  });
});

describe("jumpTo (history panel)", () => {
  // timeline: 0 · 1 · 2 · 3, currently at 3
  const s3 = [1, 2, 3].reduce((s, v) => withExposure(s, v), fresh());

  it("jumps backward, rebuilding past and future", () => {
    const back = reducer(s3, { type: "jumpTo", index: 0 });
    expect(exposureOf(back)).toBe(0);
    expect(back.past).toHaveLength(0);
    expect(back.future.map((e) => e.edit.adjustments.exposure)).toEqual([1, 2, 3]);

    const middle = reducer(s3, { type: "jumpTo", index: 1 });
    expect(exposureOf(middle)).toBe(1);
    expect(middle.past).toHaveLength(1);
    expect(middle.future.map((e) => e.edit.adjustments.exposure)).toEqual([2, 3]);
  });

  it("jumps forward again", () => {
    const back = reducer(s3, { type: "jumpTo", index: 0 });
    const forward = reducer(back, { type: "jumpTo", index: 3 });
    expect(exposureOf(forward)).toBe(3);
    expect(forward.past).toHaveLength(3);
    expect(forward.future).toHaveLength(0);
  });

  it("does nothing when jumping to the current entry", () => {
    expect(reducer(s3, { type: "jumpTo", index: 3 })).toBe(s3);
  });

  it("clamps out-of-range indexes", () => {
    expect(exposureOf(reducer(s3, { type: "jumpTo", index: -5 }))).toBe(0);
    const back = reducer(s3, { type: "jumpTo", index: 0 });
    expect(exposureOf(reducer(back, { type: "jumpTo", index: 99 }))).toBe(3);
  });
});

describe("local areas", () => {
  const withLayer = () => reducer(fresh(), { type: "addMaskLayer" });

  it("addMaskLayer creates a named, active, empty layer", () => {
    const s = withLayer();
    const layer = s.maskLayers[0]!;
    expect(layer.name).toBe("Area 1");
    expect(layer.strokes).toEqual([]);
    expect(Object.values(layer.adjustments).every((v) => v === 0)).toBe(true);
    expect(s.activeMaskLayerId).toBe(layer.id);
  });

  it("names later layers sequentially", () => {
    const two = reducer(withLayer(), { type: "addMaskLayer" });
    expect(two.maskLayers.map((l) => l.name)).toEqual(["Area 1", "Area 2"]);
  });

  it("painting adds a stroke to the target layer only", () => {
    const two = reducer(withLayer(), { type: "addMaskLayer" });
    const painted = reducer(two, {
      type: "paintMaskStroke",
      id: two.maskLayers[0]!.id,
      stroke: stroke(),
    });
    expect(painted.maskLayers[0]!.strokes).toHaveLength(1);
    expect(painted.maskLayers[1]!.strokes).toHaveLength(0);
  });

  it("a new layer starts with every local slider at zero, including the newer ones", () => {
    const layer = withLayer().maskLayers[0]!;
    expect(layer.adjustments).toEqual({
      exposure: 0,
      contrast: 0,
      saturation: 0,
      temperature: 0,
      highlights: 0,
      shadows: 0,
      tint: 0,
      clarity: 0,
      sharpness: 0,
    });
  });

  it("setMaskLayerAdjustment reaches the newer sliders, and a copy keeps them", () => {
    const s = withLayer();
    const id = s.maskLayers[0]!.id;
    let next = s;
    for (const [key, value] of [
      ["highlights", -35],
      ["shadows", 20],
      ["tint", 12],
      ["clarity", 45],
      ["sharpness", 60],
    ] as const) {
      next = reducer(next, { type: "setMaskLayerAdjustment", id, key, value });
    }
    expect(next.maskLayers[0]!.adjustments).toMatchObject({
      highlights: -35,
      shadows: 20,
      tint: 12,
      clarity: 45,
      sharpness: 60,
      exposure: 0,
    });

    const copy = reducer(next, { type: "duplicateMaskLayer", id }).maskLayers[1]!;
    expect(copy.adjustments).toEqual(next.maskLayers[0]!.adjustments);
    expect(copy.adjustments).not.toBe(next.maskLayers[0]!.adjustments);
  });

  it("setMaskLayerAdjustment changes one value on one layer", () => {
    const two = reducer(withLayer(), { type: "addMaskLayer" });
    const s = reducer(two, {
      type: "setMaskLayerAdjustment",
      id: two.maskLayers[1]!.id,
      key: "exposure",
      value: 40,
    });
    expect(s.maskLayers[1]!.adjustments.exposure).toBe(40);
    expect(s.maskLayers[0]!.adjustments.exposure).toBe(0);
    expect(s.maskLayers[1]!.adjustments.contrast).toBe(0);
  });

  it("deleting the active layer clears the selection; unknown ids are ignored", () => {
    const s = withLayer();
    const deleted = reducer(s, { type: "deleteMaskLayer", id: s.maskLayers[0]!.id });
    expect(deleted.maskLayers).toHaveLength(0);
    expect(deleted.activeMaskLayerId).toBeNull();
    expect(reducer(s, { type: "deleteMaskLayer", id: "nope" })).toBe(s);
  });

  it("undo and redo step through layer changes", () => {
    const s = withLayer();
    const undone = reducer(s, { type: "undo" });
    expect(undone.maskLayers).toHaveLength(0);
    const redone = reducer(undone, { type: "redo" });
    expect(redone.maskLayers[0]!.id).toBe(s.maskLayers[0]!.id);
    expect(reducer(fresh(), { type: "undo" }).maskLayers).toHaveLength(0);
  });

  it("a stroke can be undone once its start was recorded", () => {
    let s = withLayer();
    s = reducer(s, { type: "recordMaskHistory" });
    s = reducer(s, { type: "paintMaskStroke", id: s.maskLayers[0]!.id, stroke: stroke() });
    expect(s.maskLayers[0]!.strokes).toHaveLength(1);
    s = reducer(s, { type: "undo" });
    expect(s.maskLayers[0]!.strokes).toHaveLength(0);
  });

  it("adding an area is a step of the one history, and leaves the main edit alone", () => {
    const s = withLayer();
    expect(s.past).toHaveLength(1);
    expect(s.past[0]!.maskLayers).toHaveLength(0); // the moment before
    expect(s.edit).toEqual(DEFAULT_EDIT_STATE);
  });
});

describe("clone (heal) strokes", () => {
  const dab = (x = 0.3) => ({ x, y: 0.4, dx: 0.2, dy: 0, radius: 0.05, softness: 30 });

  it("addHealStroke appends live, without touching history", () => {
    const s = reducer(reducer(fresh(), { type: "addHealStroke", stroke: dab(0.1) }), {
      type: "addHealStroke",
      stroke: dab(0.2),
    });
    expect(s.edit.healStrokes.map((d) => d.x)).toEqual([0.1, 0.2]);
    expect(s.past).toHaveLength(0);
  });

  it("addHealStroke keeps a stroke's mode, and a stroke without one stays without", () => {
    const withMode = reducer(fresh(), {
      type: "addHealStroke",
      stroke: { ...dab(), mode: "heal" },
    });
    const without = reducer(withMode, { type: "addHealStroke", stroke: dab(0.5) });
    expect(without.edit.healStrokes.map((s) => s.mode)).toEqual(["heal", undefined]);
  });

  it("starts in heal mode, and setHealMode switches between heal and clone", () => {
    // The default is a product decision (see DEFAULT_HEAL_MODE), so it is pinned here as a literal.
    expect(fresh().healMode).toBe("heal");
    const clone = reducer(fresh(), { type: "setHealMode", mode: "clone" });
    expect(clone.healMode).toBe("clone");
    expect(reducer(clone, { type: "setHealMode", mode: "heal" }).healMode).toBe("heal");
  });

  it("switching mode does not touch the edit, its history, or the chosen clone source", () => {
    const withSource = reducer(fresh(), { type: "setHealSource", source: { x: 0.2, y: 0.3 } });
    const stroked = reducer(withSource, { type: "addHealStroke", stroke: dab() });
    const switched = reducer(stroked, { type: "setHealMode", mode: "heal" });
    expect(switched.edit).toBe(stroked.edit);
    expect(switched.past).toBe(stroked.past);
    expect(switched.healSource).toEqual({ x: 0.2, y: 0.3 });
  });

  it("setting the mode it already has returns the same state", () => {
    const s = fresh();
    expect(reducer(s, { type: "setHealMode", mode: "heal" })).toBe(s);
  });

  it("addHealStrokes adds several dabs in order as one state change, and none changes nothing", () => {
    const s = fresh();
    const out = reducer(s, { type: "addHealStrokes", strokes: [dab(0.1), dab(0.2), dab(0.3)] });
    expect(out.edit.healStrokes.map((d) => d.x)).toEqual([0.1, 0.2, 0.3]);
    expect(reducer(s, { type: "addHealStrokes", strokes: [] })).toBe(s);

    // After one already there, they go on the end.
    const after = reducer(out, { type: "addHealStrokes", strokes: [dab(0.4)] });
    expect(after.edit.healStrokes.map((d) => d.x)).toEqual([0.1, 0.2, 0.3, 0.4]);
  });

  it("a whole quick swipe of batched dabs is still one undo step", () => {
    const base = fresh();
    let s = reducer(base, { type: "addHealStrokes", strokes: [dab(0.1), dab(0.2)] });
    s = reducer(s, { type: "addHealStrokes", strokes: [dab(0.3), dab(0.4), dab(0.5)] });
    s = reducer(s, { type: "commit", snapshot: base.edit });
    expect(s.edit.healStrokes).toHaveLength(5);
    expect(s.past).toHaveLength(1);
    expect(reducer(s, { type: "undo" }).edit.healStrokes).toHaveLength(0);
  });

  it("a whole drag is one undo step", () => {
    const base = fresh();
    const painted = [0.1, 0.2, 0.3].reduce(
      (st, x) => reducer(st, { type: "addHealStroke", stroke: dab(x) }),
      base,
    );
    const committed = reducer(painted, { type: "commit", snapshot: base.edit });
    expect(committed.past).toHaveLength(1);
    const undone = reducer(committed, { type: "undo" });
    expect(undone.edit.healStrokes).toEqual([]);
    expect(reducer(undone, { type: "redo" }).edit.healStrokes).toHaveLength(3);
  });

  it("choosing a new source clears the offset", () => {
    let s = reducer(fresh(), { type: "setHealSource", source: { x: 0.5, y: 0.5 } });
    s = reducer(s, { type: "setHealOffset", offset: { dx: 0.1, dy: 0.1 } });
    expect(s.healOffset).toEqual({ dx: 0.1, dy: 0.1 });
    s = reducer(s, { type: "setHealSource", source: { x: 0.2, y: 0.2 } });
    expect(s.healOffset).toBeNull();
  });

  it("resetAll removes clone strokes and can be undone", () => {
    const painted = reducer(fresh(), { type: "addHealStroke", stroke: dab() });
    const reset = reducer(painted, { type: "resetAll" });
    expect(reset.edit.healStrokes).toEqual([]);
    expect(reducer(reset, { type: "undo" }).edit.healStrokes).toHaveLength(1);
  });
});

describe("curves in history", () => {
  const bent = {
    rgb: [
      { x: 0, y: 0 },
      { x: 0.5, y: 0.7 },
      { x: 1, y: 1 },
    ],
    luma: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
  };

  it("a committed curve edit is undoable", () => {
    const edited = reducer(fresh(), { type: "applyEdit", edit: { curves: bent } });
    expect(edited.edit.curves).toEqual(bent);
    expect(edited.past).toHaveLength(1);
    expect(reducer(edited, { type: "undo" }).edit.curves).toEqual(DEFAULT_EDIT_STATE.curves);
  });

  it("live curve updates record nothing until the gesture is committed as one step", () => {
    const start = fresh();
    const live = reducer(start, { type: "applyEdit", edit: { curves: bent }, commit: false });
    expect(live.past).toHaveLength(0);
    const committed = reducer(live, { type: "commit", snapshot: start.edit });
    expect(committed.past).toHaveLength(1);
    expect(committed.edit.curves).toEqual(bent);
  });

  it("resetAll straightens the curves and can be undone", () => {
    const edited = reducer(fresh(), { type: "applyEdit", edit: { curves: bent } });
    const reset = reducer(edited, { type: "resetAll" });
    expect(reset.edit.curves).toEqual(DEFAULT_EDIT_STATE.curves);
    expect(reducer(reset, { type: "undo" }).edit.curves).toEqual(bent);
  });
});

describe("mask model v2", () => {
  const radial = defaultShape("radial");
  const linear = defaultShape("linear");
  const act = (s: EditorState, a: Parameters<typeof reducer>[1]) => reducer(s, a);
  /** Three brush layers named Area 1-3, with the middle one holding a stroke. */
  const three = (): EditorState => {
    let s = fresh();
    for (let i = 0; i < 3; i++) s = act(s, { type: "addMaskLayer" });
    return act(s, { type: "paintMaskStroke", id: s.maskLayers[1]!.id, stroke: stroke() });
  };
  const ids = (s: EditorState) => s.maskLayers.map((l) => l.name);

  describe("gradient layers", () => {
    it("addMaskLayer with a shape makes a named, active gradient layer with no strokes", () => {
      const a = act(fresh(), { type: "addMaskLayer", shape: linear });
      const b = act(a, { type: "addMaskLayer", shape: radial });
      expect(ids(b)).toEqual(["Gradient 1", "Radial 2"]);
      expect(b.maskLayers[0]!.shape).toEqual(linear);
      expect(b.maskLayers[1]!.shape).toEqual(radial);
      expect(b.maskLayers[1]!.strokes).toEqual([]);
      expect(b.activeMaskLayerId).toBe(b.maskLayers[1]!.id);
      expect(b.past).toHaveLength(2);
    });

    it("refuses an unusable shape instead of making a brush layer", () => {
      const s = fresh();
      const bad = { kind: "linear", x1: 0.5, y1: 0.5, x2: 0.5, y2: 0.5 } as const;
      expect(act(s, { type: "addMaskLayer", shape: bad })).toBe(s);
    });

    it("painting on a gradient layer does nothing", () => {
      const s = act(fresh(), { type: "addMaskLayer", shape: radial });
      const painted = act(s, {
        type: "paintMaskStroke",
        id: s.maskLayers[0]!.id,
        stroke: stroke(),
      });
      expect(painted.maskLayers[0]!.strokes).toEqual([]);
    });

    it("setMaskShape reshapes live, without a history entry", () => {
      const s = act(fresh(), { type: "addMaskLayer", shape: radial });
      const id = s.maskLayers[0]!.id;
      const moved = act(s, { type: "setMaskShape", id, shape: { ...radial, cx: 0.2, rx: 0.1 } });
      expect(moved.maskLayers[0]!.shape).toMatchObject({ cx: 0.2, rx: 0.1 });
      expect(moved.past).toHaveLength(s.past.length);
    });

    it("setMaskShape clamps what it is given", () => {
      const s = act(fresh(), { type: "addMaskLayer", shape: radial });
      const out = act(s, {
        type: "setMaskShape",
        id: s.maskLayers[0]!.id,
        shape: { ...radial, rx: 99, feather: -5 },
      });
      expect(out.maskLayers[0]!.shape).toMatchObject({ rx: 2, feather: 0 });
    });

    it("setMaskShape ignores brush layers, other kinds, bad shapes and unknown ids", () => {
      const brush = act(fresh(), { type: "addMaskLayer" });
      expect(act(brush, { type: "setMaskShape", id: brush.maskLayers[0]!.id, shape: radial })).toBe(
        brush,
      );

      const s = act(fresh(), { type: "addMaskLayer", shape: radial });
      const id = s.maskLayers[0]!.id;
      expect(act(s, { type: "setMaskShape", id, shape: linear })).toBe(s);
      expect(act(s, { type: "setMaskShape", id, shape: { ...radial, cx: NaN } })).toBe(s);
      expect(act(s, { type: "setMaskShape", id: "nope", shape: radial })).toBe(s);
    });

    it("a reshape bracketed by recordMaskHistory is one undo step", () => {
      const s = act(fresh(), { type: "addMaskLayer", shape: radial });
      const id = s.maskLayers[0]!.id;
      let d = act(s, { type: "recordMaskHistory" });
      for (const cx of [0.4, 0.3, 0.2])
        d = act(d, { type: "setMaskShape", id, shape: { ...radial, cx } });
      const undone = act(d, { type: "undo" });
      expect(undone.maskLayers[0]!.shape).toEqual(radial);
    });
  });

  describe("rename", () => {
    it("renames, trims and records an undo step", () => {
      const s = three();
      const id = s.maskLayers[0]!.id;
      const r = act(s, { type: "renameMaskLayer", id, name: "  Sky  " });
      expect(r.maskLayers[0]!.name).toBe("Sky");
      expect(act(r, { type: "undo" }).maskLayers[0]!.name).toBe("Area 1");
    });

    it("ignores an empty name, an unchanged name and an unknown id", () => {
      const s = three();
      const id = s.maskLayers[0]!.id;
      expect(act(s, { type: "renameMaskLayer", id, name: "   " })).toBe(s);
      expect(act(s, { type: "renameMaskLayer", id, name: "Area 1" })).toBe(s);
      expect(act(s, { type: "renameMaskLayer", id: "nope", name: "X" })).toBe(s);
    });

    it("caps the length of a name", () => {
      const s = three();
      const r = act(s, { type: "renameMaskLayer", id: s.maskLayers[0]!.id, name: "x".repeat(200) });
      expect(r.maskLayers[0]!.name).toHaveLength(60);
    });
  });

  describe("invert and visible", () => {
    it("stores the flag only when it differs from the default", () => {
      const s = three();
      const id = s.maskLayers[0]!.id;
      const inverted = act(s, { type: "setMaskLayerInverted", id, inverted: true });
      expect(inverted.maskLayers[0]!.invert).toBe(true);
      const back = act(inverted, { type: "setMaskLayerInverted", id, inverted: false });
      expect("invert" in back.maskLayers[0]!).toBe(false);

      const hidden = act(s, { type: "setMaskLayerVisible", id, visible: false });
      expect(hidden.maskLayers[0]!.visible).toBe(false);
      const shown = act(hidden, { type: "setMaskLayerVisible", id, visible: true });
      expect("visible" in shown.maskLayers[0]!).toBe(false);
    });

    it("does nothing (same state, no history) when the value is already set", () => {
      const s = three();
      const id = s.maskLayers[0]!.id;
      expect(act(s, { type: "setMaskLayerInverted", id, inverted: false })).toBe(s);
      expect(act(s, { type: "setMaskLayerVisible", id, visible: true })).toBe(s);
      expect(act(s, { type: "setMaskLayerInverted", id: "nope", inverted: true })).toBe(s);
    });

    it("both are undoable and leave other layers alone", () => {
      const s = three();
      const id = s.maskLayers[0]!.id;
      const a = act(act(s, { type: "setMaskLayerInverted", id, inverted: true }), {
        type: "setMaskLayerVisible",
        id,
        visible: false,
      });
      expect(a.maskLayers[1]).toBe(s.maskLayers[1]);
      const undone = act(act(a, { type: "undo" }), { type: "undo" });
      expect(undone.maskLayers[0]).toEqual(s.maskLayers[0]);
    });
  });

  describe("duplicate", () => {
    it("inserts an independent copy right after the original and selects it", () => {
      const s = three();
      const original = s.maskLayers[1]!;
      const d = act(s, { type: "duplicateMaskLayer", id: original.id });
      expect(ids(d)).toEqual(["Area 1", "Area 2", "Area 2 copy", "Area 3"]);
      const copy = d.maskLayers[2]!;
      expect(copy.id).not.toBe(original.id);
      expect(d.activeMaskLayerId).toBe(copy.id);
      expect(copy.strokes).toEqual(original.strokes);
      expect(copy.strokes).not.toBe(original.strokes);
      expect(copy.adjustments).toEqual(original.adjustments);
      expect(copy.adjustments).not.toBe(original.adjustments);
    });

    it("painting on the copy leaves the original alone", () => {
      const s = three();
      const d = act(s, { type: "duplicateMaskLayer", id: s.maskLayers[1]!.id });
      const p = act(d, { type: "paintMaskStroke", id: d.maskLayers[2]!.id, stroke: stroke() });
      expect(p.maskLayers[1]!.strokes).toHaveLength(1);
      expect(p.maskLayers[2]!.strokes).toHaveLength(2);
    });

    it("copies the shape, invert and visible flags", () => {
      let s = act(fresh(), { type: "addMaskLayer", shape: radial });
      const id = s.maskLayers[0]!.id;
      s = act(s, { type: "setMaskLayerInverted", id, inverted: true });
      s = act(s, { type: "setMaskLayerVisible", id, visible: false });
      const d = act(s, { type: "duplicateMaskLayer", id });
      const copy = d.maskLayers[1]!;
      expect(copy).toMatchObject({ invert: true, visible: false, shape: radial });
      expect(copy.shape).not.toBe(s.maskLayers[0]!.shape);
    });

    it("is undoable, and ignores an unknown id", () => {
      const s = three();
      const d = act(s, { type: "duplicateMaskLayer", id: s.maskLayers[0]!.id });
      expect(ids(act(d, { type: "undo" }))).toEqual(ids(s));
      expect(act(s, { type: "duplicateMaskLayer", id: "nope" })).toBe(s);
    });
  });

  describe("reorder", () => {
    it("moves a layer to an index (array order is render order)", () => {
      const s = three();
      const first = s.maskLayers[0]!.id;
      expect(ids(act(s, { type: "moveMaskLayer", id: first, toIndex: 2 }))).toEqual([
        "Area 2",
        "Area 3",
        "Area 1",
      ]);
      const last = s.maskLayers[2]!.id;
      expect(ids(act(s, { type: "moveMaskLayer", id: last, toIndex: 0 }))).toEqual([
        "Area 3",
        "Area 1",
        "Area 2",
      ]);
    });

    it("clamps the target index and ignores no-op moves, unknown ids and bad indexes", () => {
      const s = three();
      const first = s.maskLayers[0]!.id;
      expect(ids(act(s, { type: "moveMaskLayer", id: first, toIndex: 99 }))).toEqual([
        "Area 2",
        "Area 3",
        "Area 1",
      ]);
      expect(act(s, { type: "moveMaskLayer", id: first, toIndex: -4 })).toBe(s);
      expect(act(s, { type: "moveMaskLayer", id: first, toIndex: 0 })).toBe(s);
      expect(act(s, { type: "moveMaskLayer", id: "nope", toIndex: 1 })).toBe(s);
      expect(act(s, { type: "moveMaskLayer", id: first, toIndex: NaN })).toBe(s);
    });

    it("keeps the active layer and is undoable", () => {
      const s = act(three(), { type: "setActiveMaskLayer", id: null });
      const moved = act(s, { type: "moveMaskLayer", id: s.maskLayers[0]!.id, toIndex: 2 });
      expect(moved.activeMaskLayerId).toBeNull();
      expect(ids(act(moved, { type: "undo" }))).toEqual(ids(s));
    });
  });

  it("each of these is one step of the one history, and none touches the main edit", () => {
    const s = three();
    const id = s.maskLayers[0]!.id;
    const out = [
      act(s, { type: "renameMaskLayer", id, name: "Sky" }),
      act(s, { type: "setMaskLayerInverted", id, inverted: true }),
      act(s, { type: "setMaskLayerVisible", id, visible: false }),
      act(s, { type: "duplicateMaskLayer", id }),
      act(s, { type: "moveMaskLayer", id, toIndex: 2 }),
    ];
    for (const o of out) {
      expect(o.past).toHaveLength(s.past.length + 1);
      expect(o.past[o.past.length - 1]!.maskLayers).toBe(s.maskLayers); // the moment before
      expect(o.edit).toBe(s.edit);
    }
  });
});

describe("one history for edits and areas", () => {
  const withLayer = () => reducer(fresh(), { type: "addMaskLayer" });
  const idOf = (s: EditorState) => s.maskLayers[0]!.id;
  /** A brush gesture as the UI does it: record the moment, then paint. */
  const paint = (s: EditorState, dabs = 3) => {
    let out = reducer(s, { type: "recordMaskHistory" });
    for (let i = 0; i < dabs; i++) {
      out = reducer(out, { type: "paintMaskStroke", id: s.maskLayers[0]!.id, stroke: stroke() });
    }
    return out;
  };

  it("Undo steps back through edits and area changes in the order they happened", () => {
    let s = withExposure(fresh(), 10); // 1: an edit
    s = reducer(s, { type: "addMaskLayer" }); // 2: an area
    s = withExposure(s, 20); // 3: an edit
    s = reducer(s, { type: "renameMaskLayer", id: idOf(s), name: "Sky" }); // 4: an area

    s = reducer(s, { type: "undo" });
    expect(s.maskLayers[0]!.name).not.toBe("Sky");
    expect(exposureOf(s)).toBe(20);
    s = reducer(s, { type: "undo" });
    expect(exposureOf(s)).toBe(10);
    expect(s.maskLayers).toHaveLength(1);
    s = reducer(s, { type: "undo" });
    expect(s.maskLayers).toHaveLength(0);
    expect(exposureOf(s)).toBe(10);
    s = reducer(s, { type: "undo" });
    expect(exposureOf(s)).toBe(0);
  });

  it("Redo goes forward through the same steps", () => {
    let s = withExposure(fresh(), 10);
    s = reducer(s, { type: "addMaskLayer" });
    s = withExposure(s, 20);
    const end = s;
    for (let i = 0; i < 3; i++) s = reducer(s, { type: "undo" });
    expect(s.edit).toEqual(DEFAULT_EDIT_STATE);
    for (let i = 0; i < 3; i++) s = reducer(s, { type: "redo" });
    expect(s.edit).toEqual(end.edit);
    expect(s.maskLayers).toEqual(end.maskLayers);
  });

  it("a main edit keeps the areas, and undoing it does not disturb them", () => {
    let s = withLayer();
    s = paint(s);
    const layers = s.maskLayers;
    s = withExposure(s, 15);
    expect(s.maskLayers).toBe(layers);
    s = reducer(s, { type: "undo" });
    expect(exposureOf(s)).toBe(0);
    expect(s.maskLayers).toBe(layers);
  });

  it("an area change keeps the main edit, and undoing it does not disturb it", () => {
    let s = withExposure(fresh(), 15);
    s = reducer(s, { type: "addMaskLayer" });
    const edit = s.edit;
    s = reducer(s, { type: "undo" });
    expect(s.maskLayers).toHaveLength(0);
    expect(s.edit).toBe(edit);
  });

  it("a brush drag is one step, however many dabs it has", () => {
    let s = withLayer();
    s = paint(s, 40);
    expect(s.maskLayers[0]!.strokes).toHaveLength(40);
    s = reducer(s, { type: "undo" });
    expect(s.maskLayers[0]!.strokes).toHaveLength(0);
    s = reducer(s, { type: "redo" });
    expect(s.maskLayers[0]!.strokes).toHaveLength(40);
  });

  it("Undo brings back which area was selected", () => {
    let s = withLayer();
    const first = idOf(s);
    s = reducer(s, { type: "addMaskLayer" });
    expect(s.activeMaskLayerId).not.toBe(first);
    s = reducer(s, { type: "undo" });
    expect(s.activeMaskLayerId).toBe(first);
    s = reducer(s, { type: "redo" });
    expect(s.activeMaskLayerId).toBe(s.maskLayers[1]!.id);
  });

  it("selecting an area is not a step, and does not stop Undo reaching the last real change", () => {
    let s = withLayer();
    s = reducer(s, { type: "addMaskLayer" });
    const pastLength = s.past.length;
    s = reducer(s, { type: "setActiveMaskLayer", id: s.maskLayers[0]!.id });
    expect(s.past).toHaveLength(pastLength);
    s = reducer(s, { type: "undo" });
    expect(s.maskLayers).toHaveLength(1);
  });

  describe("steps that changed nothing", () => {
    it("recording the same moment twice adds one entry", () => {
      let s = withLayer();
      s = reducer(s, { type: "recordMaskHistory" });
      const length = s.past.length;
      s = reducer(s, { type: "recordMaskHistory" });
      s = reducer(s, { type: "recordMaskHistory" });
      expect(s.past).toHaveLength(length);
    });

    it("Undo skips a gesture that changed nothing and undoes the last real change", () => {
      let s = paint(withLayer(), 5);
      s = reducer(s, { type: "recordMaskHistory" }); // a gesture that painted nothing
      s = reducer(s, { type: "undo" });
      expect(s.maskLayers[0]!.strokes).toHaveLength(0); // the real change, not a dead step
    });

    it("Undo and Redo are off when only such steps are left", () => {
      let s = reducer(fresh(), { type: "recordMaskHistory" });
      expect(canUndoState(s)).toBe(false);
      expect(reducer(s, { type: "undo" })).toEqual({ ...s, past: [] }); // the dead entry is dropped
      s = withExposure(fresh(), 5);
      expect(canUndoState(s)).toBe(true);
      expect(canRedoState(s)).toBe(false);
      s = reducer(s, { type: "undo" });
      expect(canUndoState(s)).toBe(false);
      expect(canRedoState(s)).toBe(true);
    });

    it("Redo is off when only such entries are ahead", () => {
      let s = withExposure(fresh(), 5);
      s = reducer(s, { type: "undo" });
      s = reducer(s, { type: "redo" });
      const idle = {
        edit: s.edit,
        maskLayers: s.maskLayers,
        activeMaskLayerId: s.activeMaskLayerId,
      };
      s = { ...s, future: [idle, idle] };
      expect(canRedoState(s)).toBe(false);
      expect(reducer(s, { type: "redo" })).toEqual({ ...s, future: [] }); // dropped, nothing visible changes
    });

    it("selecting a different area between two gestures does not make a gesture count as work", () => {
      let s = withLayer();
      s = reducer(s, { type: "addMaskLayer" }); // two areas, the second selected
      s = reducer(s, { type: "recordMaskHistory" });
      const length = s.past.length;
      s = reducer(s, { type: "setActiveMaskLayer", id: s.maskLayers[0]!.id });
      s = reducer(s, { type: "recordMaskHistory" }); // same work, different selection
      expect(s.past).toHaveLength(length);
    });

    it("Undo skips a gesture that changed nothing even if another area was selected since", () => {
      let s = paint(withLayer(), 4);
      s = reducer(s, { type: "recordMaskHistory" });
      s = reducer(s, { type: "addMaskLayer" }); // a real step
      s = reducer(s, { type: "undo" }); // undoes the add, back to the painted area
      s = reducer(s, { type: "setActiveMaskLayer", id: s.maskLayers[0]!.id });
      s = reducer(s, { type: "undo" }); // skips the dead entry, undoes the paint
      expect(s.maskLayers[0]!.strokes).toHaveLength(0);
    });

    it("Redo skips entries equal to the present too", () => {
      let s = withExposure(fresh(), 5);
      s = reducer(s, { type: "undo" });
      const idle = {
        edit: s.edit,
        maskLayers: s.maskLayers,
        activeMaskLayerId: s.activeMaskLayerId,
      };
      s = { ...s, future: [idle, ...s.future] };
      expect(canRedoState(s)).toBe(true); // the real step behind it
      s = reducer(s, { type: "redo" });
      expect(exposureOf(s)).toBe(5);
    });
  });

  describe("jumpTo restores everything", () => {
    it("the edit, the areas and the selection, rebuilding the past and the future", () => {
      let s = withExposure(fresh(), 10); // 1
      s = reducer(s, { type: "addMaskLayer" }); // 2
      const afterAdd = s;
      s = withExposure(s, 20); // 3
      s = paint(s); // 4
      const back = reducer(s, { type: "jumpTo", index: 2 });
      expect(back.maskLayers).toBe(afterAdd.maskLayers);
      expect(back.activeMaskLayerId).toBe(afterAdd.activeMaskLayerId);
      expect(back.edit).toBe(afterAdd.edit);
      expect(back.past).toHaveLength(2);
      expect(back.future).toHaveLength(2);
      const forward = reducer(back, { type: "jumpTo", index: 4 });
      expect(forward.maskLayers).toBe(s.maskLayers);
      expect(forward.edit).toBe(s.edit);
    });

    it("clamps, and does nothing for the present", () => {
      const s = withExposure(fresh(), 3);
      expect(reducer(s, { type: "jumpTo", index: 1 })).toBe(s);
      expect(exposureOf(reducer(s, { type: "jumpTo", index: -9 }))).toBe(0);
      expect(
        exposureOf(
          reducer(reducer(s, { type: "jumpTo", index: 0 }), { type: "jumpTo", index: 99 }),
        ),
      ).toBe(3);
    });
  });

  it("the limit counts edits and area steps together", () => {
    let s = withLayer();
    for (let i = 1; i <= 70; i++) {
      s = withExposure(s, i);
      s = reducer(s, { type: "renameMaskLayer", id: idOf(s), name: `A${i}` });
    }
    expect(s.past).toHaveLength(100);
  });

  it("entries share what did not change, so an edit adds no copy of the areas", () => {
    let s = paint(withLayer(), 200);
    const layers = s.maskLayers;
    s = withExposure(s, 9);
    s = withExposure(s, 10);
    s = withExposure(s, 11);
    for (const entry of s.past.slice(-3)) expect(entry.maskLayers).toBe(layers);
  });

  it("a new photo, closing the photo and restoring a session all start a clean history", () => {
    let s = paint(withExposure(withLayer(), 4));
    expect(s.past.length).toBeGreaterThan(0);
    s = reducer(s, { type: "closeImage" });
    expect(s.past).toEqual([]);
    expect(s.future).toEqual([]);
  });
});

describe("restoreSession (opening a photo that was open before)", () => {
  const photo = (name: string): SourceImage => ({
    element: {} as HTMLImageElement,
    width: 800,
    height: 600,
    name,
    type: "image/png",
    blob: new Blob(["x"], { type: "image/png" }),
  });
  const analysis = {} as ImageAnalysis;
  const open = (state: EditorState, name: string, extra: Record<string, unknown> = {}) =>
    reducer(state, {
      type: "restoreSession",
      source: photo(name),
      analysis,
      edit: DEFAULT_EDIT_STATE,
      ...extra,
    });

  /** A photo that has been worked on in every way a switch must not carry over. */
  const messy = (): EditorState => {
    let s = open(fresh(), "first.png");
    s = withExposure(s, 30);
    s = reducer(s, { type: "addMaskLayer" });
    s = reducer(s, { type: "setViewport", viewport: { zoom: 3, panX: 10, panY: 20 } });
    s = reducer(s, { type: "setTool", tool: "crop" });
    s = reducer(s, { type: "setShowOriginal", value: true });
    s = reducer(s, { type: "setError", error: "something" });
    s = reducer(s, { type: "setHealSource", source: { x: 0.3, y: 0.4 } });
    return reducer(s, { type: "setMaskMode", mode: "erase" });
  };

  it("leaves nothing of the photo that was open: it is the same as opening it on a fresh editor", () => {
    const second = photo("second.png");
    const args = {
      type: "restoreSession" as const,
      source: second,
      analysis,
      edit: DEFAULT_EDIT_STATE,
    };
    const afterWork = reducer(messy(), args);
    const onFresh = reducer(fresh(), args);
    // The whole state, not a selection of it: nothing of the earlier photo may be left behind.
    expect(afterWork).toEqual(onFresh);
  });

  it("brings back the undo history it is given, so Undo works on a photo you returned to", () => {
    const worked = withExposure(withExposure(open(fresh(), "a.png"), 10), 20);
    const { past, future, edit, maskLayers } = worked;
    const back = open(open(fresh(), "other.png"), "a.png", { edit, maskLayers, past, future });
    expect(exposureOf(back)).toBe(20);
    expect(canUndoState(back)).toBe(true);
    expect(exposureOf(reducer(back, { type: "undo" }))).toBe(10);
  });

  it("brings back redo history too", () => {
    const worked = reducer(withExposure(open(fresh(), "a.png"), 10), { type: "undo" });
    const back = open(fresh(), "a.png", {
      edit: worked.edit,
      past: worked.past,
      future: worked.future,
    });
    expect(canRedoState(back)).toBe(true);
    expect(exposureOf(reducer(back, { type: "redo" }))).toBe(10);
  });

  it("starts with no history when none is given (a reload)", () => {
    const back = open(messy(), "a.png");
    expect(back.past).toEqual([]);
    expect(back.future).toEqual([]);
    expect(canUndoState(back)).toBe(false);
  });
});

describe("edits apart from history (PRD R02)", () => {
  it("hides only the chosen area, and a change after undo clears redo", () => {
    let s = reducer(fresh(), { type: "addMaskLayer" });
    s = reducer(s, { type: "addMaskLayer" });
    const [first, second] = s.maskLayers;
    s = reducer(s, { type: "setMaskLayerVisible", id: first!.id, visible: false });
    expect(s.maskLayers[1]).toBe(second);
    s = reducer(s, { type: "undo" });
    expect(canRedoState(s)).toBe(true);
    s = withExposure(s, 5);
    expect(canRedoState(s)).toBe(false);
  });
});
