import "server-only";
import { and, desc, eq, lt, type SQL } from "drizzle-orm";
import type { Actor } from "@/server/actor";
import type { Tx } from "@/server/db/client";
import { auditEvents } from "@/server/db/schema";

export type AuditAction =
  | "scope.agreed"
  | "project.archived"
  | "project.restored"
  | "request.created"
  | "request.accepted_in_scope"
  | "change_order.drafted"
  | "change_order.sent"
  | "change_order.withdrawn"
  | "change_order.approved"
  | "change_order.declined";

/** Everything a client took part in or was told about. Internal steps stay on the agency side. */
const CLIENT_VISIBLE: ReadonlySet<AuditAction> = new Set([
  "scope.agreed", "request.created", "request.accepted_in_scope", "change_order.sent", "change_order.withdrawn", "change_order.approved", "change_order.declined",
]);

type AuditEvent = { action: AuditAction; projectId: string; changeOrderId: string | null; detail: Record<string, string | number> };

/** Written in the same transaction as the change it describes, so neither exists without the other. */
export async function recordAudit(tx: Tx, actor: Actor, event: AuditEvent): Promise<void> {
  await tx.insert(auditEvents).values({
    ...event, orgId: actor.orgId, actorName: actor.userName, actorRole: actor.role, clientVisible: CLIENT_VISIBLE.has(event.action),
  });
}

export type AuditRow = Pick<typeof auditEvents.$inferSelect, "id" | "action" | "actorName" | "actorRole" | "detail" | "createdAt" | "changeOrderId">;

export async function listAudit(tx: Tx, where: { projectId: string } | { changeOrderId: string }, page: { before: number | null; limit: number }): Promise<AuditRow[]> {
  const scope: SQL = "projectId" in where ? eq(auditEvents.projectId, where.projectId) : eq(auditEvents.changeOrderId, where.changeOrderId);
  return tx
    .select({
      id: auditEvents.id, action: auditEvents.action, actorName: auditEvents.actorName, actorRole: auditEvents.actorRole,
      detail: auditEvents.detail, createdAt: auditEvents.createdAt, changeOrderId: auditEvents.changeOrderId,
    })
    .from(auditEvents)
    .where(and(scope, page.before === null ? undefined : lt(auditEvents.id, page.before)))
    .orderBy(desc(auditEvents.id))
    .limit(page.limit);
}
