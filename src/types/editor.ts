export type Adjustments = {
  exposure: number;
  brightness: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;

  saturation: number;
  vibrance: number;
  temperature: number;
  tint: number;

  sharpness: number;
  clarity: number;
  blur: number;
  noise: number;
  colorNoise: number;
  // Effects, applied to the finished (cropped) frame.
  dehaze: number;
  texture: number;
  vignette: number;
  grain: number;
  // Colour mixer: hue, saturation and luminance for each of six colour bands.
  hueRed: number;
  hueOrange: number;
  hueYellow: number;
  hueGreen: number;
  hueBlue: number;
  huePurple: number;
  satRed: number;
  satOrange: number;
  satYellow: number;
  satGreen: number;
  satBlue: number;
  satPurple: number;
  lumRed: number;
  lumOrange: number;
  lumYellow: number;
  lumGreen: number;
  lumBlue: number;
  lumPurple: number;
  // Colour grading: a tint (hue 0-360, saturation 0-100) and a luminance shift for each tonal range,
  // and a balance between the shadows and the highlights.
  gradeShadowsHue: number;
  gradeShadowsSat: number;
  gradeShadowsLum: number;
  gradeMidtonesHue: number;
  gradeMidtonesSat: number;
  gradeMidtonesLum: number;
  gradeHighlightsHue: number;
  gradeHighlightsSat: number;
  gradeHighlightsLum: number;
  gradeBalance: number;
};

export type AdjustmentKey = keyof Adjustments;

export type CropRect = { x: number; y: number; width: number; height: number };

/** The full, serializable, non-destructive description of an edit. */
/**
 * One dab of the clone stamp, relative to the SOURCE image: (x, y) is where it paints and it
 * copies from (x + dx, y + dy), all as 0–1 across the source's width and height. radius is a
 * fraction of the source's shorter side. See engine/image/cloneStamp.ts.
 */
export type HealStroke = {
  x: number;
  y: number;
  dx: number;
  dy: number;
  radius: number;
  softness: number; // 0 hard edge … 100 fully feathered
  /** Absent means "clone" (every stroke saved before heal mode existed). Read it with healModeOf. */
  mode?: HealMode;
};

/**
 * How a stroke paints. "clone" copies the source pixels as they are. "heal" copies the source's
 * texture but matches the colour and brightness of the surroundings, so the patch blends in.
 */
export type HealMode = "clone" | "heal";

export const HEAL_MODES: readonly HealMode[] = ["clone", "heal"];

/**
 * The mode the Heal tool opens in. Heal, because tapping a spot and seeing it fixed needs nothing
 * explained, whereas Clone needs a source chosen first. To go back to Clone-first, change this.
 */
export const DEFAULT_HEAL_MODE: HealMode = "heal";

/** The mode of a stroke, with the saved-before-modes default applied. */
export function healModeOf(stroke: Pick<HealStroke, "mode">): HealMode {
  return stroke.mode ?? "clone";
}

/** What to call a change to the stroke list in the history: the mode of the latest stroke involved. */
export function healChangeLabel(
  prev: readonly Pick<HealStroke, "mode">[],
  next: readonly Pick<HealStroke, "mode">[],
): "Heal" | "Clone" {
  const longer = next.length >= prev.length ? next : prev;
  const last = longer[longer.length - 1];
  return last && healModeOf(last) === "heal" ? "Heal" : "Clone";
}

/** One control point on a tone curve: input level (x) to output level (y), both 0..1. */
export type CurvePoint = { x: number; y: number };

/**
 * Tone curves. `rgb` maps each colour channel (the master curve); `luma` maps luminance only and
 * leaves colour alone. Each is a list of points sorted by x, first point at x = 0 and last at x = 1.
 */
export type CurvesState = { rgb: CurvePoint[]; luma: CurvePoint[] };
export type CurveChannel = keyof CurvesState;

export type OverlayBlend = "normal" | "multiply" | "screen" | "overlay" | "soft-light";
export type OverlayFont = "sans" | "serif" | "mono";
export type OverlayAlign = "left" | "center" | "right";

export const OVERLAY_BLENDS: readonly OverlayBlend[] = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "soft-light",
];
export const MAX_OVERLAYS = 10;
export const MAX_OVERLAY_TEXT = 200;

