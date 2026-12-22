"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { AppError } from "@/domain/errors";
import type { ActionResult } from "@/domain/result";
import { createWorkspaceInput } from "@/domain/schemas";
import { toResult } from "@/server/action";
import { parse } from "@/server/parse";
import { consumeRateLimit } from "@/server/rate-limit";
import { acceptInvite as acceptInviteService } from "@/server/services/team";
import { createWorkspace as createWorkspaceService } from "@/server/services/workspaces";
import { getSessionUser } from "@/server/session";

/* These run before the person belongs to a workspace, so they check the session only. */

async function requireUser() {
  const user = await getSessionUser();
  if (!user) throw new AppError("unauthenticated", "Your session has ended. Sign in again.");
  await consumeRateLimit(`account:${user.id}`, { limit: 20, windowSeconds: 3600 });
  return user;
}

export async function createWorkspace(input: z.input<typeof createWorkspaceInput>): Promise<ActionResult<never>> {
  const result = await toResult(async () => createWorkspaceService((await requireUser()).id, parse(createWorkspaceInput, input)));
  if (!result.ok) return result;
  redirect(`/w/${result.data.slug}?new=1`);
}

export async function acceptInvite(token: string): Promise<ActionResult<never>> {
  const result = await toResult(async () => acceptInviteService(await requireUser(), parse(z.string().max(200), token)));
  if (!result.ok) return result;
  redirect(`/w/${result.data.slug}`); // a client is sent on to the portal from there
}
