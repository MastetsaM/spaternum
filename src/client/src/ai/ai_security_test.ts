// Security review of ai-menu (tests only): what the AI page renders from the library, its name check, and the PC's
// chat report. A failing test names a bug; passing ones pin what was checked and found sound.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { repoApi } from "../projects/files";
import { splitReport } from "../projects/remote";
import { syncMessage, validName } from "./ai";

/** The reader's own Markdown setup (ProjectReader.tsx: react-markdown + remark-gfm, no rehype-raw). */
const render = (text: string) =>
  renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm] }, text));

describe("an agent or skill file shown in the reader", () => {
  it("shows raw HTML as text, never as elements", () => {
    const html = render(
      '---\nname: x\n---\n<script>alert(1)</script>\n<img src=x onerror="alert(1)">\n<iframe src="javascript:alert(1)"></iframe>\n',
    );
    expect(html).not.toMatch(/<(script|img|iframe)\b/i);
  });

  it("drops javascript:, vbscript: and data: link targets", () => {
    for (const href of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "vbscript:x", "data:text/html,<script>1</script>", " javascript:alert(1)"]) {
      const html = render(`[click](${href}) ![i](${href}) <${href}>`);
      expect(html, href).not.toMatch(/(href|src)="\s*(javascript|vbscript|data):/i);
    }
  });
});

describe("the name check", () => {
  it("can't be passed with look-alikes, newlines or paths", () => {
    for (const n of ["a\nb", "abc\n../x", "a\u2010b", "\u0430gent", "ａ", "a\u200bb", "../x", "a/b", "x".repeat(65), "a\0"]) {
      expect(validName(n), JSON.stringify(n)).not.toBeNull();
    }
  });
});

describe("the AI library's id", () => {
  it("routes only the exact id to /api/ai", () => {
    expect(repoApi("ai")).toBe("/api/ai");
    for (const id of ["AI", "ai/", "../ai", " ai"]) expect(repoApi(id)).not.toBe("/api/ai");
  });
});

describe("the link step's lines", () => {
  it("are plain text: names from the PC are not markup", () => {
    const lines = syncMessage({
      state: "clean",
      pulled: true,
      linked: [],
      removed: ["agents/<img src=x onerror=alert(1)>.md"],
      clashes: [],
      error: null,
    });
    expect(lines[0].text).toContain("<img"); // shown as a string by React, not parsed
  });
});

describe("the PC's chat report", () => {
  it("never sends a chat the server's folder rule refuses, so one odd tmux session can't lose every link", () => {
    // link_from (chats.rs) answers folder "_ai_x" for a hand-made tmux session "spaternum-_ai_x". It isn't AI_FOLDER,
    // so splitReport puts it in `chats`, where the server's Folder rule (^[a-z0-9-]+$) refuses the whole report (422)
    // and the phone shows no chat at all. Bug: splitReport passes it through.
    const good = { folder: "site", session: "spaternum-site", remote: "session_01A" };
    const odd = { folder: "_ai_x", session: "spaternum-_ai_x", remote: "session_01B" };
    const { chats, main } = splitReport([good, odd]);
    for (const c of chats) expect(c.folder, c.session).toMatch(/^[a-z0-9-]+$/);
    expect(chats).toContainEqual(good);
    expect(main).toEqual([]);
  });
});
