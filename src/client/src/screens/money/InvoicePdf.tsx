// An invoice's PDF (money/13-invoices_spec.md): attach, open inside the app, replace. A file that couldn't be sent is
// kept with Retry; the invoice keeps its earlier PDF until the server has the whole new one.

import { useRef, useState } from "react";
import { loadSettings } from "../../api/settings";
import { getInvoicePdf } from "../../money/api";
import { callError, pdfProblem } from "../../money/invoices";
import type { Invoice } from "../../money/types";
import { PdfPages } from "../ProjectReader";
import { INVOICES_OFFLINE } from "./InvoicesView";

type InvoicePdfProps = {
  invoice: Invoice;
  off: boolean; // unsaved changes, or another call is running
  problem: string; // why the last upload failed
  send: (file: Blob) => Promise<boolean>; // false = it failed, and `problem` says why
};

export function InvoicePdf({ invoice, off, problem, send }: InvoicePdfProps) {
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Blob | null>(null); // not on the server (yet)
  const [sending, setSending] = useState(false);
  const [opening, setOpening] = useState(false);
  const [shown, setShown] = useState<{ pdfId: string; data: ArrayBuffer } | null>(null);
  const [error, setError] = useState(""); // of the picked file, or of opening
  const allOff = off || sending || opening;
  const open = shown !== null && shown.pdfId === invoice.pdf_id; // a replaced PDF isn't shown any more

  async function pick(file: File) {
    const why = pdfProblem(file);
    setPicked(null);
    setError(why ?? "");
    if (why) return;
    setSending(true);
    try {
      // Read first: a file that can't be read would look like a dropped connection, and Retry needs its bytes
      await upload(new Blob([await file.arrayBuffer()], { type: "application/pdf" }));
    } catch (e) {
      setError(`The file couldn't be read: ${e instanceof Error ? e.message : String(e)}`);
      setSending(false);
    }
  }

  async function upload(file: Blob) {
    setPicked(file);
    setSending(true);
    if (await send(file)) setPicked(null);
    setSending(false);
  }

  async function openPdf() {
    const settings = loadSettings();
    const pdfId = invoice.pdf_id;
    if (!settings || !pdfId) return;
    setError("");
    setOpening(true);
    try {
      setShown({ pdfId, data: await getInvoicePdf(settings, invoice.id) });
    } catch (e) {
      setError(callError(e, INVOICES_OFFLINE));
    }
    setOpening(false);
  }

  return (
    <section className="money-invoice-part">
      <h3 className="panel-label">PDF</h3>
      <div className="money-form-buttons">
        {invoice.pdf_id && (
          <button type="button" disabled={allOff} onClick={() => (open ? setShown(null) : void openPdf())}>
            {opening ? "Loading…" : open ? "Close PDF" : "Open PDF"}
          </button>
        )}
        <button type="button" disabled={allOff} onClick={() => input.current?.click()}>
          {sending ? "Sending…" : invoice.pdf_id ? "Replace PDF" : "Attach PDF"}
        </button>
        <input
          ref={input}
          type="file"
          accept=".pdf,application/pdf"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ""; // picking the same file again still fires
            if (file) void pick(file);
          }}
        />
      </div>
      {error && <p className="error">{error}</p>}
      {picked && !sending && (
        <p className="error">
          {problem || "The PDF wasn't sent."}{" "}
          <button type="button" disabled={allOff} onClick={() => void upload(picked)}>
            Retry
          </button>
        </p>
      )}
      {open && <PdfPages data={shown.data} />}
    </section>
  );
}
