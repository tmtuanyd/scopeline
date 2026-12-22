export type StaffRole = "owner" | "member";
export type Role = StaffRole | "client";

/**
 * The only place that says who may do what. Services enforce it, the UI reads it to decide what to show,
 * and the row-level security policies in drizzle/0001_security.sql repeat it in the database.
 */
const PERMISSIONS = {
  "project:read": ["owner", "member", "client"],
  "project:manage": ["owner"],
  "scope:edit": ["owner"],
  "task:manage": ["owner", "member"],
  "time:log": ["owner", "member"],
  "time:delete_any": ["owner"],
  "request:create": ["client"],
  "request:resolve": ["owner", "member"],
  "change_order:draft": ["owner", "member"],
  "change_order:send": ["owner"],
  "change_order:decide": ["client"],
  "margin:read": ["owner"],
  "team:read": ["owner", "member"],
  "team:manage": ["owner"],
  "billing:manage": ["owner"],
  "api_key:manage": ["owner", "member"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  const allowed: readonly Role[] = PERMISSIONS[permission];
  return allowed.includes(role);
}
