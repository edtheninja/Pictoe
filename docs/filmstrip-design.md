# Multi-image library / filmstrip: design

Status: **all four slices built (16 Dec 2026).** Roadmap: M10, FR-81 in the PRD.

This document says what the filmstrip is, how it fits the code that exists today, and how to build it
in slices that each leave the app working. Section 2 lists the decisions I need from you, each with the
answer I recommend, so "go with the recommendations" is a complete reply.

## 1. What exists today (checked against the code)

- **One photo, one saved record.** `src/engine/storage/session.ts` keeps a single IndexedDB record
  under the key `current`: the photo (as a Blob, or as bytes where a browser can't store a Blob), its
  name and type, the edit, the local areas and a schema version. Every change rewrites it after an
  800 ms pause.
- **One photo in the editor.** The editor's state (`editorReducer.ts`) holds one `source`, one `edit`,
  one undo history (`past`/`future`), the local areas, the open tool and so on.
- **Undo history is not saved.** A reload restores the photo, the edit and the areas, with an empty
  history (`restoreSession`).
- **The Pictoe button is a destructive "back".** In the header it is named "Return to import screen"
  and calls `closeImage`, which resets the editor and **deletes the saved session**, with no
  confirmation. One test (`e2e/copypaste.spec.ts`) uses it.
- **One decoded photo in memory.** The page holds one `<img>` element for the photo and the render
  Worker holds one decoded bitmap of it (`renderClient.useSource`). The renderer's per-photo caches
  (for example the healed copy, `healedSource`) are keyed by that element, so a different photo gets
  fresh ones.
- **Small edited previews already exist.** The Presets tool renders each preset on a small copy of the
  photo with the real pipeline (`PresetThumbnail.tsx`), which is what the filmstrip's thumbnails need.
- **Things that already live above the photo and survive switching:** the copied look (copy and paste
  edits) and the user's presets.

## 2. Decisions needed from you

Each has a recommendation. If you agree with all of them, say so and I'll start slice 1.

| #   | Decision                             | Recommendation                                                                                                                                                                                                                 | Why                                                                                                                                |
| --- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| D1  | How many photos in the library       | **50**, with a warning when the stored photos get large (about 400 MB) or the browser says storage is nearly full                                                                                                              | Matches the batch limit. Photos are stored in the browser, so there has to be a ceiling, and it should be said out loud            |
| D2  | What the header's Pictoe button does | With **one** photo it stays as it is today. With **several** it becomes "Close this photo": it removes the current photo (asking first if it has edits) and opens its neighbour, and the last one returns to the import screen | Today's button deletes everything with no question asked. With a library that would be a trap                                      |
| D3  | Do thumbnails show the edits         | **Yes**, rendered small with the real pipeline and refreshed when you leave a photo                                                                                                                                            | A strip of unedited originals can't tell you which photos you've worked on                                                         |
| D4  | Undo history per photo               | **Kept while the tab is open, not saved across reloads** (same as today)                                                                                                                                                       | Saving history is a separate, larger piece of work, and nobody has asked for it                                                    |
| D5  | Drag to reorder                      | **Slice 4**, not v1                                                                                                                                                                                                            | The strip is useful without it                                                                                                     |
| D6  | Phone layout                         | **A "Photos (3)" button in the header that opens a sheet with a thumbnail grid**, not a strip                                                                                                                                  | The phone layout already stacks a header, the canvas, the tool controls and the tool dock. Another row would take the photo's room |
| D7  | Keyboard                             | **Arrow keys move between photos while the strip has focus; no global shortcut yet**                                                                                                                                           | `[` and `]` are expected for brush size, and Alt+arrows is "back" in some browsers                                                 |
| D8  | Batch export from the library        | **Out of scope here**, noted as a follow-up: "apply each photo's own edits"                                                                                                                                                    | Worth doing, but it is its own feature                                                                                             |

## 3. Goals and non-goals

Goals

1. Open several photos, edit each, switch between them without losing anything, and find them all
   again after a reload.
2. With **one** photo the app looks and behaves exactly as it does now (no strip, no new chrome).
3. Memory stays what it is today: one decoded photo at a time.
4. A storage problem never interrupts editing, and is never silent.

Non-goals (this feature): saved undo history, syncing between devices, tags or search, comparing two
photos side by side, batch from the library, anything in the cloud tier.

## 4. Architecture

### 4.1 Choice: a library layer above the editor, not many editors

The editor's reducer, tools, render pipeline and Worker all assume **one active photo**. Rewriting them
to hold many would touch most of the app. Instead:

- A new **library** (a small reducer, `src/state/library/`) holds the list of photos and which one is
  active.
- The existing editor state keeps meaning "the active photo". Switching **saves the outgoing photo's
  working state into its library entry and loads the incoming one into the editor**, using the same
  `restoreSession` path that a reload uses today.

So almost nothing the editor does changes. The risk moves to the switch itself, which is small and
testable (section 4.3).

Rejected: one `EditorProvider` per photo (keeps all photos decoded and rendering, multiplying memory
and Workers), and a rewrite of the editor state as a map of documents (large, and every tool would
have to change).

### 4.2 Data model

```ts
type LibraryPhoto = {
  id: string; // random, stable
  name: string;
  type: string; // MIME type
  blob: Blob; // the original, as imported
  // The working state, filled in when the photo is left or saved:
  edit: EditState;
  maskLayers: MaskLayer[];
  past: Snapshot[]; // undo history: memory only (D4)
  future: Snapshot[];
  thumbnail: Blob | null; // small JPEG of the edited photo (D3)
  edited: boolean; // edit differs from the default, or it has areas
};

type LibraryState = {
  photos: LibraryPhoto[]; // in strip order
  activeId: string | null;
  pending: string | null; // a switch in progress (section 4.3)
};
```

The library reducer is pure and tested without a browser: `add`, `remove` (returning which photo
becomes active), `select`, `reorder`, `updateWorking`, `setThumbnail`.

### 4.3 Switching photos

`select(id)`:

1. **Flush.** Save the active photo's working state into its entry and write it to storage now (don't
   wait for the 800 ms pause), so a switch can never lose an edit.
