ALTER TABLE "subscriptions" ADD COLUMN "pending_pause_id" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "billing_customers" text[] DEFAULT '{}' NOT NULL;