import { describe, expect, it } from "vitest";
import { longDay } from "./entries";
import { ApiError } from "../api/client";
import {
  addDays,
  afterAnswer,
  callError,
  changeDate,
  changedFields,
  csvName,
  entryStaysBehind,
  formFromInvoice,
  invoiceFormChanged,
  invoiceGroups,
  invoiceStatus,
  invoicesWaitingNote,
  MAX_PDF,
  newInvoice,
  pdfProblem,
  statusText,
  toInvoice,
  validateInvoice,
  type InvoiceForm,
} from "./invoices";
import type { Invoice } from "./types";

const invoice = (fields: Partial<Invoice> = {}): Invoice => ({
  id: "i1",
  book: "business",
  number: "FT 2026/12",
  client_id: "c1",
  amount_cents: 120000,
  currency: "EUR",
  occurred_on: "2026-12-01",
  due_on: "2026-12-31",
  paid_on: null,
  pdf_id: null,
  entry_id: null,
  entry_archived: false,
  eur_cents: 120000,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  ...fields,
});
const form = (fields: Partial<InvoiceForm> = {}): InvoiceForm => ({ ...formFromInvoice(invoice()), ...fields });

describe("invoiceStatus", () => {
  it("is overdue only from the day after the due date", () => {
    expect(invoiceStatus(invoice(), "2026-12-30")).toBe("sent");
    expect(invoiceStatus(invoice(), "2026-12-31")).toBe("sent");
    expect(invoiceStatus(invoice(), "2027-01-01")).toBe("overdue");
  });

  it("is paid once it has a paid date, also when paid late", () => {
    expect(invoiceStatus(invoice({ paid_on: "2027-02-01" }), "2027-03-01")).toBe("paid");
  });

  it("has a text for the list", () => {
    expect(statusText(invoice({ due_on: "2027-01-05" }), "2026-12-25")).toBe("Due 5 Jan");
    expect(statusText(invoice({ due_on: "2026-12-05" }), "2026-12-25")).toBe("Overdue · due 5 Dec");
    expect(statusText(invoice({ paid_on: "2026-12-20" }), "2026-12-25")).toBe("Paid 20 Dec");
  });
});

describe("invoiceGroups", () => {
  const ids = (list: Invoice[]) => list.map((i) => i.id);

  it("keeps unpaid ones of every year, by due date", () => {
    const list = [
      invoice({ id: "soon", due_on: "2027-01-05" }),
      invoice({ id: "old", occurred_on: "2024-03-01", due_on: "2024-03-31" }),
      invoice({ id: "late", due_on: "2026-12-05" }),
    ];
    expect(ids(invoiceGroups(list, 2026, "2026-12-25").unpaid)).toEqual(["old", "late", "soon"]);
    expect(ids(invoiceGroups(list, 2030, "2026-12-25").unpaid)).toEqual(["old", "late", "soon"]);
  });

  it("shows paid ones dated in the year, newest first", () => {
    const paid_on = "2026-12-20";
    const list = [
      invoice({ id: "jan", occurred_on: "2026-01-01", paid_on }),
      invoice({ id: "last year", occurred_on: "2025-12-31", paid_on }),
      invoice({ id: "dec", occurred_on: "2026-12-31", paid_on }),
    ];
    const groups = invoiceGroups(list, 2026, "2026-12-25");
    expect(ids(groups.paid)).toEqual(["dec", "jan"]);
    expect(groups.unpaid).toEqual([]);
    expect(ids(list)).toEqual(["jan", "last year", "dec"]); // the list given isn't reordered
  });
});

describe("dates", () => {
  it("adds days over months, years and clock changes", () => {
    expect(addDays("2026-12-25", 30)).toBe("2027-01-24");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
  });

  it("writes a day with its year", () => {
    expect(longDay("2026-12-20")).toBe("20 Dec 2026");
  });
});

describe("the form", () => {
  it("starts today, due 30 days later, in the book shown", () => {
    expect(newInvoice("personal", new Date(2026, 11, 25, 23, 30))).toEqual({
      number: "",
      client_id: "",
      amount: "",
      currency: "EUR",
      occurred_on: "2026-12-25",
      due_on: "2027-01-24",
      book: "personal",
    });
  });

  it("moves the due date with the date until it was changed by hand", () => {
    expect(changeDate(form(), "2026-06-01", true).due_on).toBe("2026-07-01");
    expect(changeDate(form(), "2026-06-01", false).due_on).toBe("2026-12-31");
    expect(changeDate(form(), "", true)).toMatchObject({ occurred_on: "", due_on: "2026-12-31" });
  });

  it("opens and sends back the same invoice", () => {
    expect(toInvoice(formFromInvoice(invoice()))).toEqual({
      book: "business",
      number: "FT 2026/12",
      client_id: "c1",
      amount_cents: 120000,
      currency: "EUR",
      occurred_on: "2026-12-01",
      due_on: "2026-12-31",
    });
  });
});