2. **Load.** Create an object URL from the new photo's Blob, wait for the `<img>` to decode, and run
   `analyzeImage`. This takes a moment for a large photo, so the editor keeps showing the current photo
   (with a small "opening" state) until the new one is ready; it does not flash empty.
3. **Swap.** Dispatch `restoreSession` with the new photo's source, edit and areas, then restore its
   history. The canvas effect already hands the new element to the Worker.
4. **Release.** Revoke the old photo's object URL and let its element go.

Rules: **latest wins** (if you click through three photos quickly, only the last one is shown, and the
earlier loads are discarded without being applied), and a photo that fails to decode is reported
("Pictoe couldn't open this photo") and left in the strip, and the previous photo stays open.

The viewport (zoom and pan) resets to fit on every switch. Per-photo zoom isn't worth remembering.

### 4.4 Persistence (IndexedDB)

Same database (`pictoe`) and the same object store (`session`), different keys, so **no database
upgrade is needed**:

| Key          | Value                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `meta`       | `{ libraryVersion: 1, order: string[], activeId }`                                                         |
| `photo:<id>` | the existing record shape: photo Blob (or bytes), name, type, edit, maskLayers, maskSpace, `schemaVersion` |
| `thumb:<id>` | the photo's small thumbnail, as its own record (slice 3)                                                   |

_Revised during slice 1:_ the thumbnail is its own record rather than a field of the photo record, so
saving an edit never rewrites it and a new thumbnail never rewrites the photo. `addedAt` was dropped:
the order lives in `meta`, and nothing needs the time.

- Each photo is written on its own, so editing one photo rewrites only that photo's record and never
  the others' (which may be many megabytes). `meta` is only rewritten when the list or the open photo
  changes.
- The per-photo record keeps going through the existing `normalizeSession`, so older or damaged data is
  repaired the way it is today.
