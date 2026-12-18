import { describe, expect, it } from "vitest";
import { updateLabel } from "./update";

describe("update banner", () => {
  it("counts the new changes", () => {
    expect(updateLabel(1)).toBe("Update available: 1 new change");
    expect(updateLabel(3)).toBe("Update available: 3 new changes");
  });
});
