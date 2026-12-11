import { describe, expect, it } from "vitest";
import { buildTree, fileKind, parentFolders } from "./files";

describe("project files", () => {
  it("nests the flat list, folders first, then files by name", () => {
    const tree = buildTree([
      { path: "CLAUDE.md", kind: "file" },
      { path: "docs", kind: "folder" },
      { path: "docs/portfolio.md", kind: "file" },
      { path: "planning", kind: "folder" },
      { path: "planning/CONTEXT.md", kind: "file" },
      { path: "planning/specs", kind: "folder" },
      { path: "planning/specs/a_spec.md", kind: "file" },
    ]);
    expect(tree.map((n) => n.name)).toEqual(["docs", "planning", "CLAUDE.md"]);
    const planning = tree[1];
    expect(planning.children.map((n) => n.name)).toEqual(["specs", "CONTEXT.md"]);
    expect(planning.children[0].children[0].path).toBe("planning/specs/a_spec.md");
  });

  it("skips an entry whose folder isn't listed", () => {
    expect(buildTree([{ path: "lost/file.md", kind: "file" }])).toEqual([]);
  });

  it("opens markdown and PDF only", () => {
    expect(fileKind("planning/PRD.md")).toBe("md");
    expect(fileKind("docs/Paper.PDF")).toBe("pdf");
    expect(fileKind("src/main.py")).toBeNull();
  });

  it("lists the folders on the way to a file", () => {
    expect(parentFolders("planning/specs/a.md")).toEqual(["planning", "planning/specs"]);
    expect(parentFolders("CLAUDE.md")).toEqual([]);
  });
});
