// One chat tab's terminal (xterm.js), attached to the chat's tmux session (projects/chats.ts).
// Stays mounted while its tab is hidden, so the chat keeps drawing; unmounting only detaches.

import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { loadSettings } from "../api/settings";
import { attachChat, detachChat, resizeChat, writeChat } from "../projects/chats";

// Always dark, also when the app is light: Claude Code is set to its dark theme, so on white its
// gray text is faint, and xterm's white cursor can't be seen at all
const THEME = {
  background: "#1b1b1f",
  foreground: "#e8e8ec",
  cursor: "#e8e8ec",
  cursorAccent: "#1b1b1f",
  selectionBackground: "#4f5bd580",
};

type Props = {
  folder: string;
  session: string;
  title: string; // its Remote Control name (remoteTitle)
  visible: boolean;
  onExit: () => void; // the attachment ended while this tab was open (e.g. the chat ended)
};

export function ChatTerminal({ folder, session, title, visible, onExit }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const [error, setError] = useState("");

  useEffect(() => {
    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: "bar", // a vertical line where the typing goes, as in a text field
      cursorInactiveStyle: "bar",
      cursorWidth: 2,
      fontFamily: "ui-monospace, 'JetBrains Mono', 'DejaVu Sans Mono', monospace",
      fontSize: 13,
      scrollback: 5000,
      theme: THEME,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(box.current!);
    termRef.current = term;
    fitRef.current = fit;
    if (box.current!.offsetWidth > 0) fit.fit();

    let id: number | null = null;
    let gone = false;

    // Ctrl+Shift+C / Ctrl+Shift+V copy and paste, as in a terminal window; plain Ctrl+C goes to the chat
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown" || !e.ctrlKey || !e.shiftKey) return true;
      if (e.code === "KeyC") {
        const text = term.getSelection();
        if (text) navigator.clipboard.writeText(text).catch(() => {});
        return false;
      }
      if (e.code === "KeyV") {
        navigator.clipboard.readText().then((text) => term.paste(text), () => {});
        return false;
      }
      return true;
    });
    const input = term.onData((data) => id !== null && writeChat(id, data));
    const resize = term.onResize(({ cols, rows }) => id !== null && resizeChat(id, cols, rows));

    attachChat(loadSettings()!, folder, session, title, { cols: term.cols, rows: term.rows }, (event) => {
      if (gone) return;
      if (event.kind === "data") term.write(new Uint8Array(event.bytes));
      else exitRef.current();
    }).then(
      (attached) => {
        if (gone) detachChat(attached);
        else id = attached;
      },
      (e) => !gone && setError(String(e)),
    );

    const observer = new ResizeObserver(() => {
      if (box.current && box.current.offsetWidth > 0) fit.fit();
    });
    observer.observe(box.current!);

    return () => {
      gone = true;
      observer.disconnect();
      input.dispose();
      resize.dispose();
      if (id !== null) detachChat(id);
      term.dispose();
    };
  }, [folder, session]);

  useEffect(() => {
    if (!visible) return;
    fitRef.current?.fit();
    termRef.current?.focus();
  }, [visible]);

  return (
    <div className="chat-term" style={{ display: visible ? undefined : "none" }}>
      {error && <p className="error">The chat couldn't open: {error}</p>}
      <div ref={box} className="chat-term-box" />
    </div>
  );
}
