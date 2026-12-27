ALTER TABLE "subscriptions" ADD COLUMN "pending_resume_seconds" integer;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "reminder_for" timestamp with time zone;