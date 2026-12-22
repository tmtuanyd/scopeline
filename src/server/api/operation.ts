import "server-only";
import { z } from "zod";
import { AppError, ERROR_STATUS } from "@/domain/errors";
import type { Permission } from "@/domain/permissions";
import type { StaffActor } from "@/server/actor";
import { log } from "@/server/log";
import { consumeRateLimit } from "@/server/rate-limit";
import { resolveApiKey } from "@/server/services/api-keys";

const nothing = z.object({});

type Definition<P extends z.ZodType, Q extends z.ZodType, B extends z.ZodType, R extends z.ZodType> = {
  id: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  /** OpenAPI style: /projects/{projectId} */
  path: string;
  tag: "Projects" | "Scope items" | "Time entries" | "Change orders";
  summary: string;
  /** Shown in the documentation. The service that `handle` calls is what enforces it. */
  permission: Permission;
  params: P;
  query: Q;
  body: B | null;
  response: R | null;
  handle: (context: { actor: StaffActor; currency: string }, input: { params: z.output<P>; query: z.output<Q>; body: z.output<B> }) => Promise<z.input<R> | void>;
};

export type Operation = Omit<Definition<z.ZodType, z.ZodType, z.ZodType, z.ZodType>, "handle"> & {
  run: (request: Request, params: unknown) => Promise<Response>;
};

export const LIMIT_PER_MINUTE = 120;
const MAX_BODY_BYTES = 100_000;

/** One definition gives the route handler and its entry in the OpenAPI document, so they cannot drift. */
export function defineOperation<P extends z.ZodType = typeof nothing, Q extends z.ZodType = typeof nothing, B extends z.ZodType = typeof nothing, R extends z.ZodType = typeof nothing>(
  definition: Omit<Definition<P, Q, B, R>, "params" | "query" | "body" | "response"> & { params?: P; query?: Q; body?: B; response?: R },
): Operation {
  const { handle, ...rest } = definition;
  const params: z.ZodType = definition.params ?? nothing;
  const query: z.ZodType = definition.query ?? nothing;
  const body = definition.body ?? null;
  const response = definition.response ?? null;
  return {
    ...rest, params, query, body, response,
    async run(request, rawParams) {
      const { keyId, context } = await resolveApiKey(bearerToken(request));
      await consumeRateLimit(`api:${keyId}`, { limit: LIMIT_PER_MINUTE, windowSeconds: 60 });
      const input = {
        params: parse(params, rawParams) as z.output<P>,
        query: parse(query, Object.fromEntries(new URL(request.url).searchParams)) as z.output<Q>,
        body: parse(body ?? nothing, body ? await readJson(request) : {}) as z.output<B>,
      };
      const result = await handle({ actor: context.actor, currency: context.workspace.currency }, input);
      if (!response) return new Response(null, { status: 204 });
      // Parsing the answer drops any field the documented schema does not name.
      const payload = response.parse(JSON.parse(JSON.stringify(result)));
      return Response.json(payload, { status: definition.method === "POST" ? 201 : 200, headers: { "cache-control": "no-store" } });
    },
  };
}

function bearerToken(request: Request): string {
  const [scheme, token] = (request.headers.get("authorization") ?? "").split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) throw new AppError("unauthenticated", "Send a valid API key as a bearer token.");
  return token;
}

async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new AppError("invalid", "The request body is too large.");
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError("invalid", "The request body is not valid JSON.");
  }
}

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields = Object.fromEntries(result.error.issues.map((issue) => [issue.path.join(".") || "input", issue.message]).reverse());
  throw new AppError("invalid", result.error.issues[0]?.message ?? "Check the values you sent.", fields);
}

type RouteContext = { params: Promise<Record<string, string | string[] | undefined>> };

export function route(operation: Operation): (request: Request, context: RouteContext) => Promise<Response> {
  return async (request, context) => {
    const requestId = request.headers.get("x-request-id") ?? "none";
    const started = performance.now();
    const response = await operation.run(request, await context.params).catch((error: unknown) => toErrorResponse(error, requestId, operation.id));
    log.info("api request", { requestId, operation: operation.id, status: response.status, ms: Math.round(performance.now() - started) });
    return response;
  };
}

export const errorBody = z.object({
  error: z.object({
    code: z.enum(Object.keys(ERROR_STATUS) as [keyof typeof ERROR_STATUS]),
    message: z.string(),
    fields: z.record(z.string(), z.string()).describe("Messages by input field, when the problem is the input"),
    requestId: z.string(),
  }),
});

function toErrorResponse(error: unknown, requestId: string, operation: string): Response {
  if (!(error instanceof AppError)) log.error("api request failed", { requestId, operation, error });
  const known = error instanceof AppError ? error : new AppError("internal", "Something went wrong on our side.");
  const body: z.output<typeof errorBody> = { error: { code: known.code, message: known.message, fields: known.fields, requestId } };
  return Response.json(body, { status: ERROR_STATUS[known.code], headers: known.code === "rate_limited" ? { "retry-after": "60" } : {} });
}
