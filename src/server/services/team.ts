import "server-only";
import { and, asc, count, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { AppError } from "@/domain/errors";
import { can, type Role } from "@/domain/permissions";
import type * as s from "@/domain/schemas";
import type { StaffActor } from "@/server/actor";
import { authorize } from "@/server/authorize";
import { ownerDb, refuseWhilePaused, withActor } from "@/server/db/client";
import { clients, costRates, invites, memberships, organizations, user } from "@/server/db/schema";
import { hashToken, newToken } from "@/server/tokens";
import { reservePlanRoom } from "./plan-limits";

export type Member = {
  id: string; name: string; email: string; role: Role; title: string; clientName: string | null; isActive: boolean;
  /** Undefined: the viewer may not see rates. Null: no rate has been set. */
  hourlyMinor: number | null | undefined;
};
export type PendingInvite = { id: string; email: string; role: Role; clientName: string | null; expiresAt: Date };
export type Team = { members: Member[]; invites: PendingInvite[] };

export async function getTeam(actor: StaffActor): Promise<Team> {
  authorize(actor, "team:read");
  return withActor(actor, async (tx) => {
    const rows = await tx
      .select({ id: memberships.id, name: user.name, email: user.email, role: memberships.role, title: memberships.title, clientName: clients.name, deactivatedAt: memberships.deactivatedAt })
      .from(memberships)
      .innerJoin(user, eq(user.id, memberships.userId))
      .leftJoin(clients, eq(clients.id, memberships.clientId))
      .orderBy(asc(memberships.role), asc(memberships.createdAt), asc(user.name));
    const seesRates = can(actor.role, "margin:read");
    const rates = seesRates
      ? await tx.selectDistinctOn([costRates.membershipId]).from(costRates).orderBy(costRates.membershipId, desc(costRates.effectiveFrom))
      : [];
    const rateByMember = new Map(rates.map((rate) => [rate.membershipId, rate.hourlyMinor]));
    const pending = can(actor.role, "team:manage")
      ? await tx
          .select({ id: invites.id, email: invites.email, role: invites.role, clientName: clients.name, expiresAt: invites.expiresAt })
          .from(invites)
          .leftJoin(clients, eq(clients.id, invites.clientId))
          .where(and(isNull(invites.acceptedAt), gt(invites.expiresAt, sql`now()`)))
          .orderBy(asc(invites.createdAt))
      : [];
    return {
      members: rows.map(({ deactivatedAt, ...row }) => ({ ...row, isActive: deactivatedAt === null, hourlyMinor: seesRates ? (rateByMember.get(row.id) ?? null) : undefined })),
      invites: pending,
    };
  });
}

/** Applies from today. Hours already logged keep the rate of their own day, so past margins do not move. */
export async function setCostRate(actor: StaffActor, input: z.output<typeof s.setCostRateInput>): Promise<void> {
  authorize(actor, "team:manage");
  return withActor(actor, async (tx) => {
    const [member] = await tx.select({ role: memberships.role }).from(memberships).where(eq(memberships.id, input.membershipId));
    if (!member || member.role === "client") throw new AppError("not_found", "This person is not on your team.");
    const [first] = await tx.select({ n: count() }).from(costRates).where(eq(costRates.membershipId, input.membershipId));
    // The first rate also covers hours logged before anyone entered it.
    const effectiveFrom = (first?.n ?? 0) === 0 ? "2000-01-01" : new Date().toISOString().slice(0, 10);
    await tx
      .insert(costRates)
      .values({ orgId: actor.orgId, membershipId: input.membershipId, hourlyMinor: input.hourlyMinor, effectiveFrom })
      .onConflictDoUpdate({ target: [costRates.membershipId, costRates.effectiveFrom], set: { hourlyMinor: input.hourlyMinor } });
  });
}

export async function setMemberActive(actor: StaffActor, input: { membershipId: string; isActive: boolean }): Promise<void> {
  authorize(actor, "team:manage");
  return withActor(actor, async (tx) => {
    if (input.membershipId === actor.membershipId) throw new AppError("conflict", "You cannot switch off your own access.");
    const [member] = await tx.select({ role: memberships.role, deactivatedAt: memberships.deactivatedAt }).from(memberships).where(eq(memberships.id, input.membershipId));
    if (!member) throw new AppError("not_found", "This person is not in your workspace.");
    if ((member.deactivatedAt === null) === input.isActive) return;
    if (input.isActive && member.role !== "client") await reservePlanRoom(tx, actor.orgId, "seats");
    await tx.update(memberships).set({ deactivatedAt: input.isActive ? null : new Date() }).where(eq(memberships.id, input.membershipId));
  });
}

const INVITE_DAYS = 7;
const MAX_OPEN_INVITES = 50;

/** Returns the link once. There is no email service, so the owner sends it themselves. */
export async function createInvite(actor: StaffActor, input: z.output<typeof s.createInviteInput>): Promise<{ token: string }> {
  authorize(actor, "team:manage");
  return withActor(actor, async (tx) => {
    const { email, access } = input;
    if (access.role === "client") {
      const [client] = await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, access.clientId));
      if (!client) throw new AppError("invalid", "Choose one of your clients.", { clientId: "Choose one of your clients" });
    } else {
      await reservePlanRoom(tx, actor.orgId, "seats");
    }
    const [open] = await tx.select({ n: count() }).from(invites).where(isNull(invites.acceptedAt));
    if ((open?.n ?? 0) >= MAX_OPEN_INVITES) throw new AppError("conflict", "Too many open invites. Cancel some first.");
    const { token, hash } = newToken("inv");
    await tx.insert(invites).values({
      orgId: actor.orgId, email, role: access.role, clientId: access.role === "client" ? access.clientId : null, tokenHash: hash, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
    });
    return { token };
  });
}

