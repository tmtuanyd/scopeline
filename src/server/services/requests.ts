import "server-only";
import { and, asc, count, desc, eq, isNull } from "drizzle-orm";
import type { z } from "zod";
import { AppError } from "@/domain/errors";
import type * as s from "@/domain/schemas";
import type { ClientActor, StaffActor } from "@/server/actor";
import { authorize } from "@/server/authorize";
import { withActor } from "@/server/db/client";
import { changeOrderVersions, clients, projects, requests } from "@/server/db/schema";
import { recordAudit } from "./audit";
import { insertTask } from "./tasks";

export type ClientRequest = typeof requests.$inferSelect;

export async function listRequests(actor: StaffActor, projectId: string): Promise<ClientRequest[]> {
  authorize(actor, "project:read");
  return withActor(actor, (tx) => tx.select().from(requests).where(eq(requests.projectId, projectId)).orderBy(desc(requests.createdAt)));
}

export type Decisions = {
  requests: { id: string; projectId: string; title: string; createdByName: string; createdAt: Date }[];
  waiting: { changeOrderId: string; projectId: string; title: string; clientName: string; sentAt: Date | null }[];
};

/** Across all active projects: what clients asked for, and what they were asked. Oldest first. */
export async function listDecisions(actor: StaffActor): Promise<Decisions> {
  authorize(actor, "project:read");
  return withActor(actor, async (tx) => ({
    requests: await tx
      .select({ id: requests.id, projectId: requests.projectId, title: requests.title, createdByName: requests.createdByName, createdAt: requests.createdAt })
      .from(requests)
      .innerJoin(projects, eq(projects.id, requests.projectId))
      .where(and(eq(requests.status, "open"), isNull(projects.archivedAt)))
      .orderBy(asc(requests.createdAt))
      .limit(20),
    waiting: await tx
      .select({ changeOrderId: changeOrderVersions.changeOrderId, projectId: changeOrderVersions.projectId, title: changeOrderVersions.title, clientName: clients.name, sentAt: changeOrderVersions.sentAt })
      .from(changeOrderVersions)
      .innerJoin(projects, eq(projects.id, changeOrderVersions.projectId))
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .where(and(eq(changeOrderVersions.status, "sent"), isNull(projects.archivedAt)))
      .orderBy(asc(changeOrderVersions.sentAt))
      .limit(20),
  }));
}

const MAX_REQUESTS = 200;

export async function createRequest(actor: ClientActor, input: z.output<typeof s.createRequestInput>): Promise<void> {
  authorize(actor, "request:create");
  return withActor(actor, async (tx) => {
    const [project] = await tx.select({ id: projects.id, archivedAt: projects.archivedAt }).from(projects).where(eq(projects.id, input.projectId));
    if (!project) throw new AppError("not_found", "This project does not exist.");
    if (project.archivedAt) throw new AppError("conflict", "This project is closed.");
    const [total] = await tx.select({ n: count() }).from(requests).where(eq(requests.projectId, project.id));
    if ((total?.n ?? 0) >= MAX_REQUESTS) throw new AppError("conflict", `A project can hold ${MAX_REQUESTS} requests.`);
    await tx.insert(requests).values({ orgId: actor.orgId, projectId: project.id, title: input.title, body: input.body, createdByName: actor.userName });
    await recordAudit(tx, actor, { action: "request.created", projectId: project.id, changeOrderId: null, detail: { title: input.title } });
  });
}

/** The request is already covered by what was agreed: it becomes a task on that scope item. */
export async function acceptInScope(actor: StaffActor, input: z.output<typeof s.acceptInScopeInput>): Promise<void> {
  authorize(actor, "request:resolve");
  return withActor(actor, async (tx) => {
    const [request] = await tx.select().from(requests).where(and(eq(requests.id, input.requestId), eq(requests.status, "open"))).for("update");
    if (!request) throw new AppError("conflict", "Someone has already dealt with this request.");
    const taskId = await insertTask(tx, actor, {
      projectId: request.projectId, scopeItemId: input.scopeItemId, title: request.title, estimateMinutes: input.estimateMinutes, assigneeId: null,
    });
    await tx.update(requests).set({ status: "in_scope", taskId }).where(eq(requests.id, request.id));
    await recordAudit(tx, actor, { action: "request.accepted_in_scope", projectId: request.projectId, changeOrderId: null, detail: { title: request.title } });
  });
}
