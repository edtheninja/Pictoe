/**
 * Measures what an undo/history entry costs with local areas in it, using the real reducer.
 *
 * Run it with:  NODE_OPTIONS=--expose-gc npx vite-node scripts/measure-history.ts
 *
 * It answers the question behind the "one undo timeline" item (ROADMAP.md, M10): is it affordable
 * to keep local areas in the same history as the main edit? It prints
 *   W1  the memory a 60-step area undo stack holds, for brush layers of growing size
 *   W2  a busy session (6 brush layers, 6 gradients, 60 mixed steps): today's two stacks against
 *       one unified timeline of the same steps
 *   W3  the time to check whether a step changed anything: JSON.stringify (what `commit` does for
 *       the main edit) against comparing references
 *   W4  the time of undo, redo and jump in the reducer
 *   W5  the time to paint one dab as a brush layer grows (each dab copies the layer's strokes array,
 *       so this is a cost that exists today, with or without a unified timeline)
 *
 * Memory is read after yielding to the event loop: the engine only releases what finished code was
 * holding after it gets a turn, and a reading taken without yielding is wrong (it reads zero).
 * Numbers vary a little between runs because the dabs are random.
 */
import {
  editorReducer as reducer,
  editorInitialState,
  type EditorState,
  type EditorAction,
} from "../src/state/editor/editorReducer";
import type { EditState, MaskLayer } from "../src/types/editor";

const say = (line: string) => console.log(line);
const gc = (globalThis as { gc?: () => void }).gc;
if (!gc) throw new Error("Run with NODE_OPTIONS=--expose-gc");
const heap = async () => {
  // Yield first: the engine only releases what the finished code was holding after it gets a turn.
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setTimeout(r, 15));
    gc();
  }
  return process.memoryUsage().heapUsed;
};
const mb = (n: number) => (n / 1048576).toFixed(2) + " MB";
const dab = () => ({
  x: Math.random(),
  y: Math.random(),
  radius: 0.02 + Math.random() * 0.06,
  softness: Math.round(Math.random() * 100),
  mode: (Math.random() < 0.9 ? "paint" : "erase") as "paint" | "erase",
});
const img = { element: null, width: 6000, height: 4000, name: "x", blob: null } as never;
const start = (): EditorState => ({ ...editorInitialState, source: img });
const step = (s: EditorState, a: EditorAction) => reducer(s, a);
const drag = (s: EditorState, id: string, dabs: number) => {
  s = step(s, { type: "recordMaskHistory" });
  for (let i = 0; i < dabs; i++) s = step(s, { type: "paintMaskStroke", id, stroke: dab() });
  return s;
};
const lean = (s: EditorState) => ({ ...s, past: [], future: [], maskPast: [], maskFuture: [] });

/** How much memory the history stacks hold: the heap with the state, minus the heap with only its current data. */
async function stackCost(build: () => EditorState) {
  const h0 = await heap();
  const hold: { s?: EditorState; keep?: unknown } = {};
  hold.s = build();
  const withStacks = await heap();
  hold.keep = lean(hold.s);
  hold.s = undefined;
  const currentOnly = await heap();
  return { current: currentOnly - h0, stacks: withStacks - currentOnly };
}

say("W1  one brush layer, 60 drags, so a 60-step area undo stack");
for (const dabs of [50, 300, 1000]) {
  const r = await stackCost(() => {
    let s = step(start(), { type: "addMaskLayer" });
    for (let d = 0; d < 60; d++) s = drag(s, s.activeMaskLayerId!, dabs);
    return s;
  });
  say(
    `    ${String(60 * dabs).padStart(6)} dabs in the layer: layer itself ${mb(r.current).padStart(9)}, the stack of 60 steps adds ${mb(r.stacks).padStart(9)}`,
  );
}

