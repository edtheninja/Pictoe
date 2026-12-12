import type { ExportFormat, ExportQuality } from "@/types/editor";

/** The formats an export can be saved as. Shared by the Export panel and batch export. */
export const FORMATS: { value: ExportFormat; label: string; ext: string }[] = [
  { value: "image/jpeg", label: "JPG", ext: "jpg" },
  { value: "image/png", label: "PNG", ext: "png" },
  { value: "image/webp", label: "WebP", ext: "webp" },
];

export const QUALITY_PRESETS: { key: ExportQuality; label: string; value: number }[] = [
  { key: "high", label: "High", value: 0.92 },
  { key: "medium", label: "Medium", value: 0.75 },
  { key: "small", label: "Small", value: 0.6 },
];
