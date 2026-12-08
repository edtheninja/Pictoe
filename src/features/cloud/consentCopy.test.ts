import { describe, expect, it } from "vitest";
import { CLOUD_PHOTO_MAX_SIDE } from "@/engine/cloud/photo";
import { CONSENT_PARAGRAPHS, CONSENT_TITLE } from "./consentCopy";

const text = CONSENT_PARAGRAPHS.join(" ");

describe("the consent text", () => {
  it("states the size that is really sent, from the same constant the upload uses", () => {
    expect(text).toContain(`${CLOUD_PHOTO_MAX_SIDE} pixels`);
  });

  it("says what is sent, who receives it, what the service keeps, and that agreement comes first", () => {
    expect(text).toMatch(/reduced copy of your original photo/);
    expect(text).toMatch(/location or camera details/);
    expect(text).toMatch(/AI provider/);
    expect(text).toMatch(/keeps no copy and doesn't log it/);
    expect(text).toMatch(/Nothing is sent unless you agree/);
    expect(text).toMatch(/edits stay on your device/);
  });

  it("makes no promise about what the provider does with the copy", () => {
    expect(text).toMatch(/provider's own policy/);
    expect(text).not.toMatch(/provider[^.]*(deletes|doesn't keep|never keeps|forgets)/i);
    expect(text).not.toMatch(/\b(guarantee|private|secure|anonymous)\b/i);
  });

  it("has a title that is a plain question", () => {
    expect(CONSENT_TITLE).toMatch(/\?$/);
  });
});