/** What every layer on the finished picture has. See docs/layers-design.md. */
type OverlayBase = {
  id: string;
  /** Centre, 0 to 1 of the finished (cropped) frame. */
  x: number;
  y: number;
  angle: number; // degrees clockwise
  opacity: number; // 0 to 100
  blend: OverlayBlend;
  /** Only stored when false. */
  visible?: boolean;
  /** Fraction of the frame's shorter side: the font size for text, the width for a picture. */
  size: number;
};

export type TextOverlay = OverlayBase & {
  kind: "text";
  text: string;
  font: OverlayFont;
  color: string; // #rrggbb
  bold: boolean;
  align: OverlayAlign;
  shadow: boolean;
};

/** A logo or sticker. Its bytes are stored apart from the edit, one per photo in a layer list. */
export type ImageOverlay = OverlayBase & {
  kind: "image";
  assetId: string;
  /** Width divided by height. */
  aspect: number;
};

export type Overlay = TextOverlay | ImageOverlay;

export type EditState = {
  adjustments: Adjustments;
  crop: CropRect; // normalized 0..1 relative to the (rotated) source
  rotation: number; // degrees, multiples of 90
  flipH: boolean;
  straighten: number; // degrees clockwise, -45 to 45, on top of rotation
  perspectiveV: number; // keystone correction, -100 to 100
  perspectiveH: number;
  healStrokes: HealStroke[];
  curves: CurvesState;
  overlays: Overlay[];
};

export type Viewport = { zoom: number; panX: number; panY: number };

export type ToolId =
  | "adjust"
  | "color"
  | "detail"
  | "curves"
  | "crop"
  | "heal"
  | "text"
  | "intent"
  | "presets"
  | "mask"
  | "effects"
  | "perspective";

export type SourceImage = {
  element: HTMLImageElement;
  width: number;
  height: number;
  name: string;
  type: string;
  blob: Blob; // ← add this line — the original file, kept for session persistence
};

export type ProcessingState = "idle" | "rendering" | "exporting" | "error";

export type ExportFormat = "image/jpeg" | "image/png" | "image/webp";
export type ExportQuality = "high" | "medium" | "small" | "custom";

export type PresetAdjustments = Partial<Record<AdjustmentKey, number>>;

export type Preset = {
  id: string;
  name: string;
  adjustments: PresetAdjustments;
  /**
   * The tone curves the preset sets. Absent means the preset does not define curves, and applying
   * it leaves the photo's curves as they are (every built-in preset, and every preset saved before
   * curves were added). Present, even if straight, means applying it replaces the curves.
   */
  curves?: CurvesState;
  builtin?: boolean;
};

export const DEFAULT_ADJUSTMENTS: Adjustments = {
  exposure: 0,
  brightness: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  saturation: 0,
  vibrance: 0,
  temperature: 0,
  tint: 0,
  sharpness: 0,
  clarity: 0,
  blur: 0,
  noise: 0,
  colorNoise: 0,
  dehaze: 0,
  texture: 0,
  vignette: 0,
  grain: 0,
  hueRed: 0,
  hueOrange: 0,
  hueYellow: 0,
  hueGreen: 0,
  hueBlue: 0,
  huePurple: 0,
  satRed: 0,
  satOrange: 0,
  satYellow: 0,
  satGreen: 0,
  satBlue: 0,
  satPurple: 0,
  lumRed: 0,
  lumOrange: 0,
  lumYellow: 0,
  lumGreen: 0,
  lumBlue: 0,
  lumPurple: 0,
  gradeShadowsHue: 0,
  gradeShadowsSat: 0,
  gradeShadowsLum: 0,
  gradeMidtonesHue: 0,
  gradeMidtonesSat: 0,
  gradeMidtonesLum: 0,
  gradeHighlightsHue: 0,
  gradeHighlightsSat: 0,
  gradeHighlightsLum: 0,
  gradeBalance: 0,
};

export const DEFAULT_CROP: CropRect = { x: 0, y: 0, width: 1, height: 1 };

