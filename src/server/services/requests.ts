import "server-only";
import { and, count, desc, eq } from "drizzle-orm";
import type { z } from "zod";
import { AppError } from "@/domain/errors";
import type * as s from "@/domain/schemas";
import type { ClientActor, StaffActor } from "@/server/actor";
import { authorize } from "@/server/authorize";
import { withActor } from "@/server/db/client";
import { projects, requests } from "@/server/db/schema";
import { recordAudit } from "./audit";
import { insertTask } from "./tasks";

export type ClientRequest = typeof requests.$inferSelect;

export async function listRequests(actor: StaffActor, projectId: string): Promise<ClientRequest[]> {
  authorize(actor, "project:read");
  return withActor(actor, (tx) => tx.select().from(requests).where(eq(requests.projectId, projectId)).orderBy(desc(requests.createdAt)));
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
