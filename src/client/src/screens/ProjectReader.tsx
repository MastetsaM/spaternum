// The reader on the project page: markdown rendered (react-markdown, with remark-gfm for tables), PDF drawn page by page
// (pdf.js — Android's webview can't show PDFs by itself). projects_spec.md, Project page.

import * as pdfjs from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { loadSettings } from "../api/settings";
import { fileKind, readFile } from "../projects/files";
import { errorMessage } from "../projects/projects";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

export function ProjectReader({ projectId, path }: { projectId: string; path: string }) {
  const settings = loadSettings()!;
  const kind = fileKind(path);
  const [text, setText] = useState<string | null>(null);
  const [pdf, setPdf] = useState<ArrayBuffer | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setText(null);
    setPdf(null);
    setError("");
    if (!kind) return;
    readFile(settings, projectId, path)
      .then((r) => (kind === "md" ? r.text().then((t) => current && setText(t)) : r.arrayBuffer().then((b) => current && setPdf(b))))
      .catch((e) => current && setError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [projectId, path, attempt]);

  return (
    <section className="reader">
      <div className="muted reader-path">{path}</div>
      {!kind && <p className="muted">This file type doesn't open here.</p>}
      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {kind && !error && text === null && pdf === null && <p className="muted">Loading…</p>}
      {text !== null && (
        <div className="markdown">
          <Markdown remarkPlugins={[remarkGfm]}>{text}</Markdown>
        </div>
      )}
      {pdf && <PdfPages data={pdf} />}
    </section>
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
