import { expect, test } from "@playwright/test";

/**
 * PRD R06: for each operation, compare the change it makes in a small preview with the change it
 * makes in a full-size render scaled down to the same size. Values are mean levels out of 255.
 */
const OPS: Record<string, Record<string, number>> = {
  exposure: { exposure: 40 },
  contrast: { contrast: 50 },
  highlights: { highlights: -50 },
  shadows: { shadows: 50 },
  temperature: { temperature: 50 },
  saturation: { saturation: 50 },
  clarity: { clarity: 60 },
  sharpness: { sharpness: 80 },
  blur: { blur: 60 },
  noise: { noise: 60 },
  colorNoise: { colorNoise: 60 },
  dehaze: { dehaze: 60 },
  texture: { texture: 60 },
  vignette: { vignette: -60 },
  grain: { grain: 60 },
};

test("preview and export agree, operation by operation", async ({ page }) => {
  await page.goto("/");
  const gaps = await page.evaluate(async (ops) => {
    const renderPath = "/src/engine/image/render.ts";
    const typesPath = "/src/types/editor.ts";
    const { renderImage } = await import(/* @vite-ignore */ renderPath);
    const { DEFAULT_EDIT_STATE } = await import(/* @vite-ignore */ typesPath);

    // A picture with a gradient, hard edges and fine detail.
    const source = document.createElement("canvas");
    source.width = 3200;
    source.height = 2400;
    const g = source.getContext("2d")!;
    const fill = g.createLinearGradient(0, 0, 3200, 2400);
    fill.addColorStop(0, "#203050");
    fill.addColorStop(1, "#e0c890");
    g.fillStyle = fill;
    g.fillRect(0, 0, 3200, 2400);
    g.fillStyle = "#b04030";
    g.fillRect(400, 500, 900, 900);
    g.fillStyle = "#408050";
    g.beginPath();
    g.arc(2200, 1300, 600, 0, 7);
    g.fill();
    g.fillStyle = "rgba(255,255,255,0.25)";
    for (let x = 0; x < 3200; x += 24) g.fillRect(x, 1800, 12, 600);

    const WIDTH = 800;
    const read = (adjustments: object, maxDim?: number) => {
      const drawn = document.createElement("canvas");
      renderImage(
        source,
        3200,
        2400,
        {
          ...DEFAULT_EDIT_STATE,
          adjustments: { ...DEFAULT_EDIT_STATE.adjustments, ...adjustments },
        },
        drawn,
        maxDim,
      );
      const small = document.createElement("canvas");
      small.width = WIDTH;
      small.height = 600;
      const ctx = small.getContext("2d", { willReadFrequently: true })!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(drawn, 0, 0, WIDTH, 600);
      return ctx.getImageData(0, 0, WIDTH, 600).data;
    };

    const basePreview = read({}, WIDTH);
    const baseFull = read({});
    const result: Record<string, { gap: number; preview: number; full: number }> = {};
    for (const [name, adjustments] of Object.entries(ops)) {
      const preview = read(adjustments, WIDTH);
      const full = read(adjustments);
      let gap = 0;
      let inPreview = 0;
      let inFull = 0;
      for (let i = 0; i < preview.length; i += 4) {
        for (let c = i; c < i + 3; c++) {
          const a = preview[c]! - basePreview[c]!;
          const b = full[c]! - baseFull[c]!;
          gap += Math.abs(a - b);
          inPreview += Math.abs(a);
          inFull += Math.abs(b);
        }
      }
      const n = (preview.length / 4) * 3;
      const round = (v: number) => Math.round((v / n) * 100) / 100;
      result[name] = { gap: round(gap), preview: round(inPreview), full: round(inFull) };
    }
    return result;
  }, OPS);
  // Tolerances, in levels out of 255. Fine detail can't survive shrinking exactly.
  const LIMIT: Record<string, number> = { sharpness: 1, texture: 0.8, noise: 0.6 };
  for (const [name, { gap, preview, full }] of Object.entries(gaps)) {
    // Grain is random at pixel level, so only its overall strength is compared.
    if (name === "grain") {
      expect(preview / full, name).toBeGreaterThan(0.75);
      expect(preview / full, name).toBeLessThan(1.3);
    } else {
      expect(gap, `${name} ${JSON.stringify({ preview, full })}`).toBeLessThan(LIMIT[name] ?? 0.5);
    }
  }
});

