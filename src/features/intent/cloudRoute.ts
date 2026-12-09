import type { ApiOperation } from "@/api";
import type { CloudAvailability } from "@/features/cloud/CloudCutoutContext";

/**
 * What the Intent Bar does with a request that needs the cloud.
 *
 * - run: the editor can do it. The person is shown the same "Select subject" control as in the
 *   Local panel (consent first, progress, cancel), never a request sent on their behalf.
 * - offline: the editor can do it, but there is no connection to the service right now.
 * - unavailable: not built yet, or this build has no cloud service. Said plainly, nothing sent.
 */
export type CloudRoute = "run" | "offline" | "unavailable";

/** The operations the editor can turn into something today (it only has a mask result so far). */
const SUPPORTED: readonly ApiOperation[] = ["segment_subject"];

export function routeCloudIntent(
  operation: ApiOperation,
  availability: CloudAvailability,
): CloudRoute {
  if (!SUPPORTED.includes(operation)) return "unavailable";
  if (availability === "unconfigured") return "unavailable";
  if (availability === "offline") return "offline";
  // "checking" is allowed: the first health check is quick, and a failure after the person
  // presses the button is reported by the control itself, with their edits untouched.
  return "run";
}
