import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { ErrorCode } from "@/domain/errors";
import { AppError } from "@/domain/errors";
import type { Actor, ClientActor, StaffActor } from "@/server/actor";
import { ownerDb } from "@/server/db/client";
import * as t from "@/server/db/schema";
import { provisionDemo } from "@/server/demo/provision";
import { demoEmail, type PersonKey } from "@/server/demo/story";
import { findContexts, type Workspace } from "@/server/session";

export type Tenant = {
  workspace: Workspace;
  owner: StaffActor;
  member: StaffActor;
  /** Harbour & Pine */
  client: ClientActor;
  /** Vale Cycling Club: another client of the same agency */
  otherClient: ClientActor;
  store: string;
  membershipSite: string;
  campaign: string;
};

/** A full copy of the demo story: the same data visitors get, so tests and demo cannot drift apart. */
export async function createTenant(): Promise<Tenant> {
  const { orgId, slug } = await provisionDemo();
  const actorOf = async (person: PersonKey) => {
    const [account] = await ownerDb().select({ id: t.user.id }).from(t.user).where(eq(t.user.email, demoEmail(person, slug)));
    const [context] = await findContexts(eq(t.memberships.userId, account?.id ?? ""));
    if (!context) throw new Error(`No context for ${person}`);
    return context;
  };
  const staff = (actor: Actor) => {
    if (actor.role === "client") throw new Error("Expected staff");
    return actor;
  };
  const client = (actor: Actor) => {
    if (actor.role !== "client") throw new Error("Expected a client");
    return actor;
  };
  const project = async (name: string) => {
    const [row] = await ownerDb().select({ id: t.projects.id }).from(t.projects).where(and(eq(t.projects.orgId, orgId), eq(t.projects.name, name)));
    return row?.id ?? "";
  };
  const owner = await actorOf("mara");
  return {
    workspace: owner.workspace,
    owner: staff(owner.actor),
    member: staff((await actorOf("priya")).actor),
    client: client((await actorOf("ellen")).actor),
    otherClient: client((await actorOf("owen")).actor),
    store: await project("Online store rebuild"),
    membershipSite: await project("Membership site"),
    campaign: await project("Spring campaign pages"),
  };
}

export async function sentVersion(tenant: Tenant): Promise<{ versionId: string; changeOrderId: string }> {
  const [row] = await ownerDb()
    .select({ versionId: t.changeOrderVersions.id, changeOrderId: t.changeOrderVersions.changeOrderId })
    .from(t.changeOrderVersions)
    .where(and(eq(t.changeOrderVersions.projectId, tenant.store), eq(t.changeOrderVersions.status, "sent")));
  if (!row) throw new Error("The story has no sent change order");
  return row;
}

export async function expectCode(work: Promise<unknown>, code: ErrorCode): Promise<void> {
  const error = await work.then(() => null, (reason: unknown) => reason);
  expect(error, `expected ${code}`).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

/** Postgres error code of a rejected query. Drizzle wraps the driver's error as the cause. */
export async function pgCode(work: Promise<unknown>): Promise<string> {
  const error = await work.then(() => null, (reason: unknown) => reason);
  const cause = error instanceof Error ? error.cause : null;
  return cause instanceof Error && "code" in cause ? String(cause.code) : `no database error: ${String(error)}`;
}

export const newId = (): string => randomUUID();
