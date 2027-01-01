# Layers, text and blend modes: design

Status: **decisions accepted as recommended (31 Dec 2026). Slice 1 built:** model and renderer,
no interface yet. Slice 2 (the Text tool) built 1 Jan 2027.

## 1. What exists today (checked against the code)

- **Render order** (`render.ts`): heal, then crop/rotate/flip with the basic filters, tone, colour
  and curves, noise reduction, sharpening, local areas, perspective, and last the effects
  (dehaze, texture, vignette, grain).
- **One edit description.** `EditState` is what undo history, saved photos, Versions, the render
  Worker and export all carry. `normalizeEdit` validates it on the way back in.
- **Local areas** (`MaskLayer`) change the photo's own pixels inside a mask. They are not content
  placed on top, and they are kept separately from `EditState`.
- **Copy and paste, and Batch,** carry only adjustments and curves.
- **Scope limit:** the PRD excludes a general-purpose canvas.

## 2. Decisions needed from you

"Go with the recommendations" is a complete reply.

| # | Decision | Recommendation | Why |
| --- | --- | --- | --- |
| L1 | What a layer can be | **Text first, then one image (logo or sticker).** No shapes, groups or painting | Covers captions and watermarks without becoming a design tool |
| L2 | Where layers sit in the render | **Last, above all effects** | Vignette, grain and perspective shouldn't bend or dim lettering |
| L3 | What positions are measured against | **The finished, cropped picture** | A caption in a corner should stay in the corner when you re-crop |
| L4 | How many | **10 per photo** | Enough for the use, and keeps rendering predictable |
| L5 | Fonts | **Three system families: sans, serif, mono** | No downloads or licences. Letter shapes differ slightly between devices |
| L6 | Blend modes | **Normal, Multiply, Screen, Overlay, Soft light**, on these layers only | The canvas does these natively. Local areas stay as they are |
| L7 | Copy/paste and Batch | **Layers don't travel** in this version | Same rule as local areas today. Batch watermarking is a good follow-up |

## 3. Data model

```ts
type OverlayBase = {
  id: string;
  x: number; // centre, 0 to 1 of the finished frame
  y: number;
  angle: number; // degrees clockwise
  opacity: number; // 0 to 100
  blend: "normal" | "multiply" | "screen" | "overlay" | "soft-light";
  visible?: boolean; // stored only when false
};

type TextOverlay = OverlayBase & {
  kind: "text";
  text: string; // up to 200 characters, may contain line breaks
  font: "sans" | "serif" | "mono";
  size: number; // fraction of the frame's shorter side
  color: string; // #rrggbb
  bold: boolean;
  align: "left" | "center" | "right";
  shadow: boolean; // keeps text readable on busy pictures
};

// in EditState
overlays: TextOverlay[];
```

Putting `overlays` inside `EditState` means undo, saving, Versions, the Worker and export get it
without a second path. It needs validation in `normalizeEdit` and a schema version of 2, so an
older copy of the app can tell the save is newer.

Sizes are relative, so the preview and a full-size export match.

## 4. Interface

- A **Text** tool in the dock. "Add text" places a layer in the middle, ready to type.
- Drag on the photo to move. Sliders for size, rotation and opacity, so nothing needs a gesture.
- A layer list with show/hide, move up, move down and delete.
- Arrow keys move the selected layer, with Shift for larger steps.
- "Hold to compare with original" hides layers.

## 5. Slices

Each leaves the app working.

1. **Model and renderer:** types, validation, drawing with blend and opacity, tests. No interface.
2. **Text tool:** add, edit, move, list, history labels, phone layout, browser tests.
3. **Image layer:** logo or sticker, after its own short note on storage, because the picture's
   bytes must be saved with the photo and counted against the library's storage.
4. **Later, if wanted:** bundled fonts, watermarking in Batch.

## 6. Risks

- **Text in the render Worker** must look the same as on the main thread. Test both paths.
- **Safari** has no `ctx.filter`, so the shadow must use canvas shadow properties. Check on a
  real iPhone.
- **Large exports** draw text at full size, so measure line widths at the output size.
