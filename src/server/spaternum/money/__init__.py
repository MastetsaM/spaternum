"""Money module: income, expenses and transfers in two books (business, personal), any currency, valued in euros
with the ECB's reference rates; categories, monthly budgets and totals. Spec: planning/specs/money_spec.md (split in
planning/specs/money/).

Entries and categories are synced (RxDB); budgets, totals and the rate status are online only.
Public functions for other modules (the archive module): list_archived(conn), restore(conn, id).
"""

from spaternum.money.archive import list_archived, restore
from spaternum.money.routes import router

__all__ = ["router", "list_archived", "restore"]
