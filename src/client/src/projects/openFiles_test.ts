import { describe, expect, it } from "vitest";
import { addFile, closeFile, openFiles, tabLabel } from "./openFiles";

describe("open file tabs", () => {
  it("adds each file once, in order, per project", () => {
    addFile("p1", "a.md");
    addFile("p1", "src/b.py");
    expect(addFile("p1", "a.md")).toEqual(["a.md", "src/b.py"]);
    expect(openFiles("p2")).toEqual([]);
  });

  it("shows the neighbour when the shown tab closes", () => {
    ["x", "y", "z"].forEach((f) => addFile("p3", f));
    expect(closeFile("p3", "y", "y")).toEqual({ files: ["x", "z"], show: "z" });
    expect(closeFile("p3", "z", "z")).toEqual({ files: ["x"], show: "x" });
    expect(closeFile("p3", "x", "q")).toEqual({ files: [], show: "q" }); // another one was shown
    addFile("p3", "only");
    expect(closeFile("p3", "only", "only")).toEqual({ files: [], show: null });
  });

  it("labels a tab by its name, with the folder when two share it", () => {
    expect(tabLabel("src/main.py", ["src/main.py", "README.md"])).toBe("main.py");
    expect(tabLabel("a/CONTEXT.md", ["a/CONTEXT.md", "b/CONTEXT.md"])).toBe("a/CONTEXT.md");
    expect(tabLabel("CONTEXT.md", ["CONTEXT.md", "b/CONTEXT.md"])).toBe("CONTEXT.md");
  });
});
