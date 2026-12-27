import "server-only";
import { and, eq, gt, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { AppError } from "@/domain/errors";
import { can, type Permission } from "@/domain/permissions";
import type { Actor, ClientActor, StaffActor } from "./actor";
import { recoverPause } from "./billing/stripe";
import { auth } from "./auth";
import { ownerDb } from "./db/client";
import * as t from "./db/schema";

export type Workspace = { id: string; slug: string; name: string; currency: string; isDemo: boolean; expiresAt: Date | null; /** Null unless it is paused now. */ pausedUntil: Date | null };
export type Context<A extends Actor = Actor> = { actor: A; workspace: Workspace };

export const getSessionUser = cache(async (): Promise<{ id: string; name: string; email: string } | null> => {
  const session = await auth().api.getSession({ headers: await headers() });
  return session && { id: session.user.id, name: session.user.name, email: session.user.email };
});

/** Runs as the owner because no tenant is known yet: this query is what decides the tenant. */
export async function findContexts(where: SQL): Promise<Context[]> {
  const rows = await ownerDb()
    .select({ membership: t.memberships, workspace: t.organizations, userName: t.user.name, pending: t.subscriptions.pendingPauseId, pausedUntil: t.subscriptions.pausedUntil })
    .from(t.memberships)
    .innerJoin(t.organizations, eq(t.organizations.id, t.memberships.orgId))
    .innerJoin(t.user, eq(t.user.id, t.memberships.userId))
    .leftJoin(t.subscriptions, and(eq(t.subscriptions.orgId, t.organizations.id), or(isNotNull(t.subscriptions.pendingPauseId), gt(t.subscriptions.pausedUntil, sql`now()`))))
    .where(and(where, isNull(t.memberships.deactivatedAt), or(isNull(t.organizations.expiresAt), gt(t.organizations.expiresAt, sql`now()`))))
    .orderBy(t.memberships.createdAt);
  for (const row of rows) {
    if (row.pending) row.pausedUntil = await recoverPause(row.workspace.id).catch(() => row.pausedUntil);
  }
  return rows.map(({ membership, workspace, userName, pausedUntil }) => {
    const identity = { userId: membership.userId, userName, membershipId: membership.id, orgId: workspace.id };
    const { id, slug, name, currency, isDemo, expiresAt } = workspace;
    return { actor: toActor(identity, membership), workspace: { id, slug, name, currency, isDemo, expiresAt, pausedUntil } };
  });
}

function toActor(identity: Omit<StaffActor, "role">, membership: typeof t.memberships.$inferSelect): Actor {
  if (membership.role !== "client") return { ...identity, role: membership.role };
  if (!membership.clientId) throw new Error("A client membership has no client"); // ruled out by a check constraint
  return { ...identity, role: "client", clientId: membership.clientId };
}

const contextFor = cache(async (slug: string): Promise<Context> => {
  const user = await getSessionUser();
  if (!user) throw new AppError("unauthenticated", "Your session has ended. Sign in again.");
  const [context] = await findContexts(sql`${t.memberships.userId} = ${user.id} and ${t.organizations.slug} = ${slug}`);
  // The same answer for "does not exist" and "not yours", so workspace addresses cannot be probed.
  if (!context) throw new AppError("not_found", "This workspace does not exist, or you have no access to it.");
  return context;
});

const isStaff = (context: Context): context is Context<StaffActor> => context.actor.role !== "client";
const isClient = (context: Context): context is Context<ClientActor> => context.actor.role === "client";

export async function staffContext(slug: string): Promise<Context<StaffActor>> {
  const context = await contextFor(slug);
  if (!isStaff(context)) throw new AppError("forbidden", "This is the agency side of the workspace.");
  return context;
}

export async function clientContext(slug: string): Promise<Context<ClientActor>> {
  const context = await contextFor(slug);
  if (!isClient(context)) throw new AppError("forbidden", "Only the client can do this.");
  return context;
}

/* Pages turn the same errors into navigation. */

async function pageContext(slug: string, side: "/w" | "/portal"): Promise<Context> {
  try {
    return await contextFor(slug);
  } catch (error) {
    if (error instanceof AppError && error.code === "unauthenticated") redirect(`/sign-in?next=${encodeURIComponent(`${side}/${slug}`)}`);
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  }
}

export async function requireStaffPage(slug: string): Promise<Context<StaffActor>> {
  const context = await pageContext(slug, "/w");
  return isStaff(context) ? context : redirect(`/portal/${slug}`);
}

export async function requireClientPage(slug: string): Promise<Context<ClientActor>> {
  const context = await pageContext(slug, "/portal");
  return isClient(context) ? context : redirect(`/w/${slug}`);
}

/** What the interface offers. The server decides again when it is used. */
export const mayChange = ({ actor, workspace }: Context, permission: Permission): boolean => workspace.pausedUntil === null && can(actor.role, permission);

export const homeOf = ({ actor, workspace }: Context): string => (actor.role === "client" ? `/portal/${workspace.slug}` : `/w/${workspace.slug}`);
