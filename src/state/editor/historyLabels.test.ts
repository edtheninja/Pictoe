import { describe, expect, it } from "vitest";
import {
  NO_CHANGE,
  describeStep,
  historyRows,
  summarizeAreaChange,
  summarizeEditChange,
} from "./historyLabels";
import {
  editorInitialState,
  editorReducer as reducer,
  type EditorState,
  type HistorySnapshot,
} from "./editorReducer";
import {
  DEFAULT_ADJUSTMENTS,
  DEFAULT_EDIT_STATE,
  DEFAULT_LOCAL_ADJUSTMENTS,
  identityCurves,
  type EditState,
  type MaskLayer,
} from "@/types/editor";

const layer = (id: string, name: string, over: Partial<MaskLayer> = {}): MaskLayer => ({
  id,
  name,
  strokes: [],
  adjustments: { ...DEFAULT_LOCAL_ADJUSTMENTS },
  ...over,
});
const edit = (over: Partial<EditState> = {}): EditState => ({
  ...DEFAULT_EDIT_STATE,
  adjustments: { ...DEFAULT_ADJUSTMENTS },
  curves: identityCurves(),
  ...over,
});
const snap = (e: EditState, layers: MaskLayer[]): HistorySnapshot => ({
  edit: e,
  maskLayers: layers,
  activeMaskLayerId: null,
});

describe("summarizeEditChange", () => {
  it("names the biggest adjustment and counts the others", () => {
    const prev = edit();
    expect(
      summarizeEditChange(prev, edit({ adjustments: { ...DEFAULT_ADJUSTMENTS, exposure: 12 } })),
    ).toBe("Exposure +12");
    expect(
      summarizeEditChange(
        prev,
        edit({ adjustments: { ...DEFAULT_ADJUSTMENTS, contrast: -30, exposure: 5 } }),
      ),
    ).toBe("Contrast -30 +1 more");
  });
  it("names crop, rotation, flip, curves and healing", () => {
    expect(summarizeEditChange(edit(), edit({ rotation: 90 }))).toBe("Crop / rotate");
    expect(summarizeEditChange(edit(), edit({ flipH: true }))).toBe("Crop / rotate");
    expect(
      summarizeEditChange(edit(), edit({ crop: { x: 0, y: 0, width: 0.5, height: 0.5 } })),
    ).toBe("Crop / rotate");
    const bent = identityCurves();
    bent.rgb = [
      { x: 0, y: 0 },
      { x: 0.5, y: 0.7 },
      { x: 1, y: 1 },
    ];
    expect(summarizeEditChange(edit(), edit({ curves: bent }))).toBe("Curves");
    expect(
      summarizeEditChange(
        edit(),
        edit({ healStrokes: [{ x: 0.1, y: 0.1, dx: 0.1, dy: 0, radius: 0.05, softness: 30 }] }),
      ),
    ).toMatch(/^(Heal|Clone)$/);
  });
  it("says no change when nothing differs", () => {
    expect(summarizeEditChange(edit(), edit())).toBe(NO_CHANGE);
  });
});

