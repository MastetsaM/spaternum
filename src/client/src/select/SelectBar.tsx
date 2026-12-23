// The bar shown while selecting: "N selected", the list's actions (children) and ✕ to stop
// (select-several/00-contract_spec.md). On the phone the actions wrap to a second line.

import { X } from "lucide-react";
import type { ReactNode } from "react";

export function SelectBar({ count, onClose, children }: { count: number; onClose: () => void; children?: ReactNode }) {
  return (
    <div className="select-bar" role="toolbar" aria-label="Selection">
      <strong className="select-count">{count} selected</strong>
      <div className="select-actions">{children}</div>
      <button type="button" className="icon select-close" onClick={onClose} aria-label="Stop selecting">
        <X size={18} />
      </button>
    </div>
  );
}
