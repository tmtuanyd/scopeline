CREATE TABLE "subscription_repairs" (
	"subscription_id" text PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"kept_subscription_id" text NOT NULL,
	"overlap_from" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
alter table "subscription_repairs" enable row level security;
