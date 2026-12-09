import { describe, expect, it } from "vitest";
import type { ApiOperation } from "@/api";
import type { CloudAvailability } from "@/features/cloud/CloudCutoutContext";
import { routeCloudIntent } from "./cloudRoute";

const AVAILABILITY: CloudAvailability[] = ["unconfigured", "checking", "online", "offline"];

describe("routeCloudIntent", () => {
  it("lets subject selection run when the service is online or still being checked", () => {
    expect(routeCloudIntent("segment_subject", "online")).toBe("run");
    expect(routeCloudIntent("segment_subject", "checking")).toBe("run");
  });

  it("says so when the service can't be reached, and when this build has none", () => {
    expect(routeCloudIntent("segment_subject", "offline")).toBe("offline");
    expect(routeCloudIntent("segment_subject", "unconfigured")).toBe("unavailable");
  });

  it("never runs an operation the editor can't turn into a result yet", () => {
    const notBuilt: ApiOperation[] = ["remove_object", "replace_sky", "expand_canvas", "noop"];
    for (const operation of notBuilt) {
      for (const availability of AVAILABILITY) {
        expect(routeCloudIntent(operation, availability), `${operation}/${availability}`).toBe(
          "unavailable",
        );
      }
    }
  });
});
