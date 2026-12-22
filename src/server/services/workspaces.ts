import "server-only";
import { count, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { z } from "zod";
import { AppError } from "@/domain/errors";
import type * as s from "@/domain/schemas";
import { ownerDb } from "@/server/db/client";
import { memberships, organizations, subscriptions } from "@/server/db/schema";

const MAX_WORKSPACES_PER_USER = 5;

const slugify = (name: string) => name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "workspace";

/** Runs as the owner: the workspace and the first membership in it do not exist yet. */
export async function createWorkspace(userId: string, input: z.output<typeof s.createWorkspaceInput>): Promise<{ slug: string }> {
  return ownerDb().transaction(async (tx) => {
    const [own] = await tx.select({ n: count() }).from(memberships).where(eq(memberships.userId, userId));
    if ((own?.n ?? 0) >= MAX_WORKSPACES_PER_USER) throw new AppError("conflict", `One account can belong to ${MAX_WORKSPACES_PER_USER} workspaces.`);
    const [org] = await tx
      .insert(organizations)
      .values({ name: input.name, currency: input.currency, slug: `${slugify(input.name)}-${randomBytes(3).toString("hex")}` })
      .returning({ id: organizations.id, slug: organizations.slug });
    if (!org) throw new AppError("internal", "The workspace was not saved.");
    await tx.insert(memberships).values({ orgId: org.id, userId, role: "owner" });
    await tx.insert(subscriptions).values({ orgId: org.id, plan: "solo", provider: "demo" });
    return { slug: org.slug };
  });
}