/** The same comparison for things tied to a place in the picture: masks, geometry and healing. */
const area = (more: object) => ({
  id: "a",
  name: "Area",
  strokes: [],
  adjustments: {
    exposure: 60,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    highlights: 0,
    shadows: 0,
    tint: 0,
    clarity: 0,
    sharpness: 0,
  },
  ...more,
});
const brush = area({
  strokes: [
    { x: 0.3, y: 0.4, radius: 0.08, softness: 0 },
    { x: 0.34, y: 0.42, radius: 0.08, softness: 60 },
  ],
});
const radial = area({
  shape: { kind: "radial", cx: 0.6, cy: 0.5, rx: 0.2, ry: 0.15, angle: 20, feather: 0.5 },
});
const range = area({ shape: { kind: "luminance", low: 60, high: 100, feather: 20 } });
const turned = {
  crop: { x: 0.1, y: 0.15, width: 0.75, height: 0.7 },
  rotation: 90,
  flipH: true,
  straighten: 7,
  perspectiveV: 40,
  perspectiveH: -25,
};
// Across the hard edge of the red square, so there is something to repair.
const stroke = { x: 0.4, y: 0.35, dx: 0.25, dy: 0.1, radius: 0.07, softness: 40 };
const PLACED: Record<string, { edit: object; layers: object[] }> = {
  "brush mask": { edit: {}, layers: [brush] },
  "radial mask": { edit: {}, layers: [radial] },
  "range mask": { edit: {}, layers: [range] },
  geometry: { edit: turned, layers: [] },
  "brush mask after geometry": { edit: turned, layers: [brush] },
  "radial mask after geometry": { edit: turned, layers: [radial] },
  "clone stroke": { edit: { healStrokes: [{ ...stroke, mode: "clone" }] }, layers: [] },
  "heal stroke": { edit: { healStrokes: [{ ...stroke, mode: "heal" }] }, layers: [] },
};

test("preview and export agree for masks, geometry and healing", async ({ page }) => {
  await page.goto("/");
  const gaps = await page.evaluate(async (cases) => {
    const renderPath = "/src/engine/image/render.ts";
    const typesPath = "/src/types/editor.ts";
    const { renderImage, outputSize } = await import(/* @vite-ignore */ renderPath);
    const { DEFAULT_EDIT_STATE } = await import(/* @vite-ignore */ typesPath);

    const source = document.createElement("canvas");
    source.width = 3200;
    source.height = 2400;
    const g = source.getContext("2d")!;
    const fill = g.createLinearGradient(0, 0, 3200, 2400);
    fill.addColorStop(0, "#203050");
    fill.addColorStop(1, "#e0c890");
    g.fillStyle = fill;
    g.fillRect(0, 0, 3200, 2400);
    g.fillStyle = "#b04030";
    g.fillRect(400, 500, 900, 900);
    g.fillStyle = "#408050";
    g.beginPath();
    g.arc(2200, 1300, 600, 0, 7);
    g.fill();

    const result: Record<string, { gap: number; effect: number }> = {};
    for (const [name, { edit, layers }] of Object.entries(cases)) {
      const full = { ...DEFAULT_EDIT_STATE, ...edit };
      const size = outputSize(3200, 2400, full);
      const width = 800;
      const height = Math.round((size.height / size.width) * width);
      const read = (e: object, l: object[], maxDim?: number) => {
        const drawn = document.createElement("canvas");
        renderImage(source, 3200, 2400, e, drawn, maxDim, l);
        const small = document.createElement("canvas");
        small.width = width;
        small.height = height;
        const ctx = small.getContext("2d", { willReadFrequently: true })!;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(drawn, 0, 0, width, height);
        return ctx.getImageData(0, 0, width, height).data;
      };
      const maxDim = Math.max(width, height);
      const preview = read(full, layers, maxDim);
      const exported = read(full, layers);
      // Without the mask or stroke, to show the case really does something.
      const without = read({ ...full, healStrokes: [] }, [], maxDim);
      let gap = 0;
      let effect = 0;
      for (let i = 0; i < preview.length; i += 4) {
        for (let c = i; c < i + 3; c++) {
          gap += Math.abs(preview[c]! - exported[c]!);
          effect += Math.abs(preview[c]! - without[c]!);
        }
      }
      const n = (preview.length / 4) * 3;
      result[name] = {
        gap: Math.round((gap / n) * 100) / 100,
        effect: Math.round((effect / n) * 100) / 100,
      };
    }
    return result;
  }, PLACED);
  console.log("PLACED " + JSON.stringify(gaps));
  for (const [name, { gap, effect }] of Object.entries(gaps)) {
    expect(gap, name).toBeLessThan(1);
    if (name !== "geometry") expect(effect, name).toBeGreaterThan(0.1);
  }
});
