import {
  ADJUSTMENT_DEFS,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CROP,
  DEFAULT_EDIT_STATE,
  MAX_OVERLAYS,
  MAX_OVERLAY_TEXT,
  OVERLAY_BLENDS,
  type Overlay,
  DEFAULT_LOCAL_ADJUSTMENTS,
  LOCAL_ADJUSTMENT_DEFS,
  type Adjustments,
  type CropRect,
  type EditState,
  HEAL_MODES,
  type HealMode,
  type HealStroke,
  type LocalAdjustments,
  type MaskLayer,
  type MaskOrigin,
  type MaskStroke,
} from "@/types/editor";
import { sanitizeRaster } from "@/engine/image/maskRaster";
import { sanitizeShape } from "@/engine/image/maskShapes";
import { normalizeCurves } from "@/engine/image/curves";

/**
 * Turns whatever came out of IndexedDB into a session the editor can safely use.
 *
 * Saved sessions outlive the code that wrote them. A save from an older build can lack fields the
 * current build expects (new adjustments, clone strokes), and a damaged or hand-edited save can hold
 * anything. The editor's maths assume every adjustment is a finite number, so a missing key or a
 * stray string would otherwise show up later as NaN pixels rather than as a clear failure here.
 *
 * Rules:
 * - Missing or invalid values fall back to their defaults; valid values are kept as they are
 *   (clamped to their slider range).
 * - Keys this build doesn't know are dropped, and a stroke or layer that can't be repaired is
 *   dropped rather than guessed at.
 * - Normalising twice gives the same result as normalising once.
 *
 * Bump SESSION_SCHEMA_VERSION when the saved shape changes in a way old data needs help with, and
 * add the step here, with a fixture of the previous format in sessionSchema.test.ts.
 *
 * Versions: 0 = saves from before this field existed (the mask-space flag was the only marker),
 * 1 = adds `schemaVersion`, 2 = adds `edit.overlays` (text layers; absent means none), 3 = image layers. A save from a NEWER build is restored as far as this build understands
 * it; fields this build doesn't know are lost the next time autosave overwrites it.
 */
export const SESSION_SCHEMA_VERSION = 3;

export type NormalizedSession = {
  edit: EditState;
  maskLayers: MaskLayer[];
  /**
   * "source": mask strokes are relative to the source image (current). "frame": they are relative
   * to the visible frame at the time (oldest saves) and still need migrateLegacyLayers.
   */
  maskSpace: "source" | "frame";
  fromNewerVersion: boolean;
};

type Rec = Record<string, unknown>;

const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const num = (v: unknown, fallback: number, min: number, max: number) =>
  isFiniteNumber(v) ? clamp(v, min, max) : fallback;

const ADJUSTMENT_RANGE = new Map(ADJUSTMENT_DEFS.map((d) => [d.key, d] as const));

export function normalizeAdjustments(raw: unknown): Adjustments {
  const source = isRecord(raw) ? raw : {};
  const out = { ...DEFAULT_ADJUSTMENTS };
  for (const key of Object.keys(DEFAULT_ADJUSTMENTS) as (keyof Adjustments)[]) {
    const range = ADJUSTMENT_RANGE.get(key);
    out[key] = num(source[key], DEFAULT_ADJUSTMENTS[key], range?.min ?? -100, range?.max ?? 100);
  }
  return out;
}

export function normalizeCrop(raw: unknown): CropRect {
  if (!isRecord(raw)) return { ...DEFAULT_CROP };
  const { x, y, width, height } = raw;
  if (![x, y, width, height].every(isFiniteNumber)) return { ...DEFAULT_CROP };
  const w = clamp(width as number, 0.01, 1);
  const h = clamp(height as number, 0.01, 1);
  return {
    x: clamp(x as number, 0, 1 - w),
    y: clamp(y as number, 0, 1 - h),
    width: w,
    height: h,
  };
}

