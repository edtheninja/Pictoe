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
