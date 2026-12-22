import { describe, expect, it } from "vitest";
import { asText, buildTree, fileKind, keepLineEnds, MAX_TEXT, parentFolders } from "./files";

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
    expect(fileKind("planning/PRD.md")).toEqual({ kind: "md" });
    expect(fileKind("docs/Paper.PDF")).toEqual({ kind: "pdf" });
    expect(fileKind("img/Logo.PNG")).toEqual({ kind: "image", type: "image/png" });
    expect(fileKind("a/song.mp3")).toEqual({ kind: "audio", type: "audio/mpeg" });
    expect(fileKind("a/clip.webm")).toEqual({ kind: "video", type: "video/webm" });
    expect(fileKind("src/main.py")).toEqual({ kind: "other" });
    expect(fileKind("Dockerfile")).toEqual({ kind: "other" });
    expect(fileKind("my.png/README")).toEqual({ kind: "other" });
  });

  it("reads text by content, whatever the name", () => {
    const enc = new TextEncoder();
    expect(asText(enc.encode("fn main() {}\n// ação"))).toEqual({ text: "fn main() {}\n// ação", cut: false });
    expect(asText(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]))).toBeNull(); // a zip
    expect(asText(new Uint8Array(0))).toEqual({ text: "", cut: false });
    const big = asText(new Uint8Array(MAX_TEXT + 10).fill(0x61))!;
    expect(big.cut).toBe(true);
    expect(big.text.length).toBe(MAX_TEXT);
  });

  it("lists the folders on the way to a file", () => {
    expect(parentFolders("planning/specs/a.md")).toEqual(["planning", "planning/specs"]);
    expect(parentFolders("CLAUDE.md")).toEqual([]);
  });

  it("keeps a file's line ends when saving", () => {
    expect(keepLineEnds("a\nb\n", "x\r\ny")).toBe("a\r\nb\r\n");
    expect(keepLineEnds("a\nb\n", "x\ny")).toBe("a\nb\n");
  });
});