export async function cancelInvite(actor: StaffActor, input: z.output<typeof s.inviteRef>): Promise<void> {
  authorize(actor, "team:manage");
  return withActor(actor, async (tx) => {
    await tx.delete(invites).where(and(eq(invites.id, input.inviteId), isNull(invites.acceptedAt)));
  });
}

/* The invited person has no membership yet, so the two functions below run as the owner. */

export type InvitePreview = { workspaceName: string; email: string; role: Role };

export async function previewInvite(token: string): Promise<InvitePreview | null> {
  const [row] = await ownerDb()
    .select({ workspaceName: organizations.name, email: invites.email, role: invites.role })
    .from(invites)
    .innerJoin(organizations, eq(organizations.id, invites.orgId))
    .where(and(eq(invites.tokenHash, hashToken(token)), isNull(invites.acceptedAt), gt(invites.expiresAt, sql`now()`)));
  return row ?? null;
}

export async function acceptInvite(person: { id: string; email: string }, token: string): Promise<{ slug: string }> {
  return ownerDb().transaction(async (tx) => {
    // Claiming the row first means one link admits one person, however many times it is submitted.
    const [invite] = await tx
      .update(invites)
      .set({ acceptedAt: new Date() })
      .where(and(eq(invites.tokenHash, hashToken(token)), isNull(invites.acceptedAt), gt(invites.expiresAt, sql`now()`)))
      .returning();
    if (!invite) throw new AppError("not_found", "This invite has expired or was already used. Ask for a new one.");
    await refuseWhilePaused(tx, invite.orgId); // undoes the claim, so the link still works afterwards
    if (invite.email !== person.email.toLowerCase()) throw new AppError("forbidden", `This invite is for ${invite.email}. Sign in with that address.`);
    const [added] = await tx
      .insert(memberships)
      .values({ orgId: invite.orgId, userId: person.id, role: invite.role, clientId: invite.clientId })
      .onConflictDoNothing({ target: [memberships.orgId, memberships.userId] })
      .returning({ id: memberships.id });
    if (!added) throw new AppError("conflict", "You already belong to this workspace.");
    const [org] = await tx.select({ slug: organizations.slug }).from(organizations).where(eq(organizations.id, invite.orgId));
    if (!org) throw new AppError("not_found", "This workspace no longer exists.");
    return org;
  });
}
