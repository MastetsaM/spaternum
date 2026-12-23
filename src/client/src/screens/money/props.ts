// The props every Money view gets from MoneyScreen (money/00-contract_spec.md). Fixed: the tracks keep them.

import type { Book } from "../../money/types";
import type { MoneyState } from "../../money/view";

/** Goes to another Money address; replace = a selection change that shouldn't add a Back step. */
export type MoneyNavigate = (state: MoneyState, replace?: boolean) => void;

export type ViewProps = { book: Book; month: string; navigate: MoneyNavigate };