type Snap = { edit: EditState; maskLayers: MaskLayer[]; activeMaskLayerId: string | null };
function busy(record: Snap[] | null): EditorState {
  let s = start();
  for (let i = 0; i < 6; i++) {
    s = step(s, { type: "addMaskLayer" });
    s = drag(s, s.activeMaskLayerId!, 1500);
  }
  for (let i = 0; i < 6; i++)
    s = step(s, {
      type: "addMaskLayer",
      shape: { kind: "linear", x1: 0.1, y1: 0.1, x2: 0.9, y2: 0.8, feather: 0.4 } as never,
    });
  s = { ...s, maskPast: [], maskFuture: [] };
  const brush = s.maskLayers.filter((l) => !l.shape);
  const pick = (n: number) => s.maskLayers[Math.floor(Math.random() * n)]!.id;
  for (let n = 0; n < 60; n++) {
    const snap = { edit: s.edit, maskLayers: s.maskLayers, activeMaskLayerId: s.activeMaskLayerId };
    const roll = Math.random();
    if (roll < 0.35)
      s = step(s, {
        type: "applyEdit",
        edit: {
          adjustments: { ...s.edit.adjustments, exposure: Math.round(Math.random() * 100 - 50) },
        },
      });
    else if (roll < 0.6) s = drag(s, brush[Math.floor(Math.random() * brush.length)]!.id, 200);
    else if (roll < 0.7) s = step(s, { type: "renameMaskLayer", id: pick(12), name: "L" + n });
    else if (roll < 0.8)
      s = step(s, { type: "setMaskLayerInverted", id: pick(12), inverted: Math.random() < 0.5 });
    else if (roll < 0.9)
      s = step(s, { type: "moveMaskLayer", id: pick(12), toIndex: Math.floor(Math.random() * 12) });
    else s = step(s, { type: "duplicateMaskLayer", id: pick(6) });
    record?.push(snap);
  }
  return s;
}

say("\nW2  a busy session: 6 brush layers (9,000 dabs) and 6 gradients, then 60 mixed steps");
const w2 = await stackCost(() => busy(null));
say(`    current state ${mb(w2.current)}; today's two stacks (main + area) add ${mb(w2.stacks)}`);
{
  const rec: Snap[] = [];
  const h0 = await heap();
  const hold: { s?: EditorState; keep?: unknown; u?: unknown } = {};
  hold.s = busy(rec);
  hold.keep = lean(hold.s);
  hold.s = undefined;
  hold.u = rec.slice(-60);
  rec.length = 0; // the recording array must not keep the snapshots alive itself
  const both = await heap();
  hold.u = undefined;
  const leanOnly = await heap();
  say(
    `    one unified timeline of the same 60 steps would add ${mb(both - leanOnly)}   (current state ${mb(leanOnly - h0)})`,
  );
}

say("\nW3  the cost of checking whether a step changed anything");
const timeit = (fn: () => void, n = 20) => {
  const t = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t) / n;
};
const empty = start().edit;
for (const strokes of [0, 500, 2000, 5000]) {
  const edit: EditState = {
    ...empty,
    healStrokes: Array.from({ length: strokes }, () => ({
      x: Math.random(),
      y: Math.random(),
      dx: 0.1,
      dy: 0,
      radius: 0.03,
      softness: 30,
    })) as never,
  };
  say(
    `    main edit with ${String(strokes).padStart(4)} heal strokes: today's JSON.stringify check ${timeit(() => void (JSON.stringify(edit) === JSON.stringify(edit))).toFixed(3)} ms`,
  );
}
const final = busy(null);
const dabs = final.maskLayers.reduce((n, l) => n + l.strokes.length, 0);
say(
  `    area layers with ${dabs} dabs: the same kind of check would cost ${timeit(() => void (JSON.stringify(final.maskLayers) === JSON.stringify(final.maskLayers))).toFixed(1)} ms; comparing references costs ${timeit(() => void (final.maskLayers === final.maskLayers), 200000).toFixed(6)} ms`,
);

say("\nW4  undo, redo and jump on a state with 60 steps of history (reducer only)");
let big = final;
for (const [name, a] of [
  ["undoMask", { type: "undoMask" }],
  ["redoMask", { type: "redoMask" }],
  ["undo", { type: "undo" }],
  ["jumpTo 0", { type: "jumpTo", index: 0 }],
] as [string, EditorAction][]) {
  say(
    `    ${name.padEnd(9)} ${timeit(() => {
      big = step(big, a);
    }, 200).toFixed(4)} ms`,
  );
}
say("\nW5  painting: the time of one dab as a single brush layer grows");
{
  let s = step(start(), { type: "addMaskLayer" });
  const id = s.activeMaskLayerId!;
  let painted = 0;
  for (const target of [3000, 18000, 60000]) {
    let total = 0;
    let worst = 0;
    const from = painted;
    for (; painted < target; painted++) {
      const t = performance.now();
      s = step(s, { type: "paintMaskStroke", id, stroke: dab() });
      const dt = performance.now() - t;
      total += dt;
      worst = Math.max(worst, dt);
    }
    say(
      `    dabs ${String(from).padStart(5)} to ${String(target).padStart(5)}: average ${((total / (target - from)) * 1000).toFixed(1)} us per dab, slowest ${worst.toFixed(1)} ms`,
    );
  }
}
process.exit(0);