describe("summarizeAreaChange", () => {
  const a = layer("a", "Area 1");
  const b = layer("b", "Area 2");
  const c = layer("c", "Area 3");

  it("says no change for the same layers", () => {
    const list = [a, b];
    expect(summarizeAreaChange(list, list)).toBe(NO_CHANGE);
    expect(summarizeAreaChange([a], [{ ...a }])).toBe(NO_CHANGE); // new objects, same content
  });
  it("names an area that was added or deleted", () => {
    expect(summarizeAreaChange([a], [a, b])).toBe("Added Area 2");
    expect(summarizeAreaChange([a, b], [a])).toBe("Deleted Area 2");
    expect(summarizeAreaChange([a, b, c], [a])).toBe("Changed 2 areas");
  });
  it("names a rename", () => {
    expect(summarizeAreaChange([a], [{ ...a, name: "Sky" }])).toBe("Renamed Area 1 to Sky");
  });
  it("names inverting and showing or hiding", () => {
    expect(summarizeAreaChange([a], [{ ...a, invert: true }])).toBe("Inverted Area 1");
    expect(summarizeAreaChange([{ ...a, invert: true }], [{ ...a, invert: false }])).toBe(
      "Un-inverted Area 1",
    );
    expect(summarizeAreaChange([a], [{ ...a, visible: false }])).toBe("Hid Area 1");
    expect(summarizeAreaChange([{ ...a, visible: false }], [a])).toBe("Showed Area 1");
  });
  it("names painting and erasing", () => {
    const paint = { x: 0.1, y: 0.1, radius: 0.05 };
    const erase = { x: 0.1, y: 0.1, radius: 0.05, mode: "erase" as const };
    expect(summarizeAreaChange([a], [{ ...a, strokes: [paint] }])).toBe("Painted Area 1");
    expect(
      summarizeAreaChange([{ ...a, strokes: [paint] }], [{ ...a, strokes: [paint, erase, erase] }]),
    ).toBe("Erased in Area 1");
    expect(
      summarizeAreaChange([{ ...a, strokes: [paint] }], [{ ...a, strokes: [paint, erase, paint] }]),
    ).toBe("Painted Area 1");
    expect(
      summarizeAreaChange([{ ...a, strokes: [paint, paint] }], [{ ...a, strokes: [paint] }]),
    ).toBe("Edited Area 1");
  });
  it("names a changed shape", () => {
    const g1 = layer("g", "Gradient 1", {
      shape: { kind: "linear", x1: 0, y1: 0, x2: 1, y2: 1 } as never,
    });
    const g2 = { ...g1, shape: { kind: "linear", x1: 0, y1: 0, x2: 0.5, y2: 1 } as never };
    expect(summarizeAreaChange([g1], [g2])).toBe("Reshaped Gradient 1");
  });
  it("names the biggest area adjustment and counts the others", () => {
    expect(
      summarizeAreaChange([a], [{ ...a, adjustments: { ...a.adjustments, exposure: 20 } }]),
    ).toBe("Area 1: Exposure +20");
    expect(
      summarizeAreaChange(
        [a],
        [{ ...a, adjustments: { ...a.adjustments, saturation: -40, exposure: 5 } }],
      ),
    ).toBe("Area 1: Saturation -40 +1 more");
  });
  it("names which area moved and which way", () => {
    expect(summarizeAreaChange([a, b, c], [b, a, c])).toMatch(/^Moved (Area 1|Area 2) (up|down)$/);
    expect(summarizeAreaChange([a, b, c], [a, c, b])).toMatch(/^Moved (Area 2|Area 3) (up|down)$/);
    expect(summarizeAreaChange([a, b, c], [c, a, b])).toBe("Moved Area 3 up");
    expect(summarizeAreaChange([a, b, c], [b, c, a])).toBe("Moved Area 1 down");
  });
  it("says reordered when more than one area moved", () => {
    expect(summarizeAreaChange([a, b, c], [c, b, a])).toBe("Reordered areas");
  });
  it("counts several changes in one step", () => {
    expect(
      summarizeAreaChange(
        [a, b],
        [
          { ...a, invert: true },
          { ...b, invert: true },
        ],
      ),
    ).toBe("Inverted Area 1 +1 more");
  });
});

describe("describeStep", () => {
  const e0 = edit();
  const e1 = edit({ adjustments: { ...DEFAULT_ADJUSTMENTS, exposure: 8 } });
  const l0 = [layer("a", "Area 1")];
  const l1 = [layer("a", "Area 1"), layer("b", "Area 2")];

  it("names the edit when only the edit changed", () => {
    expect(describeStep(snap(e0, l0), snap(e1, l0))).toBe("Exposure +8");
  });
  it("names the areas when only the areas changed", () => {
    expect(describeStep(snap(e0, l0), snap(e0, l1))).toBe("Added Area 2");
  });
  it("names both when both changed", () => {
    expect(describeStep(snap(e0, l0), snap(e1, l1))).toBe("Exposure +8, Added Area 2");
  });
  it("says no change when neither did", () => {
    expect(describeStep(snap(e0, l0), snap(e0, l0))).toBe(NO_CHANGE);
  });
});

