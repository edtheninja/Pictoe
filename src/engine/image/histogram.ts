/** Brightness counts for a set of RGBA pixels, and how much of the picture is clipped. */
export type Histogram = {
  bins: number[];
  total: number;
  /** Share of pixels that are pure or nearly pure black / white, 0 to 1. */
  shadows: number;
  highlights: number;
};

export function computeHistogram(data: Uint8ClampedArray): Histogram {
  const bins = new Array<number>(256).fill(0);
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    bins[Math.round(0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!)]!++;
    total++;
  }
  const share = (from: number, to: number) =>
    total ? bins.slice(from, to).reduce((a, b) => a + b, 0) / total : 0;
  return { bins, total, shadows: share(0, 3), highlights: share(253, 256) };
}

/** The brightness below which `fraction` of the pixels lie. */
export function percentile(h: Histogram, fraction: number): number {
  let seen = 0;
  for (let v = 0; v < 256; v++) {
    seen += h.bins[v]!;
    if (seen >= h.total * fraction && seen > 0) return v;
  }
  return 255;
}
