import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const id = () => uuid("id").primaryKey().defaultRandom();
const instant = (name: string) => timestamp(name, { withTimezone: true });
/** Money is always an integer number of minor units (cents). */
const money = (name: string) => bigint(name, { mode: "number" });

/* ---------- Identity (owned by Better Auth) ---------- */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: instant("updated_at").notNull().defaultNow(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: instant("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: instant("access_token_expires_at"),
    refreshTokenExpiresAt: instant("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: instant("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

export const authRateLimit = pgTable("auth_rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

/* ---------- Tenancy ---------- */

export const roleEnum = pgEnum("role", ["owner", "member", "client"]);
export const planEnum = pgEnum("plan", ["solo", "studio", "agency"]);

export const organizations = pgTable(
  "organizations",
  {
    id: id(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    currency: text("currency").notNull().default("USD"),
    isDemo: boolean("is_demo").notNull().default(false),
    expiresAt: instant("expires_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("organizations_demo_expiry_idx").on(t.expiresAt).where(sql`${t.isDemo}`),
    check("organizations_demo_expires", sql`${t.isDemo} = (${t.expiresAt} is not null)`),
  ],
);

/** Every tenant table repeats org_id, and foreign keys include it, so a row cannot point into another tenant. */
const orgId = () =>
  uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" });

export const clients = pgTable(
  "clients",
  { id: id(), orgId: orgId(), name: text("name").notNull(), createdAt: createdAt() },
  (t) => [unique("clients_org_id_key").on(t.orgId, t.id)],
);

export const memberships = pgTable(
  "memberships",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: roleEnum("role").notNull(),
    clientId: uuid("client_id"),
    title: text("title").notNull().default(""),
    /** Access is switched off rather than deleted, so logged hours keep their author. */
    deactivatedAt: instant("deactivated_at"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("memberships_org_id_key").on(t.orgId, t.id),
    unique("memberships_org_user_key").on(t.orgId, t.userId),
    index("memberships_user_idx").on(t.userId),
    foreignKey({ columns: [t.orgId, t.clientId], foreignColumns: [clients.orgId, clients.id], name: "memberships_client_fk" }).onDelete("cascade"),
    check("memberships_client_role", sql`(${t.role} = 'client') = (${t.clientId} is not null)`),
  ],
);

/** Internal cost per hour. A new row per change keeps the margin of past work stable. */
export const costRates = pgTable(
  "cost_rates",
  {
    orgId: orgId(),
    membershipId: uuid("membership_id").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    hourlyMinor: money("hourly_minor").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.membershipId, t.effectiveFrom] }),
    foreignKey({ columns: [t.orgId, t.membershipId], foreignColumns: [memberships.orgId, memberships.id], name: "cost_rates_membership_fk" }).onDelete("cascade"),
    check("cost_rates_positive", sql`${t.hourlyMinor} >= 0`),
  ],
);

export const invites = pgTable(
  "invites",
  {
    id: id(),
    orgId: orgId(),
    email: text("email").notNull(),
    role: roleEnum("role").notNull(),
    clientId: uuid("client_id"),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: instant("expires_at").notNull(),
    acceptedAt: instant("accepted_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("invites_org_idx").on(t.orgId),
    foreignKey({ columns: [t.orgId, t.clientId], foreignColumns: [clients.orgId, clients.id], name: "invites_client_fk" }).onDelete("cascade"),
    check("invites_client_role", sql`(${t.role} = 'client') = (${t.clientId} is not null)`),
  ],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: id(),
    orgId: orgId(),
    membershipId: uuid("membership_id").notNull(),
    name: text("name").notNull(),
    prefix: text("prefix").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    lastUsedAt: instant("last_used_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("api_keys_org_idx").on(t.orgId),
    foreignKey({ columns: [t.orgId, t.membershipId], foreignColumns: [memberships.orgId, memberships.id], name: "api_keys_membership_fk" }).onDelete("cascade"),
  ],
);

/* ---------- Projects and scope ---------- */

export const projects = pgTable(
  "projects",
  {
    id: id(),
    orgId: orgId(),
    clientId: uuid("client_id").notNull(),
    name: text("name").notNull(),
    summary: text("summary").notNull().default(""),
    dueOn: date("due_on"),
    /** Null while the scope is still being priced. Once set, only an approved change order can alter the scope. */
    scopeAgreedAt: instant("scope_agreed_at"),
    archivedAt: instant("archived_at"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("projects_org_id_key").on(t.orgId, t.id),
    index("projects_org_client_idx").on(t.orgId, t.clientId),
    foreignKey({ columns: [t.orgId, t.clientId], foreignColumns: [clients.orgId, clients.id], name: "projects_client_fk" }).onDelete("cascade"),
  ],
);

export const changeOrders = pgTable(
  "change_orders",
  {
    id: id(),
    orgId: orgId(),
    projectId: uuid("project_id").notNull(),
    number: integer("number").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("change_orders_org_id_key").on(t.orgId, t.id),
    unique("change_orders_project_number_key").on(t.projectId, t.number),
    foreignKey({ columns: [t.orgId, t.projectId], foreignColumns: [projects.orgId, projects.id], name: "change_orders_project_fk" }).onDelete("cascade"),
  ],
);

export const changeOrderStatusEnum = pgEnum("change_order_status", ["draft", "sent", "approved", "declined", "withdrawn"]);

/** The terms live on a version. A sent version never changes its terms; a decided one never changes at all. */
export const changeOrderVersions = pgTable(
  "change_order_versions",
  {
    id: id(),
    orgId: orgId(),
    projectId: uuid("project_id").notNull(),
    changeOrderId: uuid("change_order_id").notNull(),
    version: integer("version").notNull(),
    status: changeOrderStatusEnum("status").notNull().default("draft"),
    title: text("title").notNull(),
    reason: text("reason").notNull().default(""),
    internalNote: text("internal_note").notNull().default(""),
    sentAt: instant("sent_at"),
    decidedAt: instant("decided_at"),
    decidedByUserId: text("decided_by_user_id"),
    decidedByName: text("decided_by_name"),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("change_order_versions_org_id_key").on(t.orgId, t.id),
    unique("change_order_versions_number_key").on(t.changeOrderId, t.version),
    uniqueIndex("change_order_versions_one_open_idx").on(t.changeOrderId).where(sql`${t.status} in ('draft', 'sent')`),
    index("change_order_versions_project_idx").on(t.orgId, t.projectId),
    foreignKey({ columns: [t.orgId, t.changeOrderId], foreignColumns: [changeOrders.orgId, changeOrders.id], name: "change_order_versions_order_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.orgId, t.projectId], foreignColumns: [projects.orgId, projects.id], name: "change_order_versions_project_fk" }).onDelete("cascade"),
    check("change_order_versions_decided", sql`(${t.status} in ('approved', 'declined')) = (${t.decidedAt} is not null)`),
  ],
);

export const scopeItems = pgTable(
  "scope_items",
  {
    id: id(),
    orgId: orgId(),
    projectId: uuid("project_id").notNull(),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    priceMinor: money("price_minor").notNull(),
    budgetMinutes: integer("budget_minutes").notNull(),
    /** The approved version that last changed price or budget. A trigger requires it once scope is agreed. */
    changedByVersionId: uuid("changed_by_version_id"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("scope_items_org_id_key").on(t.orgId, t.id),
    unique("scope_items_project_id_key").on(t.projectId, t.id),
    index("scope_items_project_idx").on(t.orgId, t.projectId, t.position),
    foreignKey({ columns: [t.orgId, t.projectId], foreignColumns: [projects.orgId, projects.id], name: "scope_items_project_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.orgId, t.changedByVersionId], foreignColumns: [changeOrderVersions.orgId, changeOrderVersions.id], name: "scope_items_version_fk" }),
    check("scope_items_amounts", sql`${t.priceMinor} >= 0 and ${t.budgetMinutes} > 0`),
  ],
);

export const changeOrderLines = pgTable(
  "change_order_lines",
  {
    id: id(),
    orgId: orgId(),
    versionId: uuid("version_id").notNull(),
    position: integer("position").notNull(),
    /** Null means the line adds a new scope item; otherwise it extends this one. */
    scopeItemId: uuid("scope_item_id"),
    title: text("title").notNull(),
    priceMinor: money("price_minor").notNull(),
    budgetMinutes: integer("budget_minutes").notNull(),
  },
  (t) => [
    unique("change_order_lines_item_once_key").on(t.versionId, t.scopeItemId),
    index("change_order_lines_version_idx").on(t.orgId, t.versionId, t.position),
    foreignKey({ columns: [t.orgId, t.versionId], foreignColumns: [changeOrderVersions.orgId, changeOrderVersions.id], name: "change_order_lines_version_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.orgId, t.scopeItemId], foreignColumns: [scopeItems.orgId, scopeItems.id], name: "change_order_lines_scope_item_fk" }).onDelete("cascade"),
    check("change_order_lines_amounts", sql`${t.priceMinor} >= 0 and ${t.budgetMinutes} > 0`),
  ],
);

/* ---------- Work ---------- */

export const taskStatusEnum = pgEnum("task_status", ["todo", "doing", "review", "done"]);

export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    orgId: orgId(),
    projectId: uuid("project_id").notNull(),
    scopeItemId: uuid("scope_item_id").notNull(),
    title: text("title").notNull(),
    status: taskStatusEnum("status").notNull().default("todo"),
    position: integer("position").notNull(),
    estimateMinutes: integer("estimate_minutes").notNull(),
    assigneeId: uuid("assignee_id"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("tasks_org_id_key").on(t.orgId, t.id),
    index("tasks_board_idx").on(t.orgId, t.projectId, t.status, t.position),
    index("tasks_scope_item_idx").on(t.scopeItemId),
    foreignKey({ columns: [t.orgId, t.projectId], foreignColumns: [projects.orgId, projects.id], name: "tasks_project_fk" }).onDelete("cascade"),
    // Same project, not just same tenant: a task cannot be charged to another project's scope.
    foreignKey({ columns: [t.projectId, t.scopeItemId], foreignColumns: [scopeItems.projectId, scopeItems.id], name: "tasks_scope_item_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.orgId, t.assigneeId], foreignColumns: [memberships.orgId, memberships.id], name: "tasks_assignee_fk" }),
    check("tasks_estimate", sql`${t.estimateMinutes} > 0`),
  ],
);

export const timeEntries = pgTable(
  "time_entries",
  {
    /** Generated by the caller, so a retried request cannot log the same hours twice. */
    id: uuid("id").primaryKey(),
    orgId: orgId(),
    taskId: uuid("task_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    minutes: integer("minutes").notNull(),
    spentOn: date("spent_on").notNull(),
    note: text("note").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [
    // Covers the budget roll-up: minutes per task are read from the index alone.
    index("time_entries_task_idx").on(t.orgId, t.taskId, t.membershipId, t.spentOn, t.minutes),
    // Ascending on purpose: read backwards it matches ORDER BY … DESC. Drizzle writes .desc() as DESC NULLS LAST, which does not.
    index("time_entries_recent_idx").on(t.orgId, t.spentOn, t.id),
    foreignKey({ columns: [t.orgId, t.taskId], foreignColumns: [tasks.orgId, tasks.id], name: "time_entries_task_fk" }),
    foreignKey({ columns: [t.orgId, t.membershipId], foreignColumns: [memberships.orgId, memberships.id], name: "time_entries_membership_fk" }).onDelete("cascade"),
    check("time_entries_minutes", sql`${t.minutes} between 1 and 1440`),
  ],
);

export const requestStatusEnum = pgEnum("request_status", ["open", "in_scope", "change_order"]);

/** Something a client asked for. It is resolved by a task inside the scope or by a change order. */
export const requests = pgTable(
  "requests",
  {
    id: id(),
    orgId: orgId(),
    projectId: uuid("project_id").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    createdByName: text("created_by_name").notNull(),
    status: requestStatusEnum("status").notNull().default("open"),
    changeOrderId: uuid("change_order_id"),
    taskId: uuid("task_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("requests_project_idx").on(t.orgId, t.projectId, t.createdAt),
    foreignKey({ columns: [t.orgId, t.projectId], foreignColumns: [projects.orgId, projects.id], name: "requests_project_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.orgId, t.changeOrderId], foreignColumns: [changeOrders.orgId, changeOrders.id], name: "requests_change_order_fk" }),
    foreignKey({ columns: [t.orgId, t.taskId], foreignColumns: [tasks.orgId, tasks.id], name: "requests_task_fk" }),
    check("requests_change_order", sql`(${t.status} = 'change_order') = (${t.changeOrderId} is not null)`),
  ],
);

/* ---------- Audit and billing ---------- */

/** Append-only: the application roles hold INSERT and SELECT, never UPDATE or DELETE. */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    orgId: orgId(),
    projectId: uuid("project_id"),
    changeOrderId: uuid("change_order_id"),
    actorName: text("actor_name").notNull(),
    actorRole: roleEnum("actor_role").notNull(),
    action: text("action").notNull(),
    detail: jsonb("detail").$type<Record<string, string | number>>().notNull().default({}),
    clientVisible: boolean("client_visible").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_events_project_idx").on(t.orgId, t.projectId, t.id),
    foreignKey({ columns: [t.orgId, t.projectId], foreignColumns: [projects.orgId, projects.id], name: "audit_events_project_fk" }).onDelete("cascade"),
  ],
);

export const subscriptions = pgTable("subscriptions", {
  orgId: uuid("org_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  plan: planEnum("plan").notNull().default("solo"),
  provider: text("provider", { enum: ["demo", "stripe"] }).notNull(),
  status: text("status").notNull().default("active"),
  stripeCustomerId: text("stripe_customer_id").unique(),
  stripeSubscriptionId: text("stripe_subscription_id").unique(),
  /** While this lies ahead the workspace can only be read. It ends by the clock, so nothing has to run on that day. */
  pausedUntil: instant("paused_until"),
  /** Committed separately before changing Stripe. Cleared after a fresh read under the checkout lock. */
  pendingPauseId: text("pending_pause_id"),
  pendingResumeSeconds: integer("pending_resume_seconds"),
  resumeReview: text("resume_review"),
  reminderFor: instant("reminder_for"),
  /** Also remember customers whose subscription lost the webhook ranking. */
  billingCustomers: text("billing_customers").array().notNull().default([]),
  /** When Stripe charges next. After a pause this is later than the pause's end by the days that were already paid. */
  nextChargeAt: instant("next_charge_at"),
  updatedAt: instant("updated_at").notNull().defaultNow(),
});

/**
 * One row per surplus subscription, written before it is cancelled. Once it is cancelled Stripe no longer shows
 * two, so without this row a run that died before the refund would leave nothing to find. No foreign key: what is
 * owed to a customer outlives their workspace.
 */
export const subscriptionRepairs = pgTable("subscription_repairs", {
  subscriptionId: text("subscription_id").primaryKey(),
  orgId: uuid("org_id").notNull(),
  keptSubscriptionId: text("kept_subscription_id").notNull(),
  /** When the kept one started. What was paid for time after this was paid twice. */
  overlapFrom: instant("overlap_from").notNull(),
  createdAt: createdAt(),
  /** Set after the last refund. */
  finishedAt: instant("finished_at"),
});

/* ---------- Infrastructure ---------- */

/** One row per processed webhook event id. The primary key is what makes a redelivery a no-op. */
export const webhookEvents = pgTable("webhook_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  processedAt: instant("processed_at").notNull().defaultNow(),
});

export const rateLimits = pgTable("rate_limits", {
  bucket: text("bucket").primaryKey(),
  windowStart: instant("window_start").notNull(),
  count: integer("count").notNull(),
});
