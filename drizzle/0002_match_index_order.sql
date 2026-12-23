DROP INDEX "audit_events_project_idx";--> statement-breakpoint
DROP INDEX "time_entries_recent_idx";--> statement-breakpoint
CREATE INDEX "audit_events_project_idx" ON "audit_events" USING btree ("org_id","project_id","id");--> statement-breakpoint
CREATE INDEX "time_entries_recent_idx" ON "time_entries" USING btree ("org_id","spent_on","id");