/**
 * What to tell a person when some of the photos they chose could not be added. Pure, so the
 * wording is tested. Nothing here is shown when every photo was added.
 */
export function describeAddProblems(args: {
  /** How many photos were chosen. */
  chosen: number;
  /** Why each photo that was tried could not be opened (one message per photo). */
  failures: readonly string[];
  /** How many were left out because the library is full. */
  skipped: number;
  /** The most photos a library holds. */
  limit: number;
}): string | null {
  const { chosen, failures, skipped, limit } = args;
  const parts: string[] = [];
  if (failures.length > 0) {
    parts.push(
      chosen === 1 && skipped === 0
        ? failures[0]!
        : `Pictoe couldn't open ${failures.length} of ${chosen} photo${chosen === 1 ? "" : "s"}. ${failures[0]}`,
    );
  }
  if (skipped > 0) {
    parts.push(
      `Pictoe keeps up to ${limit} photos at a time, so ${skipped} ${skipped === 1 ? "photo wasn't" : "photos weren't"} added.`,
    );
  }
  return parts.length > 0 ? parts.join(" ") : null;
}
