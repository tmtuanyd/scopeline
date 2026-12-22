import { AppError } from "@/domain/errors";
import { can, type Permission } from "@/domain/permissions";
import type { Actor } from "./actor";

/** First line of every service. The database policies are the second check, not a replacement for this one. */
export function authorize(actor: Actor, permission: Permission): void {
  if (!can(actor.role, permission)) throw new AppError("forbidden", "Your role does not allow this.");
}