describe("validateInvoice", () => {
  it("accepts a good one, also due the same day", () => {
    expect(validateInvoice(form())).toEqual({});
    expect(validateInvoice(form({ due_on: "2026-12-01" }))).toEqual({});
  });

  it("checks the number: 1 to 80 characters without the spaces around it, storable", () => {
    expect(validateInvoice(form({ number: "   " })).number).toBeTruthy();
    expect(validateInvoice(form({ number: ` ${"x".repeat(80)} ` })).number).toBeUndefined();
    expect(validateInvoice(form({ number: "😀".repeat(80) })).number).toBeUndefined(); // counted as the server does
    expect(validateInvoice(form({ number: "x".repeat(81) })).number).toBeTruthy();
    expect(validateInvoice(form({ number: "FT\u0000 1" })).number).toBeTruthy();
  });

  it("needs a client, an amount, a currency and real dates in order", () => {
    expect(validateInvoice(form({ client_id: "" })).client_id).toBeTruthy();
    expect(validateInvoice(form({ amount: "0" })).amount).toBeTruthy();
    expect(validateInvoice(form({ amount: "1.234,56" })).amount).toBeTruthy();
    expect(validateInvoice(form({ currency: "eur" })).currency).toBeTruthy();
    expect(validateInvoice(form({ occurred_on: "" })).occurred_on).toBeTruthy();
    expect(validateInvoice(form({ due_on: "2027-02-29" })).due_on).toBeTruthy();
    expect(validateInvoice(form({ due_on: "2026-11-30" })).due_on).toBeTruthy();
  });
});

describe("changedFields", () => {
  it("is empty when nothing really changed", () => {
    expect(changedFields(form({ amount: "1200", number: " FT 2026/12 " }), invoice())).toEqual({});
  });

  it("has only what differs", () => {
    expect(changedFields(form({ amount: "1200,50" }), invoice())).toEqual({ amount_cents: 120050 });
    expect(changedFields(form({ client_id: "c2", due_on: "2027-01-31", book: "personal" }), invoice())).toEqual({
      client_id: "c2",
      due_on: "2027-01-31",
      book: "personal",
    });
  });
});

describe("answers", () => {
  it("tells unsaved changes", () => {
    expect(invoiceFormChanged(form(), form())).toBe(false);
    expect(invoiceFormChanged(form({ number: "x" }), form())).toBe(true);
  });

  it("takes the saved fields but keeps what was typed since the call was sent", () => {
    const sent = form({ amount: "1300" });
    const saved = invoice({ amount_cents: 130000, due_on: "2027-01-15" });
    expect(afterAnswer(sent, sent, saved)).toEqual(formFromInvoice(saved));
    expect(afterAnswer({ ...sent, number: "FT 2026/13" }, sent, saved)).toEqual({ ...formFromInvoice(saved), number: "FT 2026/13" });
  });

  it("warns when a change leaves the income entry behind", () => {
    const withEntry = invoice({ paid_on: "2026-12-20", entry_id: "e1" });
    expect(entryStaysBehind(form({ amount: "1300" }), withEntry)).toBe(true);
    expect(entryStaysBehind(form({ client_id: "c2" }), withEntry)).toBe(true);
    expect(entryStaysBehind(form({ number: "FT 2026/13" }), withEntry)).toBe(false);
    expect(entryStaysBehind(form({ amount: "1300" }), invoice())).toBe(false);
  });
});

describe("callError", () => {
  it("shows the server's message, or the offline text", () => {
    expect(callError(new ApiError(409, '{"detail":"Already paid on 2026-12-20"}'), "offline")).toBe("Already paid on 2026-12-20");
    expect(callError(new ApiError(0, "server not reachable"), "offline")).toBe("offline");
    expect(callError(new SyntaxError("Unexpected end of JSON input"), "offline")).toBe("offline");
  });
});

describe("pdfProblem", () => {
  const file = (fields = {}) => ({ name: "ft.pdf", type: "application/pdf", size: 1000, ...fields });

  it("takes a PDF up to 20 MB, known by its name or its type", () => {
    expect(pdfProblem(file({ size: MAX_PDF }))).toBeNull();
    expect(pdfProblem(file({ name: "FT.PDF", type: "" }))).toBeNull();
    expect(pdfProblem(file({ name: "document:1234" }))).toBeNull();
  });

  it("refuses one byte over, an empty file and another kind of file", () => {
    expect(pdfProblem(file({ size: MAX_PDF + 1 }))).toMatch(/20 MB/);
    expect(pdfProblem(file({ size: 0 }))).toMatch(/empty/);
    const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    expect(pdfProblem(file({ name: "ft.docx", type: docx }))).toMatch(/PDF/);
  });
});

describe("the year", () => {
  it("names the files", () => {
    expect(csvName("entries", "business", 2026)).toBe("spaternum-business-2026-entries.csv");
  });

  it("counts invoices waiting for a rate", () => {
    expect(invoicesWaitingNote(0)).toBe("");
    expect(invoicesWaitingNote(1)).toBe("1 invoice waiting for a rate is not in the euro amounts");
    expect(invoicesWaitingNote(2)).toBe("2 invoices waiting for a rate are not in the euro amounts");
  });
});
