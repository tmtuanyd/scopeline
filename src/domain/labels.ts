import type { ChangeOrderStatus } from "./change-order";
import type { TaskStatus } from "./forecast";
import type { Role } from "./permissions";

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { todo: "To do", doing: "In progress", review: "In review", done: "Done" };
export const CHANGE_ORDER_LABEL: Record<ChangeOrderStatus, string> = { draft: "Draft", sent: "With client", approved: "Approved", declined: "Declined", withdrawn: "Withdrawn" };
export const ROLE_LABEL: Record<Role, string> = { owner: "Owner", member: "Team member", client: "Client" };

/** What happened, for the audit trail. Unknown actions fall back to their name instead of hiding. */
export function describeEvent(action: string, detail: Record<string, string | number>): string {
  const order = `change order ${detail.number ?? ""}${Number(detail.version) > 1 ? `, version ${detail.version}` : ""}: ${detail.title ?? ""}`;
  switch (action) {
    case "scope.agreed": return "agreed the scope";
    case "project.archived": return "archived the project";
    case "project.restored": return "restored the project";
    case "request.created": return `asked for: ${detail.title}`;
    case "request.accepted_in_scope": return `accepted as part of the scope: ${detail.title}`;
    case "change_order.drafted": return `drafted ${order}`;
    case "change_order.sent": return `sent ${order}`;
    case "change_order.withdrawn": return `withdrew ${order}`;
    case "change_order.approved": return `approved ${order}`;
    case "change_order.declined": return `declined ${order}`;
    default: return action;
  }
}
