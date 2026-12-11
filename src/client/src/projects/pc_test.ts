import { describe, expect, it } from "vitest";
import { gitHost } from "./pc";

describe("PC clones", () => {
  it("clones from the server's host name", () => {
    expect(gitHost({ server: "https://raspberrypi.tail1234.ts.net", token: "t" })).toBe("raspberrypi.tail1234.ts.net");
    expect(gitHost({ server: "http://127.0.0.1:8000", token: "t" })).toBe("127.0.0.1");
  });
});
