import "server-only";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { AppError } from "@/domain/errors";
import type { ActionResult } from "@/domain/result";
import { pausedError } from "./db/client";
import type { ClientActor, StaffActor } from "./actor";
import { log } from "./log";
import { parse } from "./parse";
import { consumeRateLimit } from "./rate-limit";
import { requestId } from "./request-id";
import { clientContext, staffContext, type Context } from "./session";

const WRITES_PER_MINUTE = 120;

/** Turns thrown errors into the shared error contract. Unknown ones are logged and never shown. */
export async function toResult<T>(work: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    const id = await requestId();
    if (error instanceof AppError) {
      if (error.cause) log.warn("action refused", { requestId: id, code: error.code, error: error.cause });
      return { ok: false, error: { code: error.code, message: error.message, fields: error.fields, requestId: id } };
    }
    log.error("action failed", { requestId: id, error });
    return { ok: false, error: { code: "internal", message: `Something went wrong on our side. Reference: ${id.slice(0, 8)}`, fields: {}, requestId: id } };
  }
}

type Action<S extends z.ZodType, T> = (slug: string, input: z.input<S>) => Promise<ActionResult<T>>;

function contextAction<A extends StaffActor | ClientActor>(getContext: (slug: string) => Promise<Context<A>>) {
  return <S extends z.ZodType, T>(schema: S, run: (context: Context<A>, input: z.output<S>) => Promise<T>, { whilePaused = false } = {}): Action<S, T> =>
    async (slug, input) =>
      toResult(async () => {
        const context = await getContext(slug);
        await consumeRateLimit(`write:${context.actor.userId}`, { limit: WRITES_PER_MINUTE, windowSeconds: 60 });
        if (context.workspace.pausedUntil && !whilePaused) throw pausedError();
        const data = await run(context, parse(schema, input));
        revalidatePath("/", "layout"); // the response carries the page's new state with it
        return data;
      });
}

/** Wraps a service as a server action: session, role side, rate limit, validation, error contract, refresh. */
export const staffAction = contextAction<StaffActor>(staffContext);
export const clientAction = contextAction<ClientActor>(clientContext);
