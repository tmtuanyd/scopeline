import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { canRevise, canTransition, coverOverrun, totalOf, type Amounts, type ChangeOrderStatus } from "@/domain/change-order";
import { AppError } from "@/domain/errors";
import { expectedMinutes, forecastScope } from "@/domain/forecast";
import type * as s from "@/domain/schemas";
import type { ClientActor, StaffActor } from "@/server/actor";
import { authorize } from "@/server/authorize";
import { continueAsSystem, withActor, type Tx } from "@/server/db/client";
import { lockFor } from "@/server/db/locks";
import { changeOrderLines, changeOrders, changeOrderVersions, requests, scopeItems } from "@/server/db/schema";
import { listAudit, recordAudit, type AuditRow } from "./audit";
import { findActiveProject } from "./projects";
import { loadScope } from "./usage";

type VersionRow = typeof changeOrderVersions.$inferSelect;
export type ChangeOrderLine = Amounts & { id: string; scopeItemId: string | null; title: string };
export type ChangeOrderVersion = Omit<VersionRow, "orgId" | "decidedByUserId"> & { lines: ChangeOrderLine[]; total: Amounts };
/** `versions` is newest first and never empty: the first one is the change order's current state. */
export type ChangeOrder = { id: string; number: number; projectId: string; current: ChangeOrderVersion; versions: ChangeOrderVersion[] };

async function loadChangeOrders(tx: Tx, filter: { projectId: string } | { changeOrderId: string }): Promise<ChangeOrder[]> {
  const where = "projectId" in filter ? eq(changeOrders.projectId, filter.projectId) : eq(changeOrders.id, filter.changeOrderId);
  const orders = await tx.select().from(changeOrders).where(where).orderBy(desc(changeOrders.number));
  if (orders.length === 0) return [];
  const versions = await tx.select().from(changeOrderVersions).where(inArray(changeOrderVersions.changeOrderId, orders.map((o) => o.id))).orderBy(desc(changeOrderVersions.version));
  const lines = await tx.select().from(changeOrderLines).where(inArray(changeOrderLines.versionId, versions.map((v) => v.id))).orderBy(asc(changeOrderLines.position));
  const linesByVersion = Map.groupBy(lines, (line) => line.versionId);
  const versionsByOrder = Map.groupBy(versions, (version) => version.changeOrderId);
  return orders.flatMap((order) => {
    const history = (versionsByOrder.get(order.id) ?? []).map((version) => {
      const own = (linesByVersion.get(version.id) ?? []).map(({ id, scopeItemId, title, priceMinor, budgetMinutes }) => ({ id, scopeItemId, title, priceMinor, budgetMinutes }));
      return { ...version, lines: own, total: totalOf(own) };
    });
    const [current] = history;
    return current ? [{ id: order.id, number: order.number, projectId: order.projectId, current, versions: history }] : [];
  });
}

export async function listChangeOrders(actor: StaffActor, projectId: string): Promise<ChangeOrder[]> {
  authorize(actor, "project:read");
  return withActor(actor, (tx) => loadChangeOrders(tx, { projectId }));
}

export async function getChangeOrder(actor: StaffActor, changeOrderId: string): Promise<{ order: ChangeOrder; audit: AuditRow[] }> {
  authorize(actor, "project:read");
  return withActor(actor, async (tx) => {
    const [order] = await loadChangeOrders(tx, { changeOrderId });
    if (!order) throw new AppError("not_found", "This change order does not exist.");
    return { order, audit: await listAudit(tx, { changeOrderId }, { before: null, limit: 100 }) };
  });
}

const MAX_CHANGE_ORDERS = 100;

type Draft = z.output<typeof s.createChangeOrderInput> & { lines: (Amounts & { scopeItemId: string | null; title: string })[] };