describe("historyRows", () => {
  const step = (s: EditorState, a: Parameters<typeof reducer>[1]) => reducer(s, a);
  const mixed = () => {
    let s: EditorState = { ...editorInitialState };
    s = step(s, {
      type: "applyEdit",
      edit: { adjustments: { ...s.edit.adjustments, exposure: 10 } },
    });
    s = step(s, { type: "addMaskLayer" });
    s = step(s, { type: "recordMaskHistory" });
    s = step(s, {
      type: "paintMaskStroke",
      id: s.maskLayers[0]!.id,
      stroke: { x: 0.5, y: 0.5, radius: 0.05 },
    });
    s = step(s, { type: "renameMaskLayer", id: s.maskLayers[0]!.id, name: "Sky" });
    return s;
  };
  const rowsOf = (s: EditorState) =>
    historyRows(
      s.past,
      { edit: s.edit, maskLayers: s.maskLayers, activeMaskLayerId: s.activeMaskLayerId },
      s.future,
    );

  it("starts with Original and lists every step, edits and areas together", () => {
    const rows = rowsOf(mixed());
    expect(rows.map((r) => r.label)).toEqual([
      "Original",
      "Exposure +10",
      "Added Area 1",
      "Painted Area 1",
      "Renamed Area 1 to Sky",
    ]);
  });

  it("marks the present, and keeps marking it as you step back", () => {
    let s = mixed();
    expect(
      rowsOf(s)
        .filter((r) => r.current)
        .map((r) => r.label),
    ).toEqual(["Renamed Area 1 to Sky"]);
    s = step(s, { type: "undo" });
    expect(
      rowsOf(s)
        .filter((r) => r.current)
        .map((r) => r.label),
    ).toEqual(["Painted Area 1"]);
    expect(rowsOf(s)).toHaveLength(5); // the undone step is still listed, to redo
    s = step(s, { type: "undo" });
    s = step(s, { type: "undo" });
    s = step(s, { type: "undo" });
    expect(
      rowsOf(s)
        .filter((r) => r.current)
        .map((r) => r.label),
    ).toEqual(["Original"]);
  });

  it("each row's index is the place to jump to, and jumping there lands on that step", () => {
    const s = mixed();
    for (const row of rowsOf(s)) {
      const jumped = step(s, { type: "jumpTo", index: row.index });
      expect(rowsOf(jumped).find((r) => r.current)!.label).toBe(row.label);
    }
  });

  it("leaves out steps that changed nothing", () => {
    let s = step({ ...editorInitialState }, { type: "addMaskLayer" });
    s = step(s, { type: "recordMaskHistory" }); // a brush gesture that painted nothing
    s = step(s, {
      type: "applyEdit",
      edit: { adjustments: { ...s.edit.adjustments, contrast: 4 } },
    });
    const labels = rowsOf(s).map((r) => r.label);
    expect(labels).toEqual(["Original", "Added Area 1", "Contrast +4"]);
    expect(labels).not.toContain(NO_CHANGE);
  });

  it("marks the previous row as current when the present is a step that changed nothing", () => {
    let s = step({ ...editorInitialState }, { type: "addMaskLayer" });
    s = step(s, { type: "recordMaskHistory" });
    const rows = rowsOf(s);
    expect(rows.map((r) => r.label)).toEqual(["Original", "Added Area 1"]);
    expect(rows.filter((r) => r.current)).toHaveLength(1);
    expect(rows[1]!.current).toBe(true);
  });

  it("has just Original for a fresh photo", () => {
    expect(rowsOf({ ...editorInitialState }).map((r) => r.label)).toEqual(["Original"]);
  });
});
