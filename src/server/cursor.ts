import type { z } from "zod";
import { AppError } from "@/domain/errors";

export type Page<T> = { items: T[]; nextCursor: string | null };

/** A cursor is opaque to callers but not secret, and it comes back as untrusted input. */
export const encodeCursor = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");

export function decodeCursor<T>(cursor: string | undefined, schema: z.ZodType<T>): T | null {
  if (cursor === undefined) return null;
  try {
    return schema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
  } catch {
    throw new AppError("invalid", "This page cursor is not valid. Start again from the first page.", { cursor: "Not a valid cursor" });
  }
}

/** Queries ask for one row more than the page, which tells whether another page exists. */
export function toPage<T>(rows: T[], limit: number, cursorOf: (row: T) => unknown): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > limit && last !== undefined ? encodeCursor(cursorOf(last)) : null };
}