async function insertDraft(tx: Tx, actor: StaffActor, { projectId, title, reason, requestId, lines }: Draft): Promise<{ id: string }> {
  await findActiveProject(tx, projectId);
  await lockFor(tx, `numbering:${projectId}`);
  const [last] = await tx.select({ number: sql<number>`coalesce(max(${changeOrders.number}), 0)` }).from(changeOrders).where(eq(changeOrders.projectId, projectId));
  const number = (last?.number ?? 0) + 1;
  if (number > MAX_CHANGE_ORDERS) throw new AppError("conflict", `A project can hold ${MAX_CHANGE_ORDERS} change orders.`);
  const [order] = await tx.insert(changeOrders).values({ orgId: actor.orgId, projectId, number }).returning({ id: changeOrders.id });
  if (!order) throw new AppError("internal", "The change order was not saved.");
  await insertVersion(tx, actor, { projectId, changeOrderId: order.id, version: 1, title, reason, internalNote: "" }, lines);
  if (requestId !== null) {
    const claimed = await tx
      .update(requests)
      .set({ status: "change_order", changeOrderId: order.id })
      .where(and(eq(requests.id, requestId), eq(requests.projectId, projectId), eq(requests.status, "open")))
      .returning({ id: requests.id });
    if (claimed.length === 0) throw new AppError("conflict", "Someone has already dealt with this request.");
  }
  await recordAudit(tx, actor, { action: "change_order.drafted", projectId, changeOrderId: order.id, detail: { number, version: 1, title } });
  return order;
}

type NewVersion = Pick<VersionRow, "projectId" | "changeOrderId" | "version" | "title" | "reason" | "internalNote">;

async function insertVersion(tx: Tx, actor: StaffActor, version: NewVersion, lines: Draft["lines"]): Promise<void> {
  const [row] = await tx.insert(changeOrderVersions).values({ ...version, orgId: actor.orgId }).returning({ id: changeOrderVersions.id });
  if (!row) throw new AppError("internal", "The new version was not saved.");
  await insertLines(tx, actor, row.id, lines);
}

async function insertLines(tx: Tx, actor: StaffActor, versionId: string, lines: Draft["lines"]): Promise<void> {
  if (lines.length === 0) return;
  await tx.insert(changeOrderLines).values(
    lines.map(({ scopeItemId, title, priceMinor, budgetMinutes }, position) => ({ orgId: actor.orgId, versionId, position, scopeItemId, title, priceMinor, budgetMinutes })),
  );
}

export async function createChangeOrder(actor: StaffActor, input: z.output<typeof s.createChangeOrderInput>): Promise<{ id: string }> {
  authorize(actor, "change_order:draft");
  return withActor(actor, (tx) => insertDraft(tx, actor, { ...input, lines: [] }));
}

/** Drafts a change order that would cover a scope item's forecast overrun, ready to be explained and sent. */
export async function draftForOverrun(actor: StaffActor, input: z.output<typeof s.scopeItemRef>): Promise<{ id: string }> {
  authorize(actor, "change_order:draft");
  return withActor(actor, async (tx) => {
    const [found] = await tx.select({ projectId: scopeItems.projectId }).from(scopeItems).where(eq(scopeItems.id, input.scopeItemId));
    const item = found && (await loadScope(tx, [found.projectId])).find((row) => row.id === input.scopeItemId);
    if (!item) throw new AppError("not_found", "This scope item does not exist.");
    const terms = coverOverrun(item, expectedMinutes(item, forecastScope(item)));
    if (!terms) throw new AppError("conflict", "This item is forecast to stay within its budget.");
    const title = `Extra work on ${item.title.toLowerCase()}`;
    return insertDraft(tx, actor, { projectId: item.projectId, title, reason: "", requestId: null, lines: [{ ...terms, scopeItemId: item.id, title }] });
  });
}

/** Holds the version's row until commit, so sending, editing and withdrawing it cannot overlap. */
async function lockVersion(tx: Tx, versionId: string): Promise<{ version: VersionRow; number: number }> {
  const [version] = await tx.select().from(changeOrderVersions).where(eq(changeOrderVersions.id, versionId)).for("update");
  if (!version) throw new AppError("not_found", "This change order does not exist.");
  const [order] = await tx.select({ number: changeOrders.number }).from(changeOrders).where(eq(changeOrders.id, version.changeOrderId));
  return { version, number: order?.number ?? 0 };
}

