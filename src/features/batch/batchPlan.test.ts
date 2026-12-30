import { describe, expect, it } from "vitest";
import { LARGE_BATCH_BYTES, MAX_BATCH_PHOTOS, planBatch, uniqueFileName } from "./batchPlan";

const photo = (name: string, size = 1_000_000, type = "image/jpeg") => ({ name, type, size });
const many = (n: number) => Array.from({ length: n }, (_, i) => photo(`p${i}.jpg`));

describe("planBatch", () => {
  it("takes JPG, PNG, WebP, AVIF and TIFF photos, in the order they were chosen", () => {
    const files = [
      photo("a.jpg"),
      photo("b.png", 10, "image/png"),
      photo("c.webp", 10, "image/webp"),
      photo("d.avif", 10, "image/avif"),
      photo("e.tif", 10, "image/tiff"),
      photo("f.tiff", 10, ""), // some systems give a TIFF no type
    ];
    const plan = planBatch(files);
    expect(plan.accepted).toEqual(files);
    expect(plan.skipped).toEqual([]);
    expect(plan.warning).toBeNull();
  });

  it("leaves out anything that isn't a supported photo, and says why", () => {
    const plan = planBatch([
      photo("notes.pdf", 10, "application/pdf"),
      photo("a.jpg"),
      photo("clip.mp4", 10, "video/mp4"),
      photo("anim.gif", 10, "image/gif"),
      photo("mystery", 10, ""),
    ]);
    expect(plan.accepted.map((f) => f.name)).toEqual(["a.jpg"]);
    expect(plan.skipped.map((s) => s.name)).toEqual([
      "notes.pdf",
      "clip.mp4",
      "anim.gif",
      "mystery",
    ]);
    expect(
      plan.skipped.every((s) => s.reason === "Not a JPG, PNG, WebP, AVIF, TIFF or RAW photo."),
    ).toBe(true);
  });

  it("takes the first 50 and names the rest, rather than failing or silently dropping them", () => {
    const plan = planBatch(many(MAX_BATCH_PHOTOS + 3));
    expect(plan.accepted).toHaveLength(MAX_BATCH_PHOTOS);
    expect(plan.accepted[0]!.name).toBe("p0.jpg");
    expect(plan.skipped.map((s) => s.name)).toEqual(["p50.jpg", "p51.jpg", "p52.jpg"]);
    expect(plan.skipped[0]!.reason).toContain("up to 50 photos");
  });

  it("doesn't count a skipped file against the limit", () => {
    const files = [photo("x.pdf", 1, "application/pdf"), ...many(MAX_BATCH_PHOTOS)];
    const plan = planBatch(files);
    expect(plan.accepted).toHaveLength(MAX_BATCH_PHOTOS);
    expect(plan.skipped.map((s) => s.name)).toEqual(["x.pdf"]);
  });

  it("warns, without refusing, when the photos add up to a lot", () => {
    const big = [photo("a.jpg", LARGE_BATCH_BYTES / 2 + 1), photo("b.jpg", LARGE_BATCH_BYTES / 2)];
    const plan = planBatch(big);
    expect(plan.accepted).toHaveLength(2);
    expect(plan.warning).toContain("400 MB");
    expect(planBatch([photo("a.jpg", LARGE_BATCH_BYTES)]).warning).toBeNull(); // at, not over
  });

  it("copes with nothing chosen", () => {
    expect(planBatch([])).toEqual({ accepted: [], skipped: [], warning: null });
  });
});

describe("uniqueFileName", () => {
  it("keeps a name nobody has taken", () => {
    expect(uniqueFileName("photo.jpg", new Set())).toBe("photo.jpg");
  });

  it("numbers repeats before the extension", () => {
    const used = new Set<string>();
    expect(uniqueFileName("photo.jpg", used)).toBe("photo.jpg");
    expect(uniqueFileName("photo.jpg", used)).toBe("photo-2.jpg");
    expect(uniqueFileName("photo.jpg", used)).toBe("photo-3.jpg");
  });

  it("treats names that differ only in case as the same file", () => {
    const used = new Set<string>();
    expect(uniqueFileName("Photo.JPG", used)).toBe("Photo.JPG");
    expect(uniqueFileName("photo.jpg", used)).toBe("photo-2.jpg");
  });

  it("never lands on a name a numbered repeat already took", () => {
    const used = new Set<string>();
    uniqueFileName("a.jpg", used);
    uniqueFileName("a-2.jpg", used); // a real photo that happens to be called a-2
    expect(uniqueFileName("a.jpg", used)).toBe("a-3.jpg");
  });

  it("copes with names that have no extension or only a leading dot", () => {
    const used = new Set<string>();
    expect(uniqueFileName("README", used)).toBe("README");
    expect(uniqueFileName("README", used)).toBe("README-2");
    expect(uniqueFileName(".hidden", used)).toBe(".hidden");
    expect(uniqueFileName(".hidden", used)).toBe(".hidden-2");
  });
});