/** A curve that changes nothing: a straight line from black to white. */
export const identityCurve = (): CurvePoint[] => [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
];
export const identityCurves = (): CurvesState => ({ rgb: identityCurve(), luma: identityCurve() });

export const DEFAULT_EDIT_STATE: EditState = {
  adjustments: { ...DEFAULT_ADJUSTMENTS },
  crop: { ...DEFAULT_CROP },
  rotation: 0,
  flipH: false,
  straighten: 0,
  perspectiveV: 0,
  perspectiveH: 0,
  healStrokes: [],
  curves: identityCurves(),
  overlays: [],
};

export type AdjustmentDef = {
  key: AdjustmentKey;
  label: string;
  min: number;
  max: number;
  step: number;
  group: "light" | "color" | "detail" | "effects" | "bands" | "grading";
  /** Progressive disclosure level */
  level: "basic" | "advanced";
};

/** The six colour bands of the colour mixer, in hue order. */
export const BAND_NAMES = ["Red", "Orange", "Yellow", "Green", "Blue", "Purple"] as const;
export type BandName = (typeof BAND_NAMES)[number];
export const BAND_CHANNELS = ["hue", "sat", "lum"] as const;
export type BandChannel = (typeof BAND_CHANNELS)[number];

/** The adjustment key for one slider of the colour mixer, e.g. ("sat", "Red") is "satRed". */
export const bandKey = (channel: BandChannel, band: BandName) =>
  `${channel}${band}` as AdjustmentKey;

const BAND_CHANNEL_WORD: Record<BandChannel, string> = {
  hue: "hue",
  sat: "saturation",
  lum: "luminance",
};

/** The three tonal ranges of colour grading, from dark to bright. */
export const GRADE_RANGES = ["Shadows", "Midtones", "Highlights"] as const;
export type GradeRange = (typeof GRADE_RANGES)[number];
export const GRADE_CHANNELS = ["hue", "sat", "lum"] as const;
export type GradeChannel = (typeof GRADE_CHANNELS)[number];

/** The adjustment key for one colour-grading slider, e.g. ("Shadows", "hue") is "gradeShadowsHue". */
export const gradeKey = (range: GradeRange, channel: GradeChannel) =>
  `grade${range}${channel === "hue" ? "Hue" : channel === "sat" ? "Sat" : "Lum"}` as AdjustmentKey;

const GRADE_CHANNEL_DEF: Record<GradeChannel, { word: string; min: number; max: number }> = {
  hue: { word: "hue", min: 0, max: 360 },
  sat: { word: "saturation", min: 0, max: 100 },
  lum: { word: "luminance", min: -100, max: 100 },
};

const GRADE_DEFS: AdjustmentDef[] = [
  ...GRADE_RANGES.flatMap((range) =>
    GRADE_CHANNELS.map((channel) => ({
      key: gradeKey(range, channel),
      label: `${range} ${GRADE_CHANNEL_DEF[channel].word}`,
      min: GRADE_CHANNEL_DEF[channel].min,
      max: GRADE_CHANNEL_DEF[channel].max,
      step: 1,
      group: "grading" as const,
      level: "advanced" as const,
    })),
  ),
  {
    key: "gradeBalance",
    label: "Grading balance",
    min: -100,
    max: 100,
    step: 1,
    group: "grading",
    level: "advanced",
  },
];

const BAND_DEFS: AdjustmentDef[] = BAND_NAMES.flatMap((band) =>
  BAND_CHANNELS.map((channel) => ({
    key: bandKey(channel, band),
    label: `${band} ${BAND_CHANNEL_WORD[channel]}`,
    min: -100,
    max: 100,
    step: 1,
    group: "bands" as const,
    level: "advanced" as const,
  })),
);

