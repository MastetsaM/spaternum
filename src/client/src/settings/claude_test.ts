import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { accessError, chatEnv } from "./claude";

const settings = { server: "https://pi.ts.net", token: "api" };

describe("chatEnv", () => {
  it("hands the token only while access is on, never the API token", () => {
    expect(chatEnv(settings, { on: true, token: "c1", from_env: false })).toEqual({ server: "https://pi.ts.net", token: "c1" });
    expect(chatEnv(settings, { on: false, token: "c1", from_env: false }).token).toBe("");
    expect(chatEnv(settings, null).token).toBe("");
  });
});

describe("accessError", () => {
  it("says what went wrong in plain words", () => {
    expect(accessError(new ApiError(0, "x"))).toMatch(/needs the server/);
    expect(accessError(new ApiError(409, "x"))).toMatch(/ops\/.env/);
    expect(accessError(new ApiError(503, "x"))).toBe("The server answered 503.");
  });
});
