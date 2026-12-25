// Money (money_spec.md): one screen, its view in the address (money/view.ts). The tool panel holds the book switch,
// the month and the view links; main shows the view. This frame is the contracts' (money/00-contract_spec.md, 10-contract2_spec.md); the
// views are filled by the tracks (screens/money/).

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { Layout } from "../layout/Layout";
import { BOOK_LABELS, BOOKS } from "../money/types";
import { useOpenError } from "../money/store";
import { LIST_OF, addMonths, monthLabel, parseView, viewPath, type MoneyState, type View } from "../money/view";
import { BudgetsView } from "./money/BudgetsView";
import { CategoriesView } from "./money/CategoriesView";
import { EntriesView } from "./money/EntriesView";
import { EntryForm } from "./money/EntryForm";
import { InvoiceForm } from "./money/InvoiceForm";
import { InvoicesView } from "./money/InvoicesView";
import type { MoneyNavigate } from "./money/props";
import { SubscriptionForm } from "./money/SubscriptionForm";
import { SubscriptionsView } from "./money/SubscriptionsView";
import { TotalsView } from "./money/TotalsView";

const LINKS: [View, string][] = [
  ["entries", "Entries"],
  ["subscriptions", "Subscriptions"],
  ["invoices", "Invoices"],
  ["budgets", "Budgets"],
  ["totals", "Totals"],
  ["categories", "Categories"],
];

export function MoneyScreen() {
  const params = useParams();
  const { search } = useLocation();
  const routerNavigate = useNavigate();
  const openError = useOpenError(); // the local database failed to open: shown above the view
  const state = parseView(params, search, new Date());
  const navigate: MoneyNavigate = (next, replace = false) => routerNavigate(viewPath(next), { replace });
  // Book and month are selection changes: replace, so Back leaves Money instead of stepping through months
  const select = (change: Partial<MoneyState>) => navigate({ ...state, ...change }, true);
  const list = LIST_OF[state.view] ?? state.view; // a form counts as its list
  // Leaving a form goes back to where it was opened from. It was the app's first page (idx 0, kept by the router; a new
  // invoice's address changes once it's saved, so `key` can't tell): to its list
  const leaveForm = () => (window.history.state?.idx > 0 ? routerNavigate(-1) : select({ view: list, id: null }));
  const { book, month } = state;
  const id = state.id ?? "new";

  const tools = (
    <div className="money-tools">
      <div className="money-books" role="group" aria-label="Book">
        {BOOKS.map((b) => (
          <button key={b} className={b === book ? "on" : ""} aria-pressed={b === book} onClick={() => select({ book: b })}>
            {BOOK_LABELS[b]}
          </button>
        ))}
      </div>
      <div className="money-month">
        <button aria-label="Previous month" onClick={() => select({ month: addMonths(month, -1) })}>
          <ChevronLeft size={16} />
        </button>
        <span>{monthLabel(month)}</span>
        <button aria-label="Next month" onClick={() => select({ month: addMonths(month, 1) })}>
          <ChevronRight size={16} />
        </button>
      </div>
      <ul className="tool-list">
        {LINKS.map(([view, label]) => {
          const active = view === list;
          return (
            <li key={view}>
              <Link to={viewPath({ ...state, view, id: null })} className={active ? "active" : ""} replace={active}>
                <span>{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );

  const props = { book, month, navigate };
  return (
    <Layout title="Money" tools={tools}>
      {openError && (
        <p className="error" role="alert">
          Money couldn't open its data on this device: {openError}. Reload the app to try again.
        </p>
      )}
      {state.view === "entries" && <EntriesView {...props} />}
      {state.view === "entry" && <EntryForm key={id} id={id} book={book} month={month} onDone={leaveForm} />}
      {state.view === "subscriptions" && <SubscriptionsView {...props} />}
      {state.view === "subscription" && <SubscriptionForm key={id} id={id} book={book} onDone={leaveForm} />}
      {state.view === "invoices" && <InvoicesView {...props} />}
      {state.view === "invoice" && (
        <InvoiceForm key={id} id={id} book={book} month={month} navigate={navigate} onDone={leaveForm} />
      )}
      {state.view === "budgets" && <BudgetsView {...props} />}
      {state.view === "totals" && <TotalsView {...props} />}
      {state.view === "categories" && <CategoriesView {...props} />}
    </Layout>
  );
}
