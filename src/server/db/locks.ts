import { sql } from "drizzle-orm";
import type { Tx } from "./client";

/**
 * Serialises a check-then-write until the end of the transaction: the board order or change order
 * numbering of one project, or the plan limits of one workspace. The app roles cannot lock rows they may not update, so this locks a name.
 */
export async function lockFor(tx: Tx, name: `board:${string}` | `plan:${string}` | `numbering:${string}`): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${name}, 0))`);
}
