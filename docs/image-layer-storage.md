# Image layer: how it is stored

Status: **decisions accepted as recommended, and built (1 Jan 2027).** Follows `layers-design.md` (one logo or sticker per
photo).

## The problem

Text is a few hundred bytes and lives inside `EditState`. A picture can be megabytes. Undo keeps
up to 100 copies of the edit, autosave rewrites the photo's record after each change, and the
render Worker is sent the edit on each render. The picture's bytes must not travel that way.

## Proposal

- `EditState` holds only the layer: an `assetId`, position, size, angle, opacity and blend mode.
- The bytes are stored once, under `asset:<photoId>:<assetId>`, in the same IndexedDB store.
- The Worker is sent the picture once per `assetId` and keeps it, as it does with the photo.
- Save version 3. An old copy of the app can tell the save is newer.

## When the bytes are deleted

- With the photo, like its thumbnail and versions.
- Otherwise only when a photo is opened, and only if neither its current edit nor any saved
  Version names the asset. Undo history is not saved between visits, so nothing else can.
  Deleting at the moment a layer is removed would break Undo.

## When something goes wrong

- **Storage full:** the layer still works in this visit, and the existing "not saved" note shows.
- **Bytes missing on load:** the photo opens without the picture, says so, and keeps the layer so
  it can be replaced or removed.

## Decisions

| # | Decision | Recommendation | Why |
| --- | --- | --- | --- |
| S1 | Accepted files | **PNG, JPG, WebP** | PNG and WebP carry transparency. SVG needs separate safety work |
| S2 | Size kept | **Longest side at most 2048 px, saved as PNG** | Enough for a logo, bounded storage, transparency kept |
| S3 | Reuse across photos | **No, one copy per photo** | Removing a photo stays simple. A saved watermark belongs with Batch |
| S4 | Copy/paste and Batch | **The picture does not travel** | Same rule as text |

## Tests (must pass in CI)

- Unit tests for the cleanup rule, the save schema and a missing asset.
- Browser tests build their own pictures, wait for a visible result rather than a fixed time,
  and run with 2 workers and `CI=1` before a patch is handed over.
