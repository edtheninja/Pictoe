import { computeHistogram, type Histogram } from "./histogram";

/** The histogram of the frame on screen, published by the canvas after each draw. */
let current: Histogram | null = null;
const listeners = new Set<() => void>();
let sample: HTMLCanvasElement | null = null;

export const histogramStore = {
  get: () => current,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  update(frame: HTMLCanvasElement) {
    if (!frame.width || !frame.height) return;
    sample ??= document.createElement("canvas");
    const scale = Math.min(1, 256 / Math.max(frame.width, frame.height));
    sample.width = Math.max(1, Math.round(frame.width * scale));
    sample.height = Math.max(1, Math.round(frame.height * scale));
    const ctx = sample.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    // Take real pixels rather than averages, so small clipped areas still count.
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(frame, 0, 0, sample.width, sample.height);
    current = computeHistogram(ctx.getImageData(0, 0, sample.width, sample.height).data);
    listeners.forEach((listener) => listener());
  },
};
