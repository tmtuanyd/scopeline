import { sql } from "drizzle-orm";
import type { Tx } from "./client";

/**
 * Serialises a check-then-write until the end of the transaction: the board order or change order
 * numbering of one project, or the plan limits of one workspace. The app roles cannot lock rows they may not update, so this locks a name.
 */
export async function lockFor(tx: Tx, name: `pause:${string}` | `board:${string}` | `plan:${string}` | `numbering:${string}`): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${name}, 0))`);
}

/**
 * For work that waits on another service. Whoever comes second is told so at once: queueing would hold a database
 * connection each, and a few impatient clicks would then stop every other request.
 */
export async function tryLockFor(tx: Tx, name: `checkout:${string}`): Promise<boolean> {
  const { rows } = await tx.execute<{ locked: boolean }>(sql`select pg_try_advisory_xact_lock(hashtextextended(${name}, 0)) as locked`);
  return rows[0]?.locked === true;
}
