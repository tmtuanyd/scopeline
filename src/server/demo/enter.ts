import "server-only";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { AppError } from "@/domain/errors";
import type { Role } from "@/domain/permissions";
import { auth } from "@/server/auth";
import { ownerDb } from "@/server/db/client";
import { memberships, user } from "@/server/db/schema";
import { env } from "@/server/env";
import { clientBucket, consumeRateLimit } from "@/server/rate-limit";
import { findContexts, getSessionUser, homeOf, type Workspace } from "@/server/session";
import { deleteDemo, provisionDemo } from "./provision";
import { demoEmail, PEOPLE, PERSONAS } from "./story";

/** The visitor's own demo workspace, if their session belongs to one that is still open. */
export async function currentDemo(): Promise<Workspace | null> {
  const visitor = await getSessionUser();
  if (!visitor) return null;
  const contexts = await findContexts(eq(memberships.userId, visitor.id));
  return contexts.find(({ workspace }) => workspace.isDemo)?.workspace ?? null;
}

/** Opens the visitor's demo as the chosen person, creating the workspace the first time. */
export async function enterDemo(persona: Role): Promise<string> {
  const existing = await currentDemo();
  return signInAs(persona, existing?.slug ?? (await createDemo()));
}

export async function restartDemo(persona: Role): Promise<string> {
  const existing = await currentDemo();
  const path = await signInAs(persona, await createDemo());
  if (existing) await deleteDemo(existing.id);
  return path;
}

async function createDemo(): Promise<string> {
  await consumeRateLimit(clientBucket("demo", await headers()), { limit: env().DEMO_PER_IP_PER_HOUR, windowSeconds: 3600 });
  return (await provisionDemo()).slug;
}

/** Callers pass a workspace the visitor just created or already belongs to, never one from the request. */
async function signInAs(persona: Role, slug: string): Promise<string> {
  const person = PERSONAS[persona];
  const [account] = await ownerDb().select({ id: user.id }).from(user).where(eq(user.email, demoEmail(person, slug)));
  const [context] = account ? await findContexts(eq(memberships.userId, account.id)) : [];
  if (!account || !context) throw new AppError("conflict", `You switched off access for ${PEOPLE[person].name}. Switch it on again in Team first.`);
  await auth().api.startDemoSession({ body: { userId: account.id }, headers: await headers() });
  return homeOf(context);
}
