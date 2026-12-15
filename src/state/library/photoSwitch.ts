/**
 * The steps of switching to another photo, apart from React and the browser, so the rules that
 * matter can be tested with fakes (docs/filmstrip-design.md, section 4.3):
 *
 *   1. Flush: save the open photo's work first, so a switch can never lose an edit.
 *   2. Load: open the new photo (decode it, analyse it). The old one stays on screen meanwhile.
 *   3. Swap: hand the new photo to the editor.
 *
 * Latest wins. Click through three photos quickly and only the last is shown; the earlier ones are
 * discarded without ever being applied, however late they finish. A photo that can't be opened is
 * reported and the photo that was open stays open.
 */

export type SwitchOutcome = "opened" | "superseded" | "failed";

export type SwitchDeps<Opened> = {
  /** A switch to `id` has been asked for (it may still be superseded). */
  started(id: string): void;
  /** Saves the open photo's work and resolves once it is stored. A failure doesn't stop the switch. */
  flush(): Promise<void>;
  /** Opens a photo ready to show. Rejects when it can't be opened. */
  open(id: string): Promise<Opened>;
  /** Makes the opened photo the open one. Called only for the latest request, at most once. */
  apply(id: string, opened: Opened): void;
  /** Releases what an opened photo holds when it will not be shown (it was superseded). */
  discard(opened: Opened): void;
  /** The latest request could not be opened; the photo that was open is still open. */
  failed(id: string, error: unknown): void;
};

export function createPhotoSwitcher<Opened>(deps: SwitchDeps<Opened>) {
  let latest = 0;

  return {
    /** Asks for `id`. Resolves with what became of this request. */
    async switchTo(id: string): Promise<SwitchOutcome> {
      const mine = ++latest;
      deps.started(id);

      try {
        await deps.flush();
      } catch (error) {
        // The work is still in memory and will be saved again; a save problem is not a reason to
        // refuse the switch. (The saver reports its own failures.)
        console.warn("[pictoe] could not save before switching photos:", error);
      }
      if (mine !== latest) return "superseded";

      let opened: Opened;
      try {
        opened = await deps.open(id);
      } catch (error) {
        if (mine !== latest) return "superseded";
        deps.failed(id, error);
        return "failed";
      }
      if (mine !== latest) {
        deps.discard(opened);
        return "superseded";
      }
      deps.apply(id, opened);
      return "opened";
    },

    /** Drops any switch in progress: whatever it was opening is discarded when it finishes. */
    cancel(): void {
      latest++;
    },
  };
}
