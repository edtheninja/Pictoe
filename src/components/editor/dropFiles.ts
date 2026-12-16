/** Whether something being dragged over the page carries files (and not, say, selected text or a link). */
export function carriesFiles(types: ArrayLike<string> | null | undefined): boolean {
  return Array.from(types ?? []).includes("Files");
}
