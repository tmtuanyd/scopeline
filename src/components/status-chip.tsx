import type { ChangeOrderStatus } from "@/domain/change-order";
import { CHANGE_ORDER_LABEL } from "@/domain/labels";

const LOOK: Record<ChangeOrderStatus, string> = {
  draft: "ring-1 ring-inset ring-line-strong text-ink-2",
  sent: "bg-mark text-[#0f2a2e]",
  approved: "bg-logged-soft text-good-text",
  declined: "bg-over-soft text-over-text",
  withdrawn: "bg-sunken text-ink-2",
};

export function StatusChip({ status, label = CHANGE_ORDER_LABEL[status] }: { status: ChangeOrderStatus; label?: string }) {
  return <span className={`inline-flex h-5 items-center whitespace-nowrap rounded px-1.5 text-xs font-semibold ${LOOK[status]}`}>{label}</span>;
}
