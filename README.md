# Pictoe

**Your image. Your intent. Your control.**

**Try it:** <https://pictoe.edtheking786.workers.dev>

Pictoe is a canvas-first image editor that gives you professional control without making you learn a professional tool first. Beginners can improve a photo in seconds. Experienced editors can reach precise, local, non-destructive controls in the same workspace.

The idea behind it is **progressive power**: complexity is revealed when you need it, never removed. The image stays the centre of attention, and the interface stays quiet.

> **Status:** active development · milestones 1–5 complete, most of 6, clone tool built (browser check pending) · type-check, lint, unit tests and production build run in CI
> **Docs:** [PRD.md](./PRD.md) (what and why) · [ROADMAP.md](./ROADMAP.md) (what's next)

---

## What Pictoe can do today

### Editing
- **14 non-destructive global adjustments**, grouped as **Light** (exposure, brightness, contrast, highlights, shadows, whites, blacks), **Color** (saturation, vibrance, temperature, tint) and **Detail** (clarity, sharpness, blur). Basic controls show first; "More controls" reveals the rest.
- **Colour mixer.** Hue, saturation and luminance for each of six colour bands (red, orange, yellow, green, blue, purple), so you can lift the greens without touching skin tones.
- **Colour grading.** A tint and a brightness shift for the shadows, the mid-tones and the highlights, plus a balance control.
- **Tone curves.** An RGB curve and a Luminance curve, each through up to 16 points you can drag or move with the arrow keys. Highlights, shadows, whites and blacks are weighted by each pixel's own brightness.
- **Crop** with aspect-ratio presets, 90° rotation and horizontal flip.
- **Local areas ("Local" tool).** Paint a region with a brush, or lay down a linear or radial gradient, then give that area its own exposure, contrast, saturation and temperature, with highlights, shadows, tint, clarity and sharpness behind "More controls". Stack as many areas as you like, and rename, duplicate, reorder, invert or hide them. The brush has adjustable size and softness, plus an eraser. Area edits are steps of the same undo history as everything else (the History panel names them) and are saved with your session.
- **Heal and Clone.** The tool opens in Heal mode: tap a spot or paint over a blemish and Pictoe finds a clean place nearby to copy from and blends the patch into its surroundings. In Clone mode you pick the source yourself and the pixels are copied as they are. Every stroke is saved as data, so a whole drag is one undo step and the strokes follow your crop, rotation and flip.
- **Presets.** Five built-in looks (Warm Film, Moody B&W, Vivid Pop, Cool Blue, Soft Portrait) plus your own, saved locally. Each preset shows a thumbnail of your photo with that look applied. A preset you save records the adjustments and the tone curves. You can export your presets to a JSON file and import them again; an import repairs or skips anything it can't read and never overwrites a preset you have.
- **Copy and paste edits.** Copy the look of one photo (every adjustment and both curves) and paste it onto another. Crop, rotation, healing and local areas stay with each photo.

### Control and safety
- **Fully non-destructive.** Your original file is never modified. Every edit is structured data applied at render and export time.
- **Undo / redo** with a **history panel** that lists every state in plain language ("Exposure +18", "Crop / rotate"). Click any entry to jump straight to it.
- **Hold to compare** with the original, plus a keyboard-accessible toggle.
- **Session restore.** Close the tab and come back: your last photo, edits and local areas return automatically. Closing an image explicitly clears the saved session.

### Intent Bar
Type what you want (*"make it warmer"*, *"add drama"*). Pictoe **proposes** a specific adjustment and previews it live. You can apply it or dismiss it; nothing is ever applied silently.

- Suggestions are **image-aware**. A local analysis of the photo (brightness, clipping, colour cast) means "brighten" does more on a dark photo than a bright one.
- On an unedited photo that is clearly too dark or too bright, Pictoe offers a fix **without you typing anything**.
- Requests that need a cloud engine (object removal, sky replacement, generative expansion, subject isolation) are **recognised and clearly labelled as unavailable**. Pictoe does not pretend to do them.

### Export
JPG, PNG or WebP (you can open AVIF and TIFF photos too, and HEIC in Safari). For JPG and WebP, choose High / Medium / Small or set a custom 1–100% quality. Choose the size too: the original, 75%, 50% or 25%, or a custom longest side in pixels (or a percent), with a live readout of the exact size that will be saved. Pictoe never enlarges a photo. Local areas are included in the exported image. Safari can't save WebP from a canvas, so Pictoe detects that and disables the WebP option there, and a saved file always has the extension of its real format.

- **File name.** A template such as `{name}-{size}` (also `{date}`, `{time}`, `{width}`, `{height}`, `{format}`), with a live preview; the extension always comes from the real format. Unsafe characters are replaced, and the size tokens use the size actually saved.
- **Photo info (opt-in).** Exports carry no metadata by default, which keeps your location private. Tick **Keep photo info** to carry over camera, lens, exposure, date, artist and copyright from the original, for JPG, PNG and WebP, from a JPEG, PNG or WebP photo. **Location is a separate switch, off by default**, and shown only if the photo has one. Only a fixed list of fields is ever copied, so things like serial numbers, owner names, captions and the embedded thumbnail are never included.
- **Colour.** Pictoe edits and exports in sRGB. A JPG carries an sRGB profile and a PNG the sRGB tag, so no program has to guess. If a photo came in with a wider profile (Display P3, Adobe RGB and so on), the Export panel says so: the browser converts it to sRGB when the photo opens, which brings its most saturated colours into range.

---

## Privacy

Everything above runs **in your browser**. Your images are never uploaded and there are no accounts. The only outside request the app makes is loading the Inter font from Google Fonts. Presets and your saved session live in your browser's IndexedDB.

When cloud features are added (see below), they will be **opt-in per operation**, with an explicit consent step before any image leaves your device.

---

## Getting started

You need Node.js and npm.

```sh
git clone https://github.com/edtheninja/Pictoe.git
cd Pictoe
npm install
npm run dev
```

Then open <http://localhost:8080>.

| Script | What it does |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run build` | Production build (targets Cloudflare via the Nitro `cloudflare-module` preset) |
| `npm run preview` | Preview the production build |
| `npm run typecheck` | Type-check without building |
| `npm run api:types` | Regenerate `src/api/schema.d.ts` from `backend/openapi.json` (after the Rust API changes: `cd backend && cargo run --example openapi > openapi.json` first) |
| `npm test` | Run the unit tests (Vitest) |
| `npm run e2e` | Run the end-to-end tests in Chromium (first time: `npx playwright install chromium`) |
| `npm run e2e:devices` | Run the device tests on WebKit (Safari's engine), an iPhone profile and a Pixel profile (first time: `npx playwright install webkit chromium`) |
| `npm run test:watch` | Re-run tests as you edit |
| `npm run lint` | Run ESLint |
| `npm run format` | Run Prettier |

---

## How it works

```
UI components
     ↓
EditorContext   reducer: edit state · history · local areas · viewport · session
     ↓
Engine          pure TypeScript, no React
  ├─ image/load.ts      decode and validate
  ├─ image/render.ts    one pipeline for preview AND export
  ├─ image/analyze.ts   client-side image statistics
  └─ storage/           IndexedDB: session, presets
```

**Rendering order:** crop/rotate/flip + CSS-filter adjustments → tone layers → per-colour saturation → sharpen → local areas, each stacked on everything before it.

**Design rules**
- The original image is immutable.
- The preview and the export use the same pipeline, so what you see is what you get. The preview is downscaled to what the screen can show; export uses full resolution unless you choose a smaller size.
- Local areas are stored as **resolution-independent brush strokes**, so a mask painted on a small preview lines up exactly at export size. They are stored relative to the original image, so they stay on the same part of the picture when you crop, rotate or flip.
- No image-processing logic lives in UI components.

**Stack:** React 19 · TypeScript · Vite 8 · TanStack Router / Start · Tailwind CSS 4 · Radix UI · lucide-react · React Query · Zod

### Project structure
```
src/
├── components/
│   ├── canvas/      Canvas, CanvasControls, CropOverlay, MaskOverlay, HealOverlay
│   ├── controls/    AdjustmentSlider
│   ├── editor/      Editor, EditorHeader, HistoryPanel, AdjustmentPanel,
│   │                BeforeAfter, ExportControl, ImportScreen, ToolDock
│   └── ui/          Radix / shadcn-style primitives
├── engine/
│   ├── image/       load, render, analyze, cloneStamp, healedSource
│   └── storage/     session, presets (IndexedDB)
├── features/
│   ├── adjustments/ AdjustmentGroup
│   ├── crop/        CropTool
│   ├── heal/        HealPanel
│   ├── intent/      IntentBar, parseIntent
│   ├── masks/       MaskPanel
│   └── presets/     PresetsPanel, builtinPresets
├── hooks/           keyboard shortcuts, responsive helpers
├── state/editor/    EditorContext (React wiring, session), editorReducer (history, local areas, clone strokes)
├── types/editor.ts  shared types and defaults
└── routes/          TanStack Router routes
```

---

## Hosting

The build targets Cloudflare Workers. In the Cloudflare dashboard, connect this repository under
Workers & Pages, name it `pictoe`, use `bun run build` as the build command and
`npx wrangler deploy` as the deploy command. Photos saved on one address don't appear on another,
because browser storage belongs to the address. The Rust backend is not part of this deployment.

## Known limitations

Being upfront about what isn't finished:

- **Some tools are pointer-only.** Local-area (mask) painting and the clone tool need a mouse, pen or finger; they have no keyboard alternative yet. Everything else is keyboard-operable: the adjustment sliders, the tool dock, crop (focus the selection, arrow keys move it, Alt/Option + arrows resize it, Shift for bigger steps), undo and redo. Automated checks (axe, WCAG 2.2 A/AA) pass on every screen and tool at desktop and phone sizes, but that catches only part of what matters: it has not been tried with a screen reader (VoiceOver, NVDA) or at 200 % zoom.
- **Heal and Clone are tested in browsers, not yet on real hardware.** Their strokes are stored as non-destructive data, the pixel maths, undo and crop/rotate/flip handling are unit-tested, and the end-to-end tests run in Chromium and (for Heal) on WebKit with iPhone and Pixel profiles. Not yet tried on a real phone or on real photos. AI-assisted heal needs the cloud engine (M11).
- **Automated tests cover a lot, but not every browser.** About a thousand Vitest unit tests cover the editing engine, history, presets, the export, photo-info and colour-profile code (with real JPEG, PNG, WebP and ICC files as fixtures) and more. Playwright end-to-end tests (`e2e/`) drive the real app in Chromium across the main flows, including export, presets, copy and paste, photo info and colour, plus accessibility scans. Safari and Firefox, real touch devices and screen readers are mostly not covered yet.
- **Safari and iOS use a slower fallback.** Those browsers ship the canvas `filter` API switched off, so Pictoe detects that and applies exposure, contrast, saturation, blur and sharpening with pixel maths instead. It is unit-tested against the CSS filter formulas but **has not been tried on a real Safari or iPhone yet**. Blur is an approximation, and large photos will be slower there.
- **Export renders on the main thread.** The preview renders in a Web Worker (with automatic fallback to the main thread), but exporting a very large photo can still make the page unresponsive for a moment.
- **Touch gestures are new.** Pinch-to-zoom and two-finger pan work in every tool. The gesture maths is unit-tested, but it has **not been tried on a real touch device yet**. Painting local areas is pointer-only, with no keyboard alternative.
- **One image at a time.** Session restore holds a single photo.
- **Colour is sRGB only.** Photos in a wider profile are converted to sRGB (the Export panel says so), and there is no wide-gamut editing or export. Photo info carries EXIF only: XMP and IPTC aren't carried.

---

## Future scope

The full plan, with effort and dependencies, is in [ROADMAP.md](./ROADMAP.md). The headline items:

| Stage | Focus |
|---|---|
| **Stabilise** | Mostly done: docs refreshed, first tests added, masks cached, masks now follow crop/rotation/flip. Remaining: confirming the recent mask, Safari and touch work on real devices |
| **M7 · Quality & reach** | Test suite and CI, cross-browser verification, pinch-zoom and touch gestures, move pixel work off the main thread, accessibility pass |
| **M8 · Local editing depth** | Done: gradient and radial masks, mask management (rename, duplicate, reorder, invert), more per-area controls, full HSL, curves, colour grading, accurate tonal controls |
| **M9 · Heal** | Clone-stamp and local spot-heal (automatic source, blended into the surroundings) built and unit-tested, stored as non-destructive strokes. Tested on Chromium, WebKit and iPhone and Pixel profiles; still to do on a real device: a phone, and Heal on real photos. Content-aware fill comes with the cloud engine (M11) |
| **M10 · Workflow & export** | Done: resolution scaling, file name template, photo info (EXIF) and colour profile handling, copy and paste edits, preset import/export with curves. To do: preset thumbnails, one undo timeline including local areas, batch apply and export, a multi-image library |
| **M11 · Cloud AI** | Object removal, generative expansion, sky and background replacement, subject isolation, AI-assisted heal, LLM-backed intent. All **suggest → preview → approve** |
| **M12 · Ship** | Hosting, PWA/offline, privacy-friendly analytics, docs site |

### Planned Rust backend
Local editing will always work without a network. For the features that can't run in a browser (M11), the plan is an **optional Rust service** (axum + tokio) that acts as a gateway to AI providers: keys stay server-side, jobs are cancellable, images are processed briefly and deleted, and nothing is stored or logged. A first spike (**B0**) now lives in [`backend/`](./backend): a job API with strict validation, a CORS allowlist, size limits, real cancellation and graceful shutdown, covered by 28 tests. It contains no AI yet. Its API contract is generated from the Rust types into `backend/openapi.json`, and the editor's TypeScript types are generated from that (`npm run api:types`), so the two sides cannot drift apart unnoticed. After the spike, Rust was chosen for the gateway (the decision and its trade-offs are in [ROADMAP.md](./ROADMAP.md); the spike is described in [`backend/README.md`](./backend/README.md)). Rust may also be used in the browser, compiled to WebAssembly, if profiling shows the pixel loops are the bottleneck.

### Not planned
Social feeds, profiles, community, a template marketplace, collaboration, cloud galleries, an AI *chat* assistant, generative image creation from scratch, a full RAW pipeline, and native mobile apps.

> **Rule for every feature:** does it help the user reach their intended result with less friction while keeping them in control? If not, it doesn't ship.

---

## Contributing

The project is in early development. Before a larger change, read [PRD.md](./PRD.md) and [ROADMAP.md](./ROADMAP.md). Run `npm run typecheck`, `npm test`, `npm run lint` and `npm run build` before pushing; CI runs the same four, plus the end-to-end tests.

## Licence

All rights reserved. See [LICENSE](LICENSE).

---

*Originally scaffolded with [Lovable](https://lovable.dev); developed locally since.*
