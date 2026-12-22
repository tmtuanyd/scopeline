import type { z } from "zod";
import { AppError } from "@/domain/errors";

/** Validates untrusted input once, where it enters. Everything behind this trusts the type. */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields = Object.fromEntries(result.error.issues.map((issue) => [issue.path.join(".") || "input", issue.message]).reverse());
  throw new AppError("invalid", result.error.issues[0]?.message ?? "Check the values you sent.", fields);
}
