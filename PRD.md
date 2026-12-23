# Pictoe | Product requirements for competitive photo editing

**Version 1.0 · 23 December 2026 · Proposed for review**

**Product decision** — Make Pictoe the browser editor where someone can see a change on their own photo, understand how it was made, and carry it across a set without losing individual edits.

The next release should prove this on three jobs — finishing one difficult photo, comparing two interpretations, and delivering a consistent set of ten. Keep each job available locally without an account. Optional cloud tools follow once the local workflow meets its release criteria.

## 1. Scope and evidence

The [Pictoe README](https://github.com/edtheninja/Pictoe#readme) describes a local editor with global adjustments, curves, HSL, grading, editable masks, clone and heal strokes, presets, copy/paste, single-photo restore, worker previews and sRGB export. It lists unified history, preset thumbnails, multiple photos and batch output as unfinished. It identifies real-device testing and main-thread export as risks. A Rust job service prototype exists. It provides infrastructure, not working AI edits.

This baseline comes from published documentation. The comparison below uses official product documentation, not measured head-to-head results. Before implementation, record the actual branch, commit, test counts and supported formats. Reconcile each requirement with existing behavior. Preserve working features and extend existing controls. All thresholds below are proposed targets.

### Who this serves

| User | Job | Evidence of success |
| --- | --- | --- |
| Occasional phone photographer | Brighten a backlit face while keeping the sky intact | Can select an area, judge the change and save without knowing the term mask |
| Enthusiast | Compare two grades and refine one precisely | Can switch versions at the same zoom, inspect changes and recover either version |
| Creator delivering a set | Give ten photos a consistent look and export at a chosen size | Can reuse colour edits without copying an unrelated crop or repair |

### Boundaries

Protect the original. Keep the photo visible while editing. Every automated proposal follows **suggest → preview → approve**. Users can always choose manual controls. Opening a photo must never initiate a cloud job.

This release excludes a social feed, template marketplace, general-purpose canvas, chat assistant, cloud gallery, full RAW development and wide-gamut output. Describe the sRGB boundary in the product. Limit competitive claims to tested tasks.

## 2. Competitive analysis and decisions

Each product name links to the official source for the observed behavior. The last two columns are Pictoe design decisions.

| Reference | Documented interaction | What Pictoe should adopt | Trade-off or limit |
| --- | --- | --- | --- |
| [Lightroom Quick Actions](https://helpx.adobe.com/in/lightroom/mobile/apply-quick-actions/edit-subject-sky-and-background-with-quick-actions.html) | Target subject, sky or background directly | Start with the area the user wants to change, then expose relevant adjustments | Offer brush and gradients immediately. Only label automatic selection when detection works |
| [Lightroom Classic](https://helpx.adobe.com/lightroom-classic/desktop/process-and-develop-photos/masking.html) | AI masks can be applied across images | Distinguish reusable adjustments from selections tied to a particular frame | Exclude spatial edits from routine batch transfer until independently validated |
| [Capture One](https://support.captureone.com/hc/en-us/articles/22188770298269-Match-Look-Tool) | Reference matching uses existing editable controls | Show the source look beside the target and expose changed values | Begin with explicit settings transfer. True image-based matching needs a separate quality study |
| [Snapseed](https://support.google.com/snapseed/answer/6155543/stacks) | Reopen earlier tools and transfer edits | Give meaningful names to edits and allow direct refinement | Keep undo chronological. Show currently active edits separately |
| [darktable](https://docs.darktable.org/usermanual/4.0/en/module-reference/utility-modules/darkroom/snapshots/) | Compare snapshots against different processing stages | Compare saved versions with a movable divider and linked zoom | A saved version survives undo and subsequent work |
| [Photopea](https://www.photopea.com/) | Browser editing with on-device file processing | Make the local processing boundary visible and testable | Keep photo adjustments central instead of exposing a document editor by default |
| [Affinity](https://www.affinity.studio/photo-editing-software) | Non-destructive editing and precision tools | Make the mask, visibility and effect of each area inspectable | Reuse Pictoe's area model before adding general-purpose layers |
| [Luminar Neo](https://support.skylum.com/editing-tools/essential-tools/enhance-ai) | One strength slider can affect multiple adjustments | Provide a strength slider with an expandable list of actual changes | Never hide clipping or silently reset manual settings |
| [Google Photos](https://support.google.com/photos/thread/407194543?hl=en) | Describe an intended result in ordinary language | Offer short actions such as “Open shadows” using the current selection | A small deterministic action set works without language inference |
| [Canva](https://www.canva.com/en_gb/help/using-magic-edit/) | Select a region and request a change | Carry the selected area into a repair preview | Keep local healing separate from generated replacements |
| [Pixlr Express](https://pixlr.com/tools/photo-editor/) | Direct browser entry to common edits and effects | Put frequently used actions within reach after opening an image | Avoid a second quick editor with incompatible state |

### What should feel different

Take a backlit portrait. The user paints over the face and chooses **Open shadows**. Pictoe previews the result inside that area, shows the mask edge and offers a strength slider. Expanding **Changes** reveals the exact adjustments. The user lowers the strength, commits once and saves a version called “Natural”. They try a warmer grade and compare both at eye level. When they reuse the grade on another photo, the painted face stays behind.

This single flow joins the discoverability of quick actions, the precision of manual tools and the safety of reversible editing. The whole flow must work without an AI service.

## 3. Workspace and interaction design

- **Desktop** — Keep the photo central. Put Open, Undo, Redo, Compare and Export in a stable top bar. Group tools under Adjust, Areas, Repair, Crop and Looks. Use one contextual inspector. Show the filmstrip only for multiple photos.
- **Phone** — Use the same tool names in a bottom toolbar. A collapsible sheet holds the current controls. Keep the active area visible above it. Preserve zoom, selection and draft values when the sheet moves.
- **Expert access** — Keep curves, HSL, grading and mask settings directly accessible. Remember the last expanded group. Keyboard shortcuts must yield to text and numeric inputs.
- **State feedback** — Distinguish draft, applied, saved locally and exported. Show a clear warning if local persistence fails. A temporary preview must never appear as a saved edit.
- **Empty and error states** — Offer file picker and drag-and-drop. For unreadable files, identify the failed file and keep other photos open. Never replace unsaved work on a failed import.

## 4. Release requirements

P0 blocks the single-photo release. P1 blocks the set-editing release. P2 requires separate validation. Milestone labels below are proposed subdivisions of the existing roadmap.

### M7 verification and M10.1 — Reliable editing · P0

| ID | Requirement | Acceptance test |
| --- | --- | --- |
| R01 | One undo timeline per photo covers global edits, crop, rotation, flip, masks, repairs and presets | Perform one of each. Undo to original, redo to final and compare rendered fixtures. One drag or stroke creates one entry. Cancel creates none |
| R02 | Separate active edits from action history | Selecting an existing area opens its current controls. Hiding it changes only that area. Changing a setting after undo clears redo and preserves named versions |
| R03 | Protect existing sessions | Load a previous single-photo session with masks and repairs. Migrate without changing the result. Simulate failed migration and preserve the recoverable original |
| R04 | Make touch and keyboard interactions predictable | A second pointer during painting cancels the unfinished stroke before navigation. Two-finger pan leaves no marks. Keyboard users can create, move and resize a gradient, adjust values, compare and export |
| R05 | Keep large exports responsive | Prefer a worker where supported. Provide progress, cancellation and a tested fallback. Cancelling leaves no corrupt output and preserves edits |
| R06 | Verify preview fidelity | Compare preview and downsampled lossless export at matched size and colour space. Test masks after transforms, healed edges and the Safari filter fallback. Document tolerances by operation before sign-off |

### M10.2 — Looks, guided edits and comparison · P0

| ID | Requirement | Acceptance test |
| --- | --- | --- |
| R07 | Render preset thumbnails from the current photo | Changing photos invalidates stale thumbnails. Hover or tap previews without changing history. Cancel restores the exact starting state |
| R08 | Provide three local actions — Open shadows, Soften highlights and Add warmth | Use existing supported parameters. Show target, before/after values and strength. Zero matches the starting state, 100 matches the suggested result. Apply commits one editable change |
| R09 | Respect the selected area | Show Whole photo or the area name before preview. Disable unsupported local actions with an explanation. Outside a hard-edged mask the action leaves pixels unchanged |
| R10 | Compare original, current and named versions | Save two independent versions, reload, compare at synchronized zoom and restore one as a new undoable step. For different crops use fit-to-frame side-by-side with a visible framing warning |
| R11 | Protect manual work | Compute each preview from the same starting state. Repeated strength changes must not compound. If the underlying edit changes, invalidate the preview and offer to recompute |

**Implementation constraint** — Interpolate supported numeric settings in their defined ranges. Keep curves, masks, crop and repairs out of strength blending until their behavior is specified. For mixed presets, identify fixed components or disable strength. Never imply that a zero-strength preview restores the photo when it does not.

### M10.3 — Sets and delivery · P1

| ID | Requirement | Acceptance test |
| --- | --- | --- |
| R12 | Local multi-photo workspace with independent state | Open ten images, switch rapidly, reload and verify edits, versions and active photo. Show storage usage and recovery options when quota is low |
| R13 | Selective copy and paste | Default to global tone and colour. Show precisely which groups will be replaced. Crop, masks and repair strokes remain excluded by default. Preserve unselected settings |
| R14 | Preview a batch before applying | Show target thumbnails and selected count. Allow exclusions. Apply to nine targets in one operation. Batch undo restores each prior state. Warn before overwriting later individual changes |
| R15 | Queue exports with shared settings | Reuse existing size, format and filename controls. Show resolved names, prevent collisions, report each outcome and retry only failed items. Cancelling stops pending jobs and preserves completed files |
| R16 | Make metadata choices explicit | Show output dimensions, sRGB conversion and supported EXIF behavior. Default to removing location data. Verify exported bytes with and without metadata using tagged test files |

### M11 — Optional intelligence · P2

1. Evaluate automatic subject selection against manual masks on hair, glass, foliage, low contrast and varied skin tones. Return an editable mask. Keep manual refinement available.
2. Evaluate reference matching separately from copying settings. Show the source, resulting controls and any clipped channels. Require blind review against manual grading before promotion.
3. For cloud repair, show the provider, data sent and retention terms **before transmission**. Send the minimum required image region where supported. Require explicit consent, progress, cancellation and a discard path. Verify deletion and logging behavior before making privacy promises.
4. Attach approved results as reversible edits. A stale result must never overwrite a newer photo state. Network failure leaves the local workflow usable.

### M12 — Distribution

Validate installation, offline reopening after first load, cache upgrades and session recovery. Ship help covering local storage limits, supported formats, metadata, colour conversion and cloud boundaries. Keep analytics opt-in and exclude photos, filenames, EXIF and edit text.

## 5. Engineering safeguards

- Use one canonical edit state per photo. Store compact reversible operations and periodic checkpoints. Avoid copying full-resolution pixels on every gesture. Define history limits visibly and retain named versions separately.
- Key asynchronous previews by photo, edit revision and render parameters. Drop stale results. Use the same operation order in thumbnail, preview and export paths.
- Decode full-resolution assets on demand. Start with one active export and bounded thumbnail caching. Reduce preview resolution under memory pressure before reducing output quality.
- Version the local storage schema. Test migration, interrupted writes, missing source assets and denied storage. Provide a clear way to remove a local project without modifying source files.
- Preserve existing React, TypeScript, Canvas and worker paths unless profiling justifies a change. The Rust gateway stays optional. No framework rewrite is required by this PRD.

## 6. How to establish competitive parity

### Controlled comparison

Recruit 12 participants for a directional study, split evenly between occasional editors and experienced photographers. Use rights-cleared photos, equivalent task variants, randomized tool order and the same device for each paired task. Give equal onboarding time. Record app version, platform, subscription tier, network conditions and whether a task requires upload. Compare only supported workflows. Report unavailable features separately.

| Task | Reference editors | Pass condition for the task |
| --- | --- | --- |
| Recover a backlit portrait | Lightroom, Snapseed | Face improves without obvious halos or loss of sky detail |
| Produce and compare two grades | Lightroom, darktable | Both versions remain recoverable after choosing one |
| Remove a small blemish | Lightroom, Photopea | No obvious seam or repeated texture at 100% |
| Apply a look across ten images | Lightroom Classic, Capture One | Consistent colour, preserved individual crops and repairs, ten correctly named outputs |
| Finish a phone edit | Snapseed, Lightroom mobile | Pinch, refine and export without accidental strokes or lost work |

**Proposed decision rule** — For each task, at least 10 of 12 users must complete it unaided. Median completion time among paired successful attempts should be within 20% of the faster reference. Report failures and timeouts separately. Three reviewers score anonymized output from 1 to 5 for fidelity, visible artifacts and intended result. Pictoe's median must be within 0.5 points of the higher-rated reference on each dimension. Publish raw counts and limitations. This pilot guides product decisions and cannot establish market-wide superiority.

### Technical release gates

| Measure | Proposed target | Verification |
| --- | --- | --- |
| Interactive preview | p95 input-to-visible-update ≤100 ms desktop and ≤150 ms phone | 12 MP source, 2,048 px preview long edge, five masks, 100 slider events per device |
| First useful preview | ≤2 seconds desktop and ≤4 seconds phone at p95 | 20 cold opens of a local 12 MP JPEG per device, excluding picker time |
| Data integrity | Zero lost edits, cross-photo leaks or corrupted originals | Automated undo, migration, cancellation and reload tests plus interrupted writes |
| Privacy | Zero image or metadata uploads during local jobs | Inspect network requests through import, edit, restore and export |
| Accessibility | No blocking keyboard or screen-reader issues in primary flows | Manual keyboard, VoiceOver and NVDA checks plus automated scans. Provide numeric alternatives for precision controls |
| Batch reliability | Ten 12 MP images exported with correct names and dimensions | Repeat three times per supported desktop browser. Inject one failure and verify retry isolation |

Record exact hardware and browser builds before collecting baselines. Cover desktop Chromium, Firefox and Safari, a physical iPhone with Safari and a physical Android phone with Chrome. Include a 24 MP stress case, EXIF rotation, wide-profile input, low storage and offline use. Browser emulation supplements physical tests. Track freehand painting accessibility separately and disclose remaining limitations.

## 7. Rollout and decision ownership

| Order | Deliverable | Exit decision |
| --- | --- | --- |
| 1 | Engineering verifies current behavior and captures baseline timings | Confirm gaps, migration fixtures and supported devices |
| 2 | Design prototypes the backlit portrait flow on desktop and phone | Users can identify the target, compare, cancel and refine without coaching |
| 3 | Engineering and QA deliver R01–R11 | Single-photo gates pass, with no unresolved data-loss or privacy issue |
| 4 | Engineering and QA deliver R12–R16 | Batch recovery, metadata and ten-photo benchmark pass |
| 5 | Product reviews the comparative study | Publish task-specific results, prioritize observed gaps and decide whether M11 adds enough value |

**First implementation slice** — Open an existing session, adjust exposure, paint one area, heal one spot, undo and redo all three, then reload. Add regression fixtures before changing the interface. This establishes the recovery behavior required by previews, versions and batch edits.