export const ADJUSTMENT_DEFS: AdjustmentDef[] = [
  {
    key: "exposure",
    label: "Exposure",
    min: -100,
    max: 100,
    step: 1,
    group: "light",
    level: "basic",
  },
  {
    key: "brightness",
    label: "Brightness",
    min: -100,
    max: 100,
    step: 1,
    group: "light",
    level: "basic",
  },
  {
    key: "contrast",
    label: "Contrast",
    min: -100,
    max: 100,
    step: 1,
    group: "light",
    level: "basic",
  },
  {
    key: "highlights",
    label: "Highlights",
    min: -100,
    max: 100,
    step: 1,
    group: "light",
    level: "advanced",
  },
  {
    key: "shadows",
    label: "Shadows",
    min: -100,
    max: 100,
    step: 1,
    group: "light",
    level: "advanced",
  },
  {
    key: "whites",
    label: "Whites",
    min: -100,
    max: 100,
    step: 1,
    group: "light",
    level: "advanced",
  },
  {
    key: "blacks",
    label: "Blacks",
    min: -100,
    max: 100,
    step: 1,
    group: "light",
    level: "advanced",
  },

  {
    key: "saturation",
    label: "Saturation",
    min: -100,
    max: 100,
    step: 1,
    group: "color",
    level: "basic",
  },
  {
    key: "vibrance",
    label: "Vibrance",
    min: -100,
    max: 100,
    step: 1,
    group: "color",
    level: "basic",
  },
  {
    key: "temperature",
    label: "Temperature",
    min: -100,
    max: 100,
    step: 1,
    group: "color",
    level: "basic",
  },
  { key: "tint", label: "Tint", min: -100, max: 100, step: 1, group: "color", level: "advanced" },

  {
    key: "sharpness",
    label: "Sharpness",
    min: 0,
    max: 100,
    step: 1,
    group: "detail",
    level: "basic",
  },
  {
    key: "clarity",
    label: "Clarity",
    min: -100,
    max: 100,
    step: 1,
    group: "detail",
    level: "basic",
  },
  { key: "blur", label: "Blur", min: 0, max: 100, step: 1, group: "detail", level: "advanced" },
  {
    key: "noise",
    label: "Noise reduction",
    min: 0,
    max: 100,
    step: 1,
    group: "detail",
    level: "basic",
  },
  {
    key: "colorNoise",
    label: "Colour noise",
    min: 0,
    max: 100,
    step: 1,
    group: "detail",
    level: "basic",
  },
  {
    key: "dehaze",
    label: "Dehaze",
    min: -100,
    max: 100,
    step: 1,
    group: "effects",
    level: "basic",
  },
  {
    key: "texture",
    label: "Texture",
    min: -100,
    max: 100,
    step: 1,
    group: "effects",
    level: "basic",
  },
  {
    key: "vignette",
    label: "Vignette",
    min: -100,
    max: 100,
    step: 1,
    group: "effects",
    level: "basic",
  },
  { key: "grain", label: "Grain", min: 0, max: 100, step: 1, group: "effects", level: "basic" },
  ...BAND_DEFS,
  ...GRADE_DEFS,
];

export type MaskStrokeMode = "paint" | "erase";

/**
 * x and y are relative to the SOURCE image (0–1 across its width and height) and radius is a
 * fraction of its shorter side, so masks stay attached to the picture when the crop, rotation
 * or flip change. See engine/image/maskSpace.ts.
 */
export type MaskStroke = {
  x: number;
  y: number;
  radius: number;
  softness?: number;
  mode?: MaskStrokeMode;
};

export type LocalAdjustments = {
  exposure: number;
  contrast: number;
  saturation: number;
  temperature: number;
  highlights: number;
  shadows: number;
  tint: number;
  clarity: number;
  sharpness: number;
};

export const DEFAULT_LOCAL_ADJUSTMENTS: LocalAdjustments = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  highlights: 0,
  shadows: 0,
  tint: 0,
  clarity: 0,
  sharpness: 0,
};

/**
 * The sliders a local area has, in display order. "basic" ones always show, "advanced" ones sit
 * behind "More controls", the same split as the global panels. Ranges match the global sliders
 * of the same name, and the session loader clamps saved values to them.
 */
export const LOCAL_ADJUSTMENT_DEFS: {
  key: keyof LocalAdjustments;
  label: string;
  min: number;
  max: number;
  level: "basic" | "advanced";
}[] = [
  { key: "exposure", label: "Exposure", min: -100, max: 100, level: "basic" },
  { key: "contrast", label: "Contrast", min: -100, max: 100, level: "basic" },
  { key: "saturation", label: "Saturation", min: -100, max: 100, level: "basic" },
  { key: "temperature", label: "Temperature", min: -100, max: 100, level: "basic" },
  { key: "highlights", label: "Highlights", min: -100, max: 100, level: "advanced" },
  { key: "shadows", label: "Shadows", min: -100, max: 100, level: "advanced" },
  { key: "tint", label: "Tint", min: -100, max: 100, level: "advanced" },
  { key: "clarity", label: "Clarity", min: -100, max: 100, level: "advanced" },
  { key: "sharpness", label: "Sharpness", min: 0, max: 100, level: "advanced" },
];

