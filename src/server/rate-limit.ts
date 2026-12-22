import "server-only";
import { sql } from "drizzle-orm";
import { createHmac } from "node:crypto";
import { AppError } from "@/domain/errors";
import { ownerDb } from "./db/client";
import { env } from "./env";

/** Fixed window in one atomic upsert, so it holds across several server instances. */
export async function consumeRateLimit(bucket: string, options: { limit: number; windowSeconds: number }): Promise<void> {
  const result = await ownerDb().execute<{ count: number }>(sql`
    insert into rate_limits as r (bucket, window_start, count) values (${bucket}, now(), 1)
    on conflict (bucket) do update set
      count = case when r.window_start < now() - make_interval(secs => ${options.windowSeconds}) then 1 else r.count + 1 end,
      window_start = case when r.window_start < now() - make_interval(secs => ${options.windowSeconds}) then now() else r.window_start end
    returning count`);
  if ((result.rows[0]?.count ?? 0) > options.limit) {
    throw new AppError("rate_limited", "Too many requests. Wait a while and try again.");
  }
}

/** The address is only used to count, so it is stored as a keyed hash. */
export function clientBucket(prefix: string, headers: Headers): string {
  const address = headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  return `${prefix}:${createHmac("sha256", env().BETTER_AUTH_SECRET).update(address).digest("hex").slice(0, 32)}`;
}
