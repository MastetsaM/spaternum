import { describe, expect, it } from "vitest";
import { ratesLine } from "./server";

const base = { latest_day: "2026-12-22", last_attempt_at: null, last_error: null, waiting: 0 };

describe("ratesLine", () => {
  it("says how far the rates go and what waits", () => {
    expect(ratesLine(base)).toBe("up to 2026-12-22, 0 entries waiting for a rate");
    expect(ratesLine({ ...base, waiting: 1 })).toBe("up to 2026-12-22, 1 entry waiting for a rate");
    expect(ratesLine({ ...base, last_error: "timeout" })).toBe("up to 2026-12-22 (last try failed: timeout), 0 entries waiting for a rate");
    expect(ratesLine({ ...base, latest_day: null, last_error: "URLError" })).toBe("unavailable: URLError");
    expect(ratesLine({ ...base, latest_day: null })).toBe("none fetched yet, 0 entries waiting for a rate");
  });
});