/**
 * A gradient mask: full effect at (x1, y1), fading in a straight line to no effect at (x2, y2),
 * and constant beyond both ends. Points are relative to the SOURCE image (0-1 across its width
 * and height, may lie outside 0-1), like brush strokes, so the gradient stays attached to the
 * picture when the crop, rotation or flip change.
 */
export type LinearMaskShape = {
  kind: "linear";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

/**
 * An elliptical mask. (cx, cy) is the centre, relative to the SOURCE image. rx and ry are the
 * half-axes as fractions of the source's shorter side (same unit as a brush radius), and
 * `angle` turns the x axis clockwise, in degrees, on the source image. `feather` (0-100) is the
 * share of the radius, measured inwards from the edge, over which the effect fades out.
 */
export type RadialMaskShape = {
  kind: "radial";
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  angle: number;
  feather: number;
};

/** Selects by the picture's own brightness (0-100) or colour, wherever that occurs. */
export type RangeMaskShape =
  | { kind: "luminance"; low: number; high: number; feather: number }
  | { kind: "color"; hue: number; width: number; feather: number };

export type MaskShape = LinearMaskShape | RadialMaskShape | RangeMaskShape;

/** Longest side, in pixels, of a bitmap mask. Keeps one at or under 1 MiB (one byte a pixel). */
export const MAX_RASTER_MASK_SIDE = 1024;

/**
 * A bitmap mask: one byte of coverage (0 = none, 255 = full) per pixel, row by row, laid over
 * the WHOLE source image (so it stays attached to the picture through crop, rotation and flip,
 * like strokes and gradients). It is far smaller than the photo and is stretched to fit, so a
 * cut-out has soft, slightly feathered edges. `key` names this content: whoever makes a mask
 * gives it a new key, and a changed key is what tells the renderer to rebuild its copy, so the
 * pixels are never compared or hashed. The data is never edited in place.
 */
export type RasterMask = {
  key: string;
  width: number;
  height: number;
  data: Uint8Array;
};

/**
 * A local-adjustment area. With no `shape` it is a brush mask built from `strokes`; with a
 * `shape` it is a gradient mask and `strokes` stays empty; with a `raster` it is a bitmap
 * mask (what a cloud job returns), `strokes` stays empty and it cannot be painted on. `invert` and `visible` are only
 * stored when they differ from the default (not inverted, visible), so older saves and
 * layers read exactly as before. A hidden layer has no effect on the preview or the export.
 * Layers render in array order, each on top of the ones before it.
 */
export type MaskLayer = {
  id: string;
  name: string;
  strokes: MaskStroke[];
  adjustments: LocalAdjustments;
  shape?: MaskShape;
  raster?: RasterMask;
  invert?: boolean;
  visible?: boolean;
  /** Only stored for a layer whose mask came from a cloud job. Absent means the user made it. */
  origin?: MaskOrigin;
  /** Set only on the copy handed to the preview, to show a range selection in red. */
  highlight?: boolean;
};

/**
 * Where a mask came from. Cloud results stay non-destructive by arriving as a mask layer (never
 * as replaced pixels), so undo, reset and the original keep working. `jobId` is the id the
 * service returned from `POST /jobs`. The mask itself is the layer's `raster`.
 */
export type MaskOrigin = { kind: "cloud"; jobId: string };

export type ImageAnalysis = {
  avgLuminance: number; // 0–255
  shadowClipPct: number; // 0–1, fraction of sampled pixels crushed to near-black
  highlightClipPct: number; // 0–1, fraction of sampled pixels blown to near-white
  contrastRange: number; // 0–255, max minus min luminance in the sample
  warmthBias: number; // -1 (cool) .. 1 (warm), based on avg R−B
};
