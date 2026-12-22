// The reader on the project page: markdown rendered (react-markdown, with remark-gfm for tables), PDF drawn page by page
// (pdf.js — Android's webview can't show PDFs by itself), pictures, sound and video as the webview plays them, and any
// other text file as plain text with line numbers. projects_spec.md, Project page.

import * as pdfjs from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { loadSettings } from "../api/settings";
import { asText, fileKind, MAX_TEXT, readFile } from "../projects/files";
import { errorMessage } from "../projects/projects";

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

  useEffect(() => {
    let current = true;
    let url = "";
    setShown(null);
    setError("");
    const { kind, type } = fileKind(path);
    readFile(settings, projectId, path)
      .then((r) => r.arrayBuffer())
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
      .then((s) => current && setShown(s))
      .catch((e) => current && setError(errorMessage(e)));
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [projectId, path, attempt]);

  return (
    <section className="reader">
      <div className="muted reader-path">{path}</div>
      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {!error && shown === null && <p className="muted">Loading…</p>}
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
    </section>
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
function PdfPages({ data }: { data: ArrayBuffer }) {
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const task = pdfjs.getDocument({ data: new Uint8Array(data) });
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
