import type { ErrorCode } from "./errors";

export type ActionError = { code: ErrorCode; message: string; fields: Record<string, string>; requestId: string };
export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: ActionError };
