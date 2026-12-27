import "server-only";
import { and, count, desc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { AppError } from "@/domain/errors";
import type * as s from "@/domain/schemas";
import type { StaffActor } from "@/server/actor";
import { authorize } from "@/server/authorize";
import { isPaused, ownerDb, shareWorkspace, withActor } from "@/server/db/client";
import { apiKeys, memberships } from "@/server/db/schema";
import { findContexts, type Context } from "@/server/session";
import { hashToken, newToken } from "@/server/tokens";

export type ApiKey = { id: string; name: string; prefix: string; lastUsedAt: Date | null; createdAt: Date };

export async function listApiKeys(actor: StaffActor): Promise<ApiKey[]> {
  authorize(actor, "api_key:manage");
  return withActor(actor, (tx) =>
    tx.select({ id: apiKeys.id, name: apiKeys.name, prefix: apiKeys.prefix, lastUsedAt: apiKeys.lastUsedAt, createdAt: apiKeys.createdAt }).from(apiKeys).orderBy(desc(apiKeys.createdAt)),
  );
}

const MAX_KEYS = 10;

/** A key acts as the person who made it, with the same permissions. The token is shown once. */
export async function createApiKey(actor: StaffActor, input: z.output<typeof s.createApiKeyInput>): Promise<{ token: string }> {
  authorize(actor, "api_key:manage");
  return withActor(actor, async (tx) => {
    const [own] = await tx.select({ n: count() }).from(apiKeys);
    if ((own?.n ?? 0) >= MAX_KEYS) throw new AppError("conflict", `You can keep ${MAX_KEYS} keys. Delete one first.`);
    const { token, hash } = newToken("slk");
    await tx.insert(apiKeys).values({ orgId: actor.orgId, membershipId: actor.membershipId, name: input.name, prefix: token.slice(0, 10), tokenHash: hash });
    return { token };
  });
}

export async function deleteApiKey(actor: StaffActor, input: z.output<typeof s.apiKeyRef>): Promise<void> {
  authorize(actor, "api_key:manage");
  return withActor(actor, async (tx) => {
    await tx.delete(apiKeys).where(eq(apiKeys.id, input.apiKeyId));
  });
}

/** Finds who a key belongs to. Runs as the owner: the key is what tells us the tenant. */
export async function resolveApiKey(token: string): Promise<{ keyId: string; context: Context<StaffActor> }> {
  const invalid = new AppError("unauthenticated", "Send a valid API key as a bearer token.");
  const [key] = await ownerDb().select({ id: apiKeys.id, membershipId: apiKeys.membershipId }).from(apiKeys).where(eq(apiKeys.tokenHash, hashToken(token)));
  if (!key) throw invalid;
  const [context] = await findContexts(eq(memberships.id, key.membershipId));
  if (!context || context.actor.role === "client") throw invalid;
  // At most one write a minute per key: enough to spot an unused key.
  if (!context.workspace.pausedUntil) {
    await ownerDb().transaction(async (tx) => {
      await shareWorkspace(tx, context.actor.orgId);
      await tx.update(apiKeys).set({ lastUsedAt: sql`now()` }).where(and(
        eq(apiKeys.id, key.id), sql`not ${isPaused(context.actor.orgId)}`,
        sql`(${apiKeys.lastUsedAt} is null or ${apiKeys.lastUsedAt} < now() - interval '1 minute')`,
      ));
    });
  }
  return { keyId: key.id, context: { actor: context.actor, workspace: context.workspace } };
}
