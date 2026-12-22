import { describe, expect, it } from "vitest";
import { clientName, type Client } from "./clients";

const acme = { id: "c1", name: "Acme", notes: "", created_at: "", updated_at: "" } as Client;

describe("clients", () => {
  it("names a project's client", () => {
    expect(clientName(null, [acme])).toBe("No client");
    expect(clientName("c1", [acme])).toBe("Acme");
    expect(clientName("c2", [acme])).toBe("Client archived");
    expect(clientName("c1", null)).toBe("Client linked");
  });
});
