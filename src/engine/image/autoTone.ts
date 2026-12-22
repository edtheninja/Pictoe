import { percentile, type Histogram } from "./histogram";

export type AutoTone = {
  exposure: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
};

const NEUTRAL: AutoTone = { exposure: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0 };

/**
 * One-click tone from plain statistics. `measure` renders the photo with the given sliders, so this
 * doesn't need to know the engine's formulas, only that raising a slider never darkens the picture.
 */
export function autoTone(measure: (tone: AutoTone) => Histogram): AutoTone {
  const tone = { ...NEUTRAL };
  const solve = (key: keyof AutoTone, fraction: number, target: number, limit: number) => {
    let low = -limit;
    let high = limit;
    // Leave the slider alone when the photo is already close.
    if (Math.abs(percentile(measure(tone), fraction) - target) <= 4) return;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (percentile(measure({ ...tone, [key]: mid }), fraction) < target) low = mid + 1;
      else high = mid;
    }
    tone[key] = low;
  };

  // Move the middle most of the way to mid-grey, so dark and bright scenes keep some of their mood.
  const median = percentile(measure(tone), 0.5);
  solve("exposure", 0.5, Math.round(median + (115 - median) * 0.6), 60);

  // Then recover what is crowded at either end, and stretch to use the full range.
  const now = measure(tone);
  tone.highlights = -Math.min(40, Math.round(now.highlights * 800)) || 0;
  tone.shadows = Math.min(40, Math.round(now.shadows * 800));
  solve("whites", 0.995, 245, 50);
  solve("blacks", 0.005, 10, 50);
  return tone;
}
