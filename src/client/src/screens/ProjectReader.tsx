// The reader on the project page: markdown rendered (react-markdown, with remark-gfm for tables), PDF drawn page by page
// (pdf.js — Android's webview can't show PDFs by itself), pictures, sound and video as the webview plays them, and any
// other text file as plain text with line numbers. Markdown and text edit in a plain text box. The file is read again
// when the server says it changed (live events); an edit keeps its text and is offered the newer version.
// projects_spec.md, Project page (Editing) and Live updates.

import * as pdfjs from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { loadSettings } from "../api/settings";
import { Check, Pencil, X } from "lucide-react";
import { asText, fileKind, keepLineEnds, MAX_TEXT, readFile, readVersion, saveFile } from "../projects/files";
import { afterRead, isConflict, keepDraft, keptDraft } from "../projects/liveFile";
import { errorMessage } from "../projects/projects";
import { onLive, touchesFile, type LiveEvent } from "../sync/live";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

type Shown =
  | { as: "md"; text: string }
  | { as: "pdf"; data: ArrayBuffer }
  | { as: "image" | "audio" | "video"; url: string }
  | { as: "text"; text: string; cut: boolean }
  | { as: "binary" };

export function ProjectReader({ projectId, path }: { projectId: string; path: string }) {
  const settings = loadSettings()!;
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [version, setVersionState] = useState("");
  const [draft, setDraftState] = useState<string | null>(null); // the text box's text while editing
  const [saving, setSaving] = useState(false);
  const [newer, setNewer] = useState(false); // editing, and a newer version was saved: the bar shows
  // The async reads below need the latest values, not those of the render that started them.
  const versionRef = useRef("");
  const editingRef = useRef(false);
  const loadedRef = useRef(""); // which file `shown` is: a new file starts empty, a reread keeps the old content
  const urlRef = useRef(""); // the blob URL `shown` uses, revoked once replaced
  const setVersion = (v: string) => {
    versionRef.current = v;
    setVersionState(v);
  };
  const setDraft = (d: string | null) => {
    editingRef.current = d !== null;
    setDraftState(d);
    keepDraft(projectId, path, d, versionRef.current); // survives this reader being remounted (tab moved, split)
    if (d === null) setNewer(false);
  };
  const shownRef = useRef(false); // something is shown: a reread that isn't shown leaves it
  const replaceUrl = (url: string) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = url;
  };

  useEffect(() => {
    let current = true;
    let url = "";
    const key = `${projectId}\n${path}`;
    if (loadedRef.current !== key) {
      loadedRef.current = key;
      setShown(null);
      shownRef.current = false;
      replaceUrl("");
      // An edit of this file left unsaved by a reader that was remounted (tab moved, split) carries on here
      const kept = keptDraft(projectId, path);
      setVersion(kept?.version ?? "");
      editingRef.current = kept !== undefined;
      setDraftState(kept?.text ?? null);
      setNewer(false);
    }
    setError("");
    const { kind, type } = fileKind(path);
    let read = "";
    readFile(settings, projectId, path)
      .then((r) => {
        read = r.headers.get("X-Version") ?? "";
        return r.arrayBuffer();
      })
      .then((data): Shown => {
        if (kind === "pdf") return { as: "pdf", data };
        if (kind === "md") return { as: "md", text: new TextDecoder().decode(data) };
        if (kind !== "other") {
          url = URL.createObjectURL(new Blob([data], { type }));
          return { as: kind, url };
        }
        const text = asText(new Uint8Array(data));
        return text ? { as: "text", ...text } : { as: "binary" };
      })
      .then((s) => {
        if (!current) return url && URL.revokeObjectURL(url);
        // An edit started while this was read keeps its text box: a different version is offered, not shown.
        const next = afterRead(editingRef.current, versionRef.current, read);
        if (next !== "show") {
          // a picked-up edit still needs the file under it (line ends, Load it), shown once
          if (!shownRef.current) {
            replaceUrl(url);
            shownRef.current = true;
            setShown(s);
          } else if (url) URL.revokeObjectURL(url);
          if (next === "offer") setNewer(true);
          return;
        }
        replaceUrl(url);
        setVersion(read);
        shownRef.current = true;
        setShown(s);
      })
      .catch((e) => current && setError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [projectId, path, attempt]);

  useEffect(() => () => replaceUrl(""), []);

  // Everyone sees the same version: when the server says this file changed, read it again, or, while editing,
  // check its version and offer the newer one.
  useEffect(() => {
    let current = true;
    const check = (event: LiveEvent) => {
      if (!touchesFile(event, projectId, path)) return;
      if (!editingRef.current) return setAttempt((n) => n + 1);
      readVersion(settings, projectId, path)
        .then((theirs) => {
          if (current && afterRead(editingRef.current, versionRef.current, theirs) === "offer") setNewer(true);
        })
        .catch(() => {}); // offline: the reconnect event checks again
    };
    const off = onLive(check);
    // Back in front (a phone's stream may have dropped while in the background): check as after a reconnect
    const onVisible = () => document.visibilityState === "visible" && check({ type: "reconnect" });
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      current = false;
      off();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [projectId, path]);

  // Markdown and text open in a plain text box, as in nano: no checks, no colors. Not a text cut at MAX_TEXT.
  const text = shown?.as === "md" ? shown.text : shown?.as === "text" && !shown.cut ? shown.text : null;
  const editing = draft !== null;
  const save = async () => {
    if (text === null || draft === null) return;
    setSaving(true);
    setError("");
    try {
      // The saved text is shown and its version kept at once, so an edit started before the reread below ends
      // starts from it, and this save's own files event isn't taken for a newer version.
      const saved = keepLineEnds(draft, text);
      // Changed on another device and the user still pressed ✓: theirs is overwritten, so save against it
      const base = newer ? await readVersion(settings, projectId, path) : version;
      setVersion(await saveFile(settings, projectId, path, saved, base).catch(async (e) => {
        if (!isConflict(e) || newer) throw e;
        // Refused: read the file fresh. Unchanged from what this edit started from means only the version this
        // device held was stale (e.g. an old cached copy): save against the fresh one, no question asked.
        const r = await readFile(settings, projectId, path);
        const fresh = new TextDecoder().decode(await r.arrayBuffer());
        if (fresh !== startText.current) throw e;
        return saveFile(settings, projectId, path, saved, r.headers.get("X-Version") ?? "");
      }));
      setShown(shown?.as === "md" ? { as: "md", text: saved } : { as: "text", text: saved, cut: false });
      setDraft(null);
      setAttempt((n) => n + 1); // read it again, as saved
    } catch (e) {
      if (isConflict(e)) setNewer(true); // saved elsewhere meanwhile: say so; ✓ again overwrites, ✗ drops
      else setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  // ✗: drop the edit and read the file again: it may have changed meanwhile.
  const reload = () => {
    setDraft(null);
    setAttempt((n) => n + 1);
  };
  // ✎: start from the server's latest version, not from what this device showed last
  const [starting, setStarting] = useState(false);
  const startText = useRef<string | null>(null); // the file's text when the edit started, to tell a real change from a stale version
  const startEdit = async () => {
    if (text === null) return;
    setStarting(true);
    setError("");
    try {
      const r = await readFile(settings, projectId, path);
      const latest = r.headers.get("X-Version") ?? "";
      const fresh = latest === version ? text : new TextDecoder().decode(await r.arrayBuffer());
      if (latest !== version) {
        setVersion(latest);
        setShown(shown?.as === "md" ? { as: "md", text: fresh } : { as: "text", text: fresh, cut: false });
      } else void r.body?.cancel().catch(() => {});
      startText.current = fresh;
      setDraft(fresh.replace(/\r\n/g, "\n"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStarting(false);
    }
  };

  return (
    <section className="reader">
      <div className="reader-head">
        <span className="muted reader-path">{path}</span>
        {text !== null && !editing && version && (
          <button className="icon" onClick={startEdit} disabled={starting} title="Edit" aria-label="Edit">
            <Pencil size={16} />
          </button>
        )}
        {editing && (
          <>
            <button className="icon" onClick={save} disabled={saving} title={newer ? "Save mine over it" : "Save"} aria-label="Save">
              <Check size={16} />
            </button>
            <button className="icon" onClick={reload} disabled={saving} title={newer ? "Drop mine, show the new version" : "Cancel"} aria-label="Cancel">
              <X size={16} />
            </button>
          </>
        )}
      </div>
      {editing && newer && (
        <p className="newer-bar">
          Changed on another device. <Check size={14} /> saves yours over it, <X size={14} /> drops yours and shows the new version.
        </p>
      )}
      {editing && (
        <textarea className="editor" value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} autoFocus />
      )}
      {error && (
        <p className="error">
          {/* while editing, a failed save keeps the text box: reading again would lose the edit */}
          {error} {!editing && <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>}
        </p>
      )}
      {!error && shown === null && <p className="muted">Loading…</p>}
      {!editing && <ShownFile shown={shown} path={path} />}
    </section>
  );
}

function ShownFile({ shown, path }: { shown: Shown | null; path: string }) {
  return (
    <>
      {shown?.as === "md" && (
        <div className="markdown">
          <Markdown remarkPlugins={[remarkGfm]}>{shown.text}</Markdown>
        </div>
      )}
      {shown?.as === "pdf" && <PdfPages data={shown.data} />}
      {shown?.as === "image" && <img className="reader-media" src={shown.url} alt={path} />}
      {shown?.as === "audio" && <audio className="reader-media" src={shown.url} controls />}
      {shown?.as === "video" && <video className="reader-media" src={shown.url} controls />}
      {shown?.as === "text" && <TextLines text={shown.text} cut={shown.cut} />}
      {shown?.as === "binary" && <p className="muted">This file can't be shown here.</p>}
    </>
  );
}

/** Plain text, one row per line with its number; long lines scroll sideways rather than wrap, as in an editor. */
function TextLines({ text, cut }: { text: string; cut: boolean }) {
  const lines = text.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop(); // the file's last newline isn't a line
  return (
    <>
      {cut && <p className="muted">Only the first {MAX_TEXT / 1024 / 1024} MB is shown.</p>}
      <pre className="text-lines">
        {lines.map((line, i) => (
          <code key={i}>
            <span>{line}</span>
            {"\n"}
          </code>
        ))}
      </pre>
    </>
  );
}

/** Every page as a canvas, as wide as the reader. */
export function PdfPages({ data }: { data: ArrayBuffer }) {
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setError("");
    // A copy: pdf.js takes the buffer over, and this can run again with the same data (React's StrictMode runs it twice)
    const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) });
    (async () => {
      const doc = await task.promise;
      const holder = box.current!;
      holder.replaceChildren();
      for (let n = 1; n <= doc.numPages && !cancelled; n++) {
        const page = await doc.getPage(n);
        const scale = (holder.clientWidth || 600) / page.getViewport({ scale: 1 }).width;
        const viewport = page.getViewport({ scale: scale * window.devicePixelRatio });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        holder.appendChild(canvas);
        await page.render({ canvas, viewport }).promise;
      }
    })().catch((e) => !cancelled && setError(`The PDF couldn't be shown: ${e}`));
    return () => {
      cancelled = true;
      task.destroy();
    };
  }, [data]);

  return (
    <>
      {error && <p className="error">{error}</p>}
      <div className="pdf-pages" ref={box} />
    </>
  );
}