- **Migration** (built in slice 1, `migrateLegacy`): on load, if `meta` doesn't exist but `current`
  does, the saved photo becomes a library of one. The order is what keeps it safe: write
  `photo:migrated` and `meta`, **read both back**, and only then delete `current`. If any step fails,
  what was half-written is removed again (but only while `current` still exists), `current` is left
  alone, and the app opens the photo from `current` as before; its first save moves it for real. A
  save that fails only to tidy `current` away is still a success. The moved photo has the **fixed id
  `migrated`** rather than a random one, so two moves running at once write identical records.
- **One operation at a time.** Every load, save and clear runs in order inside this page, and under a
  Web Lock named `pictoe-library` where the browser has them, so two tabs can't interleave. This
  matters: the development page mounts its editor twice, which started two moves at once and showed
  that random ids plus cleanup-on-failure could delete each other's records. A test for that fails
  if the ordering is removed.
- **Lost or damaged index:** if `meta` is missing or unreadable but photo records exist, the index is
  rebuilt from them (the original order is lost; it is then by id). If the open photo can't be read,
  the next readable one opens.
- **Downgrading** to a build from before the library will find no `current` and open empty. The photos
  are still in the database. That is acceptable and worth one line in the release notes.
- **Storage full or refused:** a write that fails (quota, a private window that won't store Blobs, as
  today) keeps working in memory, and the strip shows a clear, non-blocking note: "These photos won't
  be kept after you close this tab." Retry with bytes instead of a Blob stays, as the old `saveSession` did. Saves report why they failed (`quota` or `failed`) so the note can say so; nothing ever throws into the editor.
- Ask the browser for persistent storage (`navigator.storage.persist()`) the first time a second photo
  is added, so the browser is less likely to clear the library under storage pressure. It may say no;
  that is fine and is not shown as an error.

### 4.5 Memory and cost

| Thing                         | Cost                                                                        | Budget                   |
| ----------------------------- | --------------------------------------------------------------------------- | ------------------------ |
| Decoded photo + Worker bitmap | as today, **one**                                                           | unchanged                |
| Other photos                  | their Blobs only (the browser keeps large Blobs on disk)                    | cap 50 photos (D1)       |
| Thumbnails                    | about 160 px on the long side, JPEG, **roughly 5 to 15 KB** each            | negligible               |
| Undo history                  | snapshots share unchanged parts (see `editorReducer.ts`), so they are cheap | kept in memory per photo |

Thumbnails: generated at import from the original, and regenerated from the **edited** photo when you
leave it, with the same small-render approach as `PresetThumbnail`. A photo whose edit is the default
shows its plain thumbnail.

## 5. UI

Guided by the product principles: the image is the protagonist; complexity appears when needed.

- **One photo: nothing changes.** No strip, no new buttons.
- **Adding photos:** an **Add photos** button appears in the header once there is a photo (it opens a
  multi-photo picker, the same accepted types and limits as the import screen). Dropping photos onto
  the canvas does the same (slice 4). Adding a second photo makes the strip appear.
- **Desktop and tablet:** a slim strip under the canvas and above the tool dock: 56 to 64 px
  thumbnails, the active one outlined in the accent colour, a small dot on photos you've edited, and
  the file name on hover and in the accessible name. It scrolls horizontally if it overflows, and the
  active thumbnail is kept in view.
- **Phone:** a **Photos (3)** button in the header opens a sheet with a thumbnail grid (the same
  `Sheet` or `Dialog` component from the UI kit in `src/components/ui/`). Choosing a photo closes the
  sheet.
- **Accessibility:** the strip is a `listbox` of `option`s with `aria-selected`, one tab stop (roving
  focus), Left/Right/Home/End to move, Enter or Space to open the focused photo, Delete to remove it
  (with the same confirmation as D2). Switching announces "Opened <name>, 2 of 5" politely. The strip
  respects reduced motion, and its touch targets are at least 44 px (the usual minimum), which
  slice 3's tests check.
- **Removing a photo:** from the strip (a remove control on the focused or hovered thumbnail, and
  Delete) or from the header's "Close this photo" (D2). If the photo has edits or areas, ask first; the
  question says the edits will be lost. The next photo opens; the last removal returns to the import
  screen and clears the library.
- **Export:** unchanged. The Export panel exports the open photo. (Batch from the library is D8.)

## 6. Risks and how each is handled

