import { describe, expect, it } from "vitest";
import { carriesFiles } from "./dropFiles";

describe("carriesFiles", () => {
  it("is true for a drag of files", () => {
    expect(carriesFiles(["Files"])).toBe(true);
    expect(carriesFiles(["text/plain", "Files"])).toBe(true);
  });

  it("is false for text, links and nothing", () => {
    expect(carriesFiles(["text/plain"])).toBe(false);
    expect(carriesFiles(["text/uri-list", "text/html"])).toBe(false);
    expect(carriesFiles([])).toBe(false);
    expect(carriesFiles(null)).toBe(false);
    expect(carriesFiles(undefined)).toBe(false);
  });
});
