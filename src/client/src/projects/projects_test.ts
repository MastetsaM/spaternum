import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { errorMessage, formatDate, importName, statusLabel, STATUSES } from "./projects";

describe("projects display", () => {
  it("labels the four statuses, in order", () => {
    expect(STATUSES.map((s) => s.label)).toEqual(["Active", "Paused", "Live", "Done"]);
    expect(statusLabel("live")).toBe("Live");
  });

  it("formats dates in local time", () => {
    const local = new Date(2026, 11, 3, 23, 30); // built from local parts: passes in any time zone
    expect(formatDate(local.toISOString())).toBe("2026-12-03");
  });

  it("explains failures, with the server's reason when it gives one", () => {
    expect(errorMessage(new ApiError(0, "server not reachable"))).toMatch(/need the server/);
    expect(errorMessage(new ApiError(409, '{"detail":"folder \'tese\' is already used"}'))).toBe(
      "folder 'tese' is already used",
    );
    expect(errorMessage(new ApiError(500, "Internal Server Error"))).toBe("Server error 500");
  });

  it("suggests an import name from the zip or folder", () => {
    expect(importName("Old Thesis.zip")).toBe("Old Thesis");
    expect(importName("notes.ZIP")).toBe("notes");
    expect(importName("/home/me/code/spaternum/")).toBe("spaternum");
    expect(importName("C:\\code\\kinodylo")).toBe("kinodylo");
  });
});