| Risk                                                                           | Handling                                                                                                                                                  |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Losing an edit on switch                                                       | Flush before every switch; a test edits, switches immediately and checks the edit survived a reload                                                       |
| Race when switching quickly                                                    | Latest wins; older loads are dropped; tested with a controllable fake loader                                                                              |
| Switch leaves state from the old photo behind (areas, heal source, tool state) | `restoreSession` already resets everything photo-specific; a test compares the editor state after a switch with a fresh open of the same photo            |
| Worker holding the old bitmap                                                  | `renderClient.useSource` replaces it; a test checks one source at a time, and a browser test switches repeatedly and watches Worker count and the preview |
| Migration corrupts the existing session                                        | Write new, read back, only then delete the old; failure leaves the old one in use; migration tested with a fake database that fails at each step          |
| Storage quota                                                                  | Section 4.4; the note is tested by making writes fail                                                                                                     |
| Large libraries make the strip slow                                            | Thumbnails are small and created once; the strip is a plain list of at most 50 small images; measured in slice 3                                          |
| The header button's meaning changes                                            | D2, and `e2e/copypaste.spec.ts` is updated in slice 2                                                                                                     |

## 7. Slices (each its own patch, each leaves the app working)

1. **Library model and storage, no UI.** Pure library reducer and its tests; the multi-record storage
   layer; the migration from `current`; fake-database tests including failures. The app behaves
   exactly as before (it uses a library of one).
   _Done when:_ all tests pass; the existing end-to-end suite passes unchanged.
2. **Wire it into the editor.** Add photos, switch, remove; flush on switch; latest-wins loading;
   history kept per photo in memory; the header button behaviour from D2. No strip yet: a temporary
   minimal list is enough to test with. _Done when:_ a browser test imports three photos, edits each
   differently, switches around, reloads, and finds all three with their own edits and the right photo
   active; and with one photo nothing looks different.
3. **The filmstrip and the phone sheet.** Strip, thumbnails (edited), the edited-dot, keyboard and
   screen-reader behaviour, the phone sheet. _Done when:_ accessibility and layout browser tests pass
   at desktop, tablet and phone sizes, and the screen-reader announcements are tested.
4. **Polish.** Drag to reorder, storage-full note, persistent-storage request, drop onto canvas.

Real-device checks (Safari and iPhone: storage limits, sheet behaviour) remain yours to run, as with
the other milestones.

### Slice 2 notes (15 Dec 2026)

Decisions made while building it, so the design stays true to the code:

- **Where the wiring lives.** `src/state/library/usePhotoLibrary.ts`, called from `EditorProvider`.
  The switch steps (flush, load, swap, latest wins) are a pure module, `photoSwitch.ts`, so the
  rules are tested with a fake loader.
- **Flush happens twice on purpose.** Once when the switch starts (so a crash while the next photo
  decodes loses nothing), and once at the swap, from the editor's state at that moment (so work
  done while the next photo was opening is kept).
- **Adding keeps the open photo open.** Only the first photo into an empty editor opens; photos
  added later are kept beside it. All chosen photos are written to storage at once, with the
  index, so the order is the order they were chosen in.
- **Removing the open photo opens its neighbour first,** and only then deletes it. If the
  neighbour can't be opened, nothing is removed and the person is told.
- **Undo history is per photo and in memory only** (D4): `restoreSession` now accepts it.
- **The header has an "Add photos" icon button even with one photo.** Section 5 asks for it; it is
  the only new chrome with one photo.
- **A photo removed while it is opening is not opened.** A save that was already waiting when a
  photo is removed is skipped (`isRemoved`); that race is too narrow to trigger from a browser
  test, so it is guarded in code only.
- **Old object URLs are released a second after a switch,** not at once, so nothing still drawing
  the old photo loses it.
- **Known limit:** on load, every saved photo's record is read (a Blob handle where the browser
  stores Blobs, the full bytes where it can't, as in some private windows). With 50 large photos
  in such a browser that is a lot of memory. Slice 4 can read records lazily if it matters.

### Slice 3 notes (15 Dec 2026)

Where the built strip differs from section 5, and why:

