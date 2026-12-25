import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { Pool } from "pg";
import type { Actor } from "@/server/actor";
import { env } from "@/server/env";
import { log } from "@/server/log";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema> & { $client: Pool };
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// Kept on globalThis so a dev reload does not open a new pool each time.
const globalStore = globalThis as typeof globalThis & { scopelineDb?: Db };

/**
 * The table owner's connection. It bypasses row-level security, so only code that runs before a tenant is
 * known, or on behalf of none, may import it. ESLint holds the list of files that do.
 */
export function ownerDb(): Db {
  globalStore.scopelineDb ??= drizzle(createPool(), { schema });
  return globalStore.scopelineDb;
}

function createPool(): Pool {
  const pool = new Pool({
    connectionString: env().DATABASE_URL,
    max: 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 10_000,
    idle_in_transaction_session_timeout: 15_000,
  });
  // A connection can drop between two queries, for instance while a transaction waits for Stripe. The next query
  // fails and its caller deals with it, but without these listeners Node would end the whole process first.
  pool.on("connect", (client) => client.on("error", (error) => log.warn("database connection lost", { error })));
  pool.on("error", () => {}); // the same loss, reported again for a connection that was idle
  return pool;
}

/**
 * Runs `work` in a transaction as a database role that owns nothing, with the actor's identity in
 * transaction-local settings. Every tenant query in the app goes through here. All of it is undone at
 * commit, so a pooled connection never carries one tenant's identity into another request.
 */
export function withActor<T>(actor: Actor, work: (tx: Tx) => Promise<T>): Promise<T> {
  const role = actor.role === "client" ? "scopeline_client" : "scopeline_staff";
  return ownerDb().transaction(async (tx) => {
    await tx.execute(sql`select
      set_config('role', ${role}, true),
      set_config('app.org_id', ${actor.orgId}, true),
      set_config('app.user_id', ${actor.userId}, true),
      set_config('app.membership_id', ${actor.membershipId}, true),
      set_config('app.client_id', ${actor.role === "client" ? actor.clientId : ""}, true),
      set_config('app.role', ${actor.role}, true)`);
    return work(tx);
  });
}

/**
 * Continues a client's transaction with the rights to update scope. Used once: a client's approval, already
 * recorded under the client's own rights, is applied to the agency's scope in the same transaction.
 */
export async function continueAsSystem(tx: Tx): Promise<void> {
  await tx.execute(sql`select set_config('role', 'scopeline_staff', true), set_config('app.role', 'system', true)`);
}
