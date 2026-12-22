import { describe, expect, it } from "vitest";
import { clientHref, clientLabel, clientName, clientOptions, missingClientIds, type Client } from "./clients";

const client = (over: Partial<Client>): Client =>
  ({ id: "c1", name: "Acme", notes: "", created_at: "", updated_at: "", archived_at: null, ...over }) as Client;
const acme = client({});
const old = client({ id: "c2", name: "Oldco", archived_at: "2026-12-20T10:00:00Z" });

describe("clients", () => {
  it("names a project's client", () => {
    expect(clientName(null, [acme])).toBe("No client");
    expect(clientName("c1", [acme])).toBe("Acme");
    expect(clientName("c2", [acme, old])).toBe("Oldco (archived)");
    expect(clientName("c3", [acme])).toBe("Client linked"); // couldn't be loaded
    expect(clientName("c1", null)).toBe("Client linked");
  });

  it("labels archived clients", () => {
    expect(clientLabel(acme)).toBe("Acme");
    expect(clientLabel(old)).toBe("Oldco (archived)");
  });

  it("finds the linked ids missing from the list, each once", () => {
    expect(missingClientIds(["c1", null, "c2", undefined, "c2", "c3"], [acme])).toEqual(["c2", "c3"]);
    expect(missingClientIds(["c1"], [acme])).toEqual([]);
  });

  it("offers active clients and keeps the linked archived one", () => {
    expect(clientOptions(null, [acme, old])).toEqual([{ id: "c1", label: "Acme" }]);
    expect(clientOptions("c1", [acme, old])).toEqual([{ id: "c1", label: "Acme" }]);
    expect(clientOptions("c2", [acme, old])).toEqual([
      { id: "c1", label: "Acme" },
      { id: "c2", label: "Oldco (archived)" },
    ]);
    expect(clientOptions("c3", [acme])).toEqual([
      { id: "c1", label: "Acme" },
      { id: "c3", label: "Client linked" },
    ]);
  });

  it("opens an active client's page, or the Archive filtered to clients", () => {
    expect(clientHref(acme)).toBe("/clients/c1");
    expect(clientHref(old)).toBe("/tools/archive?type=client");
  });
});
