import { sql } from "drizzle-orm";
import { ownerDb } from "@/server/db/client";
import { log } from "@/server/log";

export const dynamic = "force-dynamic";

/** For the load balancer or uptime check: ready means the database answers. */
export async function GET(): Promise<Response> {
  const started = performance.now();
  try {
    await ownerDb().execute(sql`select 1`);
    return Response.json({ status: "ok", databaseMs: Math.round(performance.now() - started) });
  } catch (error) {
    log.error("health check failed", { error });
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