- **No remove button on each thumbnail in the strip.** A button inside a listbox option is not
  allowed (the accessibility checker flags it), so the strip removes with the Delete key on the
  focused photo, and the header's "Close photo" removes the open one. The phone sheet is not a
  listbox, so each thumbnail there has its own 44 px remove button.
- **Thumbnails are square tiles** (56 px, cropped to fill), not each photo's own shape, so the strip
  never changes width as pictures arrive and every tile is at least 44 px to touch.
- **The strip starts at tablet width (768 px);** below that the sheet is used.
- **On a small phone the header's "Close photo" shows only its icon,** because the label no longer
  fitted beside the Photos and Add buttons at 360 px. Its accessible name is unchanged.
- **How thumbnails are made.** Made small by the real pipeline, without healing strokes or local
  areas (the one costly step), as the preset thumbnails are. A photo that has none (just added, or
  saved by the last version) gets one made from its Blob, one at a time, the open photo first. The
  open photo's thumbnail is redrawn one second after its edit stops changing, and again when you
  leave it, so it shows the edit as it was left.
- **A thumbnail is not written for a photo that is no longer saved,** so a late one leaves no orphan.
- **Announcement.** "Opened <name>, <n> of <total>" is spoken when the open photo changes to another
  one (including after Close photo). Adding photos, or the first photo opening, says nothing.
- **Not done here:** the thumbnail does not show local areas or healing, and nothing in slice 3
  reorders photos (slice 4).

### Slice 4 notes (16 Dec 2026)

- **Three ways to move a photo, so dragging is never the only one:** drag with a mouse or pen; Shift
  plus Left or Right on a focused thumbnail; or the two Move buttons beside the strip (in the
  Photos sheet on a phone: "Move open photo earlier / later"). The buttons act on the open photo.
  Each move is announced ("Moved beach.jpg to position 2 of 5") and the new order is saved.
- **A finger can't drag,** because a finger on the strip is scrolling it. Touch screens use the
  buttons. There is no auto-scroll while dragging near the strip's edge; the buttons cover long moves.
- **The click that ends a drag is ignored,** so a photo that was dragged (even back to where it
  was) is not opened by it.
- **The storage note** is shown under the header, for one photo as well as several (a private window
  that won't store photos is exactly when a person needs to know). A failed save of a photo raises
  it; a successful save of a photo lowers it; a small write (the index, a thumbnail) can raise it but
  never lowers it, because it succeeding says nothing about whether a photo would fit. Removing a
  photo retries the open photo's save at once, so the note goes without waiting for another edit.
- **The "nearly full" warning** looks at the size of the stored photos (400 MB) and at the browser's
  own estimate (80% of the room it gives the site); whichever is reached first. It is looked at when
  the number of photos changes.
- **Persistent storage** is asked for once per page load, when there are two or more photos.
- **Dropping files** works anywhere on the editing screen (the import screen has its own drop area).
  Only a drag that carries files reacts.
- **Not done:** reading saved records lazily on load (all records are still read; fine until a
  library is large in a browser that can't store Blobs).

### Slice 6 notes (18 Dec 2026)

- **Batch export of the session (D8) is built.** The batch runner has one loop for both ways of
  choosing photos; a photo comes with the edit (and local areas) to write it with. "Apply a look to
  chosen photos" gives every photo the same edit; "Every photo in this session" gives each its own.
  The open photo counts with its live edit, not the copy saved when it was opened.
- **Lazy loading of saved records is deliberately not done.** A saved photo is one record holding
  the picture and its edit, and a database can't read part of a record, so reading only the
  details would mean splitting every record in two and migrating every saved library. In browsers
  that store Blobs (all the usual ones) reading a record gives a handle, not the bytes, so reading
  them all is cheap. It only costs memory where Blobs can't be stored, and there the library has to
  be large before it matters (the 50-photo limit and the storage warning both apply). The risk of the
  change is greater than the problem. Worth revisiting only if a real browser shows the problem.

## 8. What I could not check from here

- Real storage quotas on Safari and iPhone, which are the likeliest place for the cap in D1 to need
  tuning.
- How the switch feels with very large photos on slow phones. Slice 2 measures the time to open a
  photo on my machine; the numbers that matter are on yours.
