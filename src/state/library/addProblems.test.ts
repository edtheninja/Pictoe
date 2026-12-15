import { describe, expect, it } from "vitest";
import { describeAddProblems } from "./addProblems";

const base = { chosen: 1, failures: [] as string[], skipped: 0, limit: 50 };

describe("describeAddProblems", () => {
  it("says nothing when every photo was added", () => {
    expect(describeAddProblems({ ...base, chosen: 5 })).toBeNull();
  });

  it("gives a single photo's own message as it is", () => {
    expect(describeAddProblems({ ...base, failures: ["It may be damaged."] })).toBe(
      "It may be damaged.",
    );
  });

  it("counts the failures when several photos were chosen, and shows the first reason", () => {
    expect(describeAddProblems({ ...base, chosen: 5, failures: ["Too big.", "Damaged."] })).toBe(
      "Pictoe couldn't open 2 of 5 photos. Too big.",
    );
  });

  it("says how many were left out when the library is full", () => {
    expect(describeAddProblems({ ...base, chosen: 4, skipped: 3 })).toBe(
      "Pictoe keeps up to 50 photos at a time, so 3 photos weren't added.",
    );
    expect(describeAddProblems({ ...base, chosen: 2, skipped: 1 })).toContain(
      "1 photo wasn't added",
    );
  });

  it("reports both problems together", () => {
    const text = describeAddProblems({ chosen: 6, failures: ["Damaged."], skipped: 2, limit: 50 });
    expect(text).toBe(
      "Pictoe couldn't open 1 of 6 photos. Damaged. Pictoe keeps up to 50 photos at a time, so 2 photos weren't added.",
    );
  });
});