function normalizeRotation(raw: unknown): number {
  if (!isFiniteNumber(raw)) return 0;
  return (((Math.round(raw / 90) * 90) % 360) + 360) % 360;
}

function normalizeHealStrokes(raw: unknown): HealStroke[] {
  if (!Array.isArray(raw)) return [];
  const out: HealStroke[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const { x, y, dx, dy, radius } = item;
    if (![x, y, dx, dy, radius].every(isFiniteNumber) || (radius as number) <= 0) continue;
    const stroke: HealStroke = {
      x: x as number,
      y: y as number,
      dx: dx as number,
      dy: dy as number,
      radius: Math.min(radius as number, 2),
      softness: num(item["softness"], 30, 0, 100),
    };
    // Saves from before heal mode have none, and a mode this build doesn't know (from a newer
    // one) is left off: either way the stroke reads as "clone", which keeps the user's edit.
    const mode = item["mode"];
    if (HEAL_MODES.includes(mode as HealMode)) stroke.mode = mode as HealMode;
    out.push(stroke);
  }
  return out;
}

function normalizeMaskStrokes(raw: unknown): MaskStroke[] {
  if (!Array.isArray(raw)) return [];
  const out: MaskStroke[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const { x, y, radius } = item;
    if (![x, y, radius].every(isFiniteNumber) || (radius as number) <= 0) continue;
    const stroke: MaskStroke = {
      x: x as number,
      y: y as number,
      radius: Math.min(radius as number, 2),
    };
    if (isFiniteNumber(item["softness"])) stroke.softness = clamp(item["softness"], 0, 100);
    if (item["mode"] === "paint" || item["mode"] === "erase") stroke.mode = item["mode"];
    out.push(stroke);
  }
  return out;
}

function normalizeLocalAdjustments(raw: unknown): LocalAdjustments {
  const source = isRecord(raw) ? raw : {};
  const out = { ...DEFAULT_LOCAL_ADJUSTMENTS };
  // Keys an older save lacks (new sliders) read as their default; values are clamped to the
  // slider's own range (sharpness has no negative side).
  for (const def of LOCAL_ADJUSTMENT_DEFS) {
    out[def.key] = num(source[def.key], DEFAULT_LOCAL_ADJUSTMENTS[def.key], def.min, def.max);
  }
  return out;
}

const MAX_JOB_ID_LENGTH = 64;

/** A cloud origin is kept only when it is well formed; anything else reads as a local layer. */
function sanitizeOrigin(raw: unknown): MaskOrigin | null {
  if (!isRecord(raw) || raw["kind"] !== "cloud") return null;
  const jobId = raw["jobId"];
  if (typeof jobId !== "string" || jobId === "" || jobId.length > MAX_JOB_ID_LENGTH) return null;
  return { kind: "cloud", jobId };
}

export function normalizeMaskLayers(raw: unknown, makeId: () => string): MaskLayer[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: MaskLayer[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    let id = typeof item["id"] === "string" && item["id"] !== "" ? item["id"] : makeId();
    while (seen.has(id)) id = makeId();
    seen.add(id);
    // A saved shape that can't be repaired is dropped and the layer reads as an (empty) brush
    // layer, which renders nothing, rather than discarding the layer's adjustments with it.
    const shape = item["shape"] === undefined ? null : sanitizeShape(item["shape"]);
    // A bitmap mask the same way: a damaged one is dropped and the layer reads as an empty
    // brush layer. A layer with a shape never has one (a layer is one kind of mask).
    const raster = shape || item["raster"] === undefined ? null : sanitizeRaster(item["raster"]);
    const layer: MaskLayer = {
      id,
      name:
        typeof item["name"] === "string" && item["name"] !== ""
          ? item["name"]
          : `Area ${out.length + 1}`,
      // A gradient or bitmap layer has no strokes.
      strokes: shape || raster ? [] : normalizeMaskStrokes(item["strokes"]),
      adjustments: normalizeLocalAdjustments(item["adjustments"]),
    };
    if (shape) layer.shape = shape;
    if (raster) layer.raster = raster;
    // Only the non-default values are stored (see MaskLayer), so older saves read the same.
    if (item["invert"] === true) layer.invert = true;
    if (item["visible"] === false) layer.visible = false;
    const origin = sanitizeOrigin(item["origin"]);
    if (origin) layer.origin = origin;
    out.push(layer);
  }
  return out;
}