const STATUS_CONFLICT: Record<ChangeOrderStatus, string> = {
  draft: "This version is still a draft.",
  sent: "This version is with the client. Withdraw it to make changes.",
  approved: "The client has approved this version, so it can no longer change.",
  declined: "The client has declined this version. Start a new version to change it.",
  withdrawn: "This version was withdrawn. Look at the latest version.",
};

export async function saveDraft(actor: StaffActor, input: z.output<typeof s.saveDraftInput>): Promise<void> {
  authorize(actor, "change_order:draft");
  return withActor(actor, async (tx) => {
    const { version } = await lockVersion(tx, input.versionId);
    if (version.status !== "draft") throw new AppError("conflict", STATUS_CONFLICT[version.status]);
    const extended = input.lines.flatMap((line) => line.scopeItemId ?? []);
    if (extended.length > 0) {
      const known = await tx.select({ id: scopeItems.id }).from(scopeItems).where(and(inArray(scopeItems.id, extended), eq(scopeItems.projectId, version.projectId)));
      if (known.length !== extended.length) throw new AppError("invalid", "A line extends a scope item that is not in this project.");
    }
    await tx.update(changeOrderVersions).set({ title: input.title, reason: input.reason, internalNote: input.internalNote }).where(eq(changeOrderVersions.id, version.id));
    await tx.delete(changeOrderLines).where(eq(changeOrderLines.versionId, version.id));
    await insertLines(tx, actor, version.id, input.lines);
  });
}

/** Removes an unsent draft. A change order with no version left goes with it, and its request opens again. */
export async function discardDraft(actor: StaffActor, input: z.output<typeof s.versionRef>): Promise<{ removedOrder: boolean }> {
  authorize(actor, "change_order:draft");
  return withActor(actor, async (tx) => {
    const { version } = await lockVersion(tx, input.versionId);
    if (version.status !== "draft") throw new AppError("conflict", STATUS_CONFLICT[version.status]);
    await tx.delete(changeOrderVersions).where(eq(changeOrderVersions.id, version.id));
    if (version.version > 1) return { removedOrder: false };
    await tx.update(requests).set({ status: "open", changeOrderId: null }).where(eq(requests.changeOrderId, version.changeOrderId));
    await tx.delete(changeOrders).where(eq(changeOrders.id, version.changeOrderId));
    return { removedOrder: true };
  });
}

export async function sendChangeOrder(actor: StaffActor, input: z.output<typeof s.versionRef>): Promise<void> {
  authorize(actor, "change_order:send");
  return withActor(actor, async (tx) => {
    const { version, number } = await lockVersion(tx, input.versionId);
    if (!canTransition(version.status, "sent")) throw new AppError("conflict", STATUS_CONFLICT[version.status]);
    await findActiveProject(tx, version.projectId);
    const [line] = await tx.select({ id: changeOrderLines.id }).from(changeOrderLines).where(eq(changeOrderLines.versionId, version.id)).limit(1);
    if (!line) throw new AppError("conflict", "Add at least one line before sending it.");
    await tx.update(changeOrderVersions).set({ status: "sent", sentAt: new Date() }).where(eq(changeOrderVersions.id, version.id));
    await recordAudit(tx, actor, { action: "change_order.sent", projectId: version.projectId, changeOrderId: version.changeOrderId, detail: { number, version: version.version, title: version.title } });
  });
}

export async function withdrawChangeOrder(actor: StaffActor, input: z.output<typeof s.versionRef>): Promise<void> {
  authorize(actor, "change_order:send");
  return withActor(actor, async (tx) => {
    const { version, number } = await lockVersion(tx, input.versionId);
    if (!canTransition(version.status, "withdrawn")) throw new AppError("conflict", STATUS_CONFLICT[version.status]);
    await tx.update(changeOrderVersions).set({ status: "withdrawn" }).where(eq(changeOrderVersions.id, version.id));
    await recordAudit(tx, actor, { action: "change_order.withdrawn", projectId: version.projectId, changeOrderId: version.changeOrderId, detail: { number, version: version.version, title: version.title } });
  });
}

