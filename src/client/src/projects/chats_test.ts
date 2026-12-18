import { describe, expect, it } from "vitest";
import { chatLabel, nextChat } from "./chats";

describe("project chats", () => {
  it("numbers the chats", () => {
    expect(chatLabel("site", "spaternum-site")).toBe("Chat 1");
    expect(chatLabel("site", "spaternum-site_3")).toBe("Chat 3");
    expect(chatLabel("site-2", "spaternum-site-2")).toBe("Chat 1");
  });

  it("starts the lowest free number", () => {
    expect(nextChat("site", [])).toBe("spaternum-site");
    expect(nextChat("site", ["spaternum-site"])).toBe("spaternum-site_2");
    expect(nextChat("site", ["spaternum-site", "spaternum-site_3"])).toBe("spaternum-site_2");
    expect(nextChat("site", ["spaternum-site_2"])).toBe("spaternum-site");
  });
});