export function normalizeOverlays(raw: unknown): Overlay[] {
  if (!Array.isArray(raw)) return [];
  const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T) =>
    allowed.includes(v as T) ? (v as T) : fallback;
  let pictures = 0;
  return raw
    .flatMap((item: unknown): Overlay[] => {
      if (!isRecord(item) || typeof item["id"] !== "string" || !item["id"]) return [];
      const base = {
        id: item["id"],
        x: num(item["x"], 0.5, 0, 1),
        y: num(item["y"], 0.5, 0, 1),
        angle: num(item["angle"], 0, -180, 180),
        opacity: num(item["opacity"], 100, 0, 100),
        blend: oneOf(item["blend"], OVERLAY_BLENDS, "normal"),
        ...(item["visible"] === false ? { visible: false } : {}),
      };
      if (item["kind"] === "image") {
        const { assetId } = item;
        // One picture per photo.
        if (typeof assetId !== "string" || !assetId || pictures++ > 0) return [];
        const size = num(item["size"], 0.25, 0.01, 1.5);
        return [
          { ...base, kind: "image", size, assetId, aspect: num(item["aspect"], 1, 0.01, 100) },
        ];
      }
      const { text, color } = item;
      if (item["kind"] !== "text" || typeof text !== "string") return [];
      return [
        {
          ...base,
          kind: "text",
          size: num(item["size"], 0.08, 0.01, 1),
          text: text.slice(0, MAX_OVERLAY_TEXT),
          font: oneOf(item["font"], ["sans", "serif", "mono"], "sans"),
          color: typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? color : "#ffffff",
          bold: item["bold"] === true,
          align: oneOf(item["align"], ["left", "center", "right"], "center"),
          shadow: item["shadow"] === true,
        },
      ];
    })
    .slice(0, MAX_OVERLAYS);
}

export function normalizeEdit(raw: unknown): EditState {
  const source = isRecord(raw) ? raw : {};
  const keystone = (value: unknown) =>
    isFiniteNumber(value) ? Math.min(100, Math.max(-100, value)) : 0;
  return {
    perspectiveV: keystone(source["perspectiveV"]),
    perspectiveH: keystone(source["perspectiveH"]),
    adjustments: normalizeAdjustments(source["adjustments"]),
    crop: normalizeCrop(source["crop"]),
    rotation: normalizeRotation(source["rotation"]),
    flipH: source["flipH"] === true,
    straighten: isFiniteNumber(source["straighten"])
      ? Math.min(45, Math.max(-45, source["straighten"]))
      : 0,
    healStrokes: normalizeHealStrokes(source["healStrokes"]),
    curves: normalizeCurves(source["curves"]),
    overlays: normalizeOverlays(source["overlays"]),
  };
}

/** Returns null only when `raw` isn't a saved-session object at all. */
export function normalizeSession(
  raw: unknown,
  makeId: () => string = () => crypto.randomUUID(),
): NormalizedSession | null {
  if (!isRecord(raw)) return null;
  const version = isFiniteNumber(raw["schemaVersion"]) ? raw["schemaVersion"] : 0;
  return {
    edit: isRecord(raw["edit"]) ? normalizeEdit(raw["edit"]) : normalizeEdit(DEFAULT_EDIT_STATE),
    maskLayers: normalizeMaskLayers(raw["maskLayers"], makeId),
    maskSpace: version >= 1 || raw["maskSpace"] === "source" ? "source" : "frame",
    fromNewerVersion: version > SESSION_SCHEMA_VERSION,
  };
}