/** Starts the next version from a copy of the last one. The last one keeps its terms and its outcome. */
export async function reviseChangeOrder(actor: StaffActor, input: z.output<typeof s.changeOrderRef>): Promise<void> {
  authorize(actor, "change_order:draft");
  return withActor(actor, async (tx) => {
    // Two people revising at once: the second waits here, then sees the first one's draft.
    await lockFor(tx, `numbering:${input.changeOrderId}`);
    const [order] = await loadChangeOrders(tx, input);
    if (!order) throw new AppError("not_found", "This change order does not exist.");
    if (!canRevise(order.current.status)) throw new AppError("conflict", STATUS_CONFLICT[order.current.status]);
    const { title, reason, internalNote, version, lines } = order.current;
    await insertVersion(tx, actor, { projectId: order.projectId, changeOrderId: order.id, version: version + 1, title, reason, internalNote }, lines);
    await recordAudit(tx, actor, { action: "change_order.drafted", projectId: order.projectId, changeOrderId: order.id, detail: { number: order.number, version: version + 1, title } });
  });
}

/**
 * The client's decision. The conditional update is the concurrency control: of several simultaneous
 * decisions, or a decision racing a withdrawal, only the first finds the row still "sent". An approval and
 * its effect on scope commit together or not at all.
 */
export async function decideChangeOrder(actor: ClientActor, input: z.output<typeof s.decideInput>): Promise<void> {
  authorize(actor, "change_order:decide");
  return withActor(actor, async (tx) => {
    const [version] = await tx
      .update(changeOrderVersions)
      .set({ status: input.decision, decidedAt: new Date(), decidedByUserId: actor.userId, decidedByName: actor.userName, decisionNote: input.note })
      .where(and(eq(changeOrderVersions.id, input.versionId), eq(changeOrderVersions.status, "sent")))
      .returning({
        id: changeOrderVersions.id, projectId: changeOrderVersions.projectId, changeOrderId: changeOrderVersions.changeOrderId,
        version: changeOrderVersions.version, title: changeOrderVersions.title,
      });
    if (!version) throw await decisionProblem(tx, input.versionId);
    const [order] = await tx.select({ number: changeOrders.number }).from(changeOrders).where(eq(changeOrders.id, version.changeOrderId));
    await recordAudit(tx, actor, {
      action: `change_order.${input.decision}`, projectId: version.projectId, changeOrderId: version.changeOrderId,
      detail: { number: order?.number ?? 0, version: version.version, title: version.title },
    });
    if (input.decision === "approved") {
      await continueAsSystem(tx);
      await applyToScope(tx, version);
    }
  });
}

async function decisionProblem(tx: Tx, versionId: string): Promise<AppError> {
  const [current] = await tx.select({ status: changeOrderVersions.status }).from(changeOrderVersions).where(eq(changeOrderVersions.id, versionId));
  if (!current) return new AppError("not_found", "This change order does not exist.");
  if (current.status === "withdrawn") return new AppError("conflict", "The agency has withdrawn this version. Wait for the next one.");
  return new AppError("conflict", `This version was already ${current.status}.`);
}

async function applyToScope(tx: Tx, version: { id: string; projectId: string }): Promise<void> {
  const lines = await tx.select().from(changeOrderLines).where(eq(changeOrderLines.versionId, version.id)).orderBy(asc(changeOrderLines.position));
  const [last] = await tx.select({ position: sql<number>`coalesce(max(${scopeItems.position}), -1)` }).from(scopeItems).where(eq(scopeItems.projectId, version.projectId));
  let position = last?.position ?? -1;
  for (const line of lines) {
    if (line.scopeItemId === null) {
      position += 1;
      await tx.insert(scopeItems).values({
        orgId: line.orgId, projectId: version.projectId, position, title: line.title, priceMinor: line.priceMinor, budgetMinutes: line.budgetMinutes, changedByVersionId: version.id,
      });
    } else {
      // Added in SQL, not from a value read earlier, so two approvals on one item both count.
      await tx
        .update(scopeItems)
        .set({ priceMinor: sql`${scopeItems.priceMinor} + ${line.priceMinor}`, budgetMinutes: sql`${scopeItems.budgetMinutes} + ${line.budgetMinutes}`, changedByVersionId: version.id })
        .where(eq(scopeItems.id, line.scopeItemId));
    }
  }
}
