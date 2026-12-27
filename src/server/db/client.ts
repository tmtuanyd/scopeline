import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { DrizzleQueryError, sql } from "drizzle-orm";
import { Pool } from "pg";
import { AppError } from "@/domain/errors";
import type { Actor } from "@/server/actor";
import { env } from "@/server/env";
import { log } from "@/server/log";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema> & { $client: Pool };
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// Kept on globalThis so a dev reload does not open a new pool each time.
const globalStore = globalThis as typeof globalThis & { scopelineDb?: Db; scopelineWaitingDbs?: Partial<Record<WaitingFor, Db>> };

/**
 * The table owner's connection. It bypasses row-level security, so only code that runs before a tenant is
 * known, or on behalf of none, may import it. ESLint holds the list of files that do.
 */
export function ownerDb(): Db {
  globalStore.scopelineDb ??= drizzle(createPool(), { schema });
  return globalStore.scopelineDb;
}

type WaitingFor = "checkout" | "webhook" | "recovery";
const NO_CONNECTION = "timeout exceeded when trying to connect"; // pg gives this error no code

/**
 * A transaction as the owner that stays open while Stripe answers. These have small pools of their own: when Stripe
 * is slow they run out of connections among themselves, and every page still gets one from the pool above. Webhooks
 * are apart from checkouts, so that a rush of customers cannot delay the news that one of them has paid.
 */
export async function whileStripeAnswers<T>(waitingFor: WaitingFor, work: (tx: Tx) => Promise<T>): Promise<T> {
  const pools = (globalStore.scopelineWaitingDbs ??= {});
  const db = (pools[waitingFor] ??= drizzle(waitingFor === "checkout" ? createPool(10, 50_000) : createPool(5), { schema }));
  try {
    return await db.transaction(work);
  } catch (error) {
    if (!(error instanceof Error) || error.message !== NO_CONNECTION) throw error;
    throw new AppError("unavailable", "Many plans are being changed right now. Yours has not changed. Try again in a minute.", {}, { cause: error });
  }
}

function createPool(max = 10, connectionTimeoutMillis = 5_000): Pool {
  const pool = new Pool({
    connectionString: env().DATABASE_URL,
    max,
    connectionTimeoutMillis,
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
 *
 * In a paused workspace the transaction is read-only. Postgres then refuses every write to every table, so a
 * service that is added later cannot forget the rule.
 */
export async function withActor<T>(actor: Actor, work: (tx: Tx) => Promise<T>): Promise<T> {
  const role = actor.role === "client" ? "scopeline_client" : "scopeline_staff";
  return ownerDb().transaction(async (tx) => {
    await shareWorkspace(tx, actor.orgId);
    await tx.execute(sql`select
      set_config('transaction_read_only', case when ${isPaused(actor.orgId)} then 'on' else 'off' end, true),
      set_config('role', ${role}, true),
      set_config('app.org_id', ${actor.orgId}, true),
      set_config('app.user_id', ${actor.userId}, true),
      set_config('app.membership_id', ${actor.membershipId}, true),
      set_config('app.client_id', ${actor.role === "client" ? actor.clientId : ""}, true),
      set_config('app.role', ${actor.role}, true)`);
    return work(tx);
  }).catch((error: unknown) => {
    throw isRefusedWrite(error) ? pausedError() : error;
  });
}

// Acquire before the pause check, in a separate statement so the check sees the latest commit.
export async function shareWorkspace(tx: Tx, orgId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended(${`pause:${orgId}`}, 0))`);
}

export const isPaused = (orgId: string) => sql`exists (select from ${schema.subscriptions} where ${schema.subscriptions.orgId} = ${orgId} and (${schema.subscriptions.pausedUntil} > now() or ${schema.subscriptions.pendingPauseId} is not null))`;

const READ_ONLY_TRANSACTION = "25006";
const isRefusedWrite = (error: unknown) => error instanceof DrizzleQueryError && error.cause !== undefined && "code" in error.cause && error.cause.code === READ_ONLY_TRANSACTION;

export const pausedError = () => new AppError("paused", "This workspace is paused. You can read everything, but nothing can be changed until it is back.");

/** For the few writes that run as the owner and so do not pass through withActor(). */
export async function refuseWhilePaused(tx: Tx, orgId: string): Promise<void> {
  await shareWorkspace(tx, orgId);
  const { rows } = await tx.execute<{ paused: boolean }>(sql`select ${isPaused(orgId)} as paused`);
  if (rows[0]?.paused) throw pausedError();
}

/**
 * Continues a client's transaction with the rights to update scope. Used once: a client's approval, already
 * recorded under the client's own rights, is applied to the agency's scope in the same transaction.
 */
export async function continueAsSystem(tx: Tx): Promise<void> {
  await tx.execute(sql`select set_config('role', 'scopeline_staff', true), set_config('app.role', 'system', true)`);
}
