import { createHash, timingSafeEqual } from "node:crypto";
import { maintainBilling } from "@/server/billing/maintenance";
import { deleteExpiredDemos } from "@/server/demo/provision";
import { env } from "@/server/env";
import { log } from "@/server/log";

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Deletes expired demo workspaces. New demos do this too; the schedule covers quiet days. */
export async function GET(request: Request): Promise<Response> {
  const secret = env().CRON_SECRET;
  const given = request.headers.get("authorization") ?? "";
  if (!secret || !timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) return new Response("Not found", { status: 404 });
  const deleted = await deleteExpiredDemos();
  log.info("demo cleanup", { deleted });
  return Response.json({ deleted, billing: await maintainBilling() });
}
