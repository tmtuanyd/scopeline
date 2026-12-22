-- Tenant isolation. The application connects as the table owner but every request drops to one of
-- two roles that own nothing, so row-level security and column grants apply to all of its queries.
--   scopeline_staff   owners and team members of an agency
--   scopeline_client  a client's contact in the portal
do $$
begin
  if not exists (select from pg_roles where rolname = 'scopeline_staff') then
    create role scopeline_staff nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'scopeline_client') then
    create role scopeline_client nologin;
  end if;
end $$;
--> statement-breakpoint
grant scopeline_staff, scopeline_client to current_user;
--> statement-breakpoint
create schema app;
--> statement-breakpoint
-- Who is asking. Set per transaction by withActor(). Unset reads as null, and null matches no row.
create function app.org_id() returns uuid language sql stable
  as $$ select nullif(current_setting('app.org_id', true), '')::uuid $$;
--> statement-breakpoint
create function app.user_id() returns text language sql stable
  as $$ select nullif(current_setting('app.user_id', true), '') $$;
--> statement-breakpoint
create function app.membership_id() returns uuid language sql stable
  as $$ select nullif(current_setting('app.membership_id', true), '')::uuid $$;
--> statement-breakpoint
create function app.client_id() returns uuid language sql stable
  as $$ select nullif(current_setting('app.client_id', true), '')::uuid $$;
--> statement-breakpoint
-- 'owner', 'member', 'client', or 'system' for the scope update that follows a client's approval.
create function app.actor_role() returns text language sql stable
  as $$ select nullif(current_setting('app.role', true), '') $$;
--> statement-breakpoint
grant usage on schema app, public to scopeline_staff, scopeline_client;
--> statement-breakpoint
alter table "user" enable row level security;--> statement-breakpoint
alter table "session" enable row level security;--> statement-breakpoint
alter table "account" enable row level security;--> statement-breakpoint
alter table "verification" enable row level security;--> statement-breakpoint
alter table "auth_rate_limit" enable row level security;--> statement-breakpoint
alter table "webhook_events" enable row level security;--> statement-breakpoint
alter table "rate_limits" enable row level security;--> statement-breakpoint
alter table "organizations" enable row level security;--> statement-breakpoint
alter table "clients" enable row level security;--> statement-breakpoint
alter table "memberships" enable row level security;--> statement-breakpoint
alter table "cost_rates" enable row level security;--> statement-breakpoint
alter table "invites" enable row level security;--> statement-breakpoint
alter table "api_keys" enable row level security;--> statement-breakpoint
alter table "projects" enable row level security;--> statement-breakpoint
alter table "scope_items" enable row level security;--> statement-breakpoint
alter table "change_orders" enable row level security;--> statement-breakpoint
alter table "change_order_versions" enable row level security;--> statement-breakpoint
alter table "change_order_lines" enable row level security;--> statement-breakpoint
alter table "tasks" enable row level security;--> statement-breakpoint
alter table "time_entries" enable row level security;--> statement-breakpoint
alter table "requests" enable row level security;--> statement-breakpoint
alter table "audit_events" enable row level security;--> statement-breakpoint
alter table "subscriptions" enable row level security;--> statement-breakpoint

-- ---------------------------------------------------------------- staff
grant select on organizations, clients, memberships, projects, scope_items, change_orders,
  change_order_versions, change_order_lines, tasks, time_entries, requests, audit_events,
  subscriptions, cost_rates, invites, api_keys to scopeline_staff;
--> statement-breakpoint
grant select (id, name, email) on "user" to scopeline_staff;
--> statement-breakpoint
grant insert on clients, cost_rates, invites, api_keys, projects, scope_items, change_orders,
  change_order_versions, change_order_lines, tasks, time_entries, requests, audit_events to scopeline_staff;
--> statement-breakpoint
grant update on cost_rates, projects, scope_items, change_order_versions, change_order_lines,
  tasks, time_entries, requests to scopeline_staff;
--> statement-breakpoint
grant update (deactivated_at) on memberships to scopeline_staff;
--> statement-breakpoint
grant delete on invites, api_keys, scope_items, change_order_versions, change_order_lines, tasks, time_entries to scopeline_staff;
--> statement-breakpoint
grant usage on sequence audit_events_id_seq to scopeline_staff, scopeline_client;
--> statement-breakpoint
create policy staff_read on organizations for select to scopeline_staff using (id = (select app.org_id()));
--> statement-breakpoint
create policy staff_read on "user" for select to scopeline_staff
  using (exists (select from memberships m where m.user_id = "user".id and m.org_id = (select app.org_id())));
--> statement-breakpoint
create policy staff_read on clients for select to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint
create policy owner_insert on clients for insert to scopeline_staff
  with check (org_id = (select app.org_id()) and (select app.actor_role()) = 'owner');
--> statement-breakpoint
create policy staff_read on memberships for select to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint
create policy owner_update on memberships for update to scopeline_staff
  using (org_id = (select app.org_id()) and (select app.actor_role()) = 'owner');
--> statement-breakpoint
create policy owner_all on cost_rates to scopeline_staff
  using (org_id = (select app.org_id()) and (select app.actor_role()) = 'owner');
--> statement-breakpoint
create policy owner_all on invites to scopeline_staff
  using (org_id = (select app.org_id()) and (select app.actor_role()) = 'owner');
--> statement-breakpoint
create policy own_keys on api_keys to scopeline_staff
  using (org_id = (select app.org_id()) and membership_id = (select app.membership_id()));
--> statement-breakpoint
create policy staff_read on projects for select to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint
create policy owner_insert on projects for insert to scopeline_staff
  with check (org_id = (select app.org_id()) and (select app.actor_role()) = 'owner');
--> statement-breakpoint
create policy owner_update on projects for update to scopeline_staff
  using (org_id = (select app.org_id()) and (select app.actor_role()) in ('owner', 'system'));
--> statement-breakpoint
create policy staff_read on scope_items for select to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint
create policy owner_insert on scope_items for insert to scopeline_staff
  with check (org_id = (select app.org_id()) and (select app.actor_role()) in ('owner', 'system'));
--> statement-breakpoint
create policy owner_update on scope_items for update to scopeline_staff
  using (org_id = (select app.org_id()) and (select app.actor_role()) in ('owner', 'system'));
--> statement-breakpoint
create policy owner_delete_before_agreement on scope_items for delete to scopeline_staff
  using (org_id = (select app.org_id()) and (select app.actor_role()) = 'owner'
    and exists (select from projects p where p.id = project_id and p.scope_agreed_at is null));
--> statement-breakpoint
create policy staff_read on change_orders for select to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint
create policy staff_insert on change_orders for insert to scopeline_staff with check (org_id = (select app.org_id()));
--> statement-breakpoint
create policy staff_read on change_order_versions for select to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint
create policy staff_insert_draft on change_order_versions for insert to scopeline_staff
  with check (org_id = (select app.org_id()) and status = 'draft');
--> statement-breakpoint
-- Members may edit drafts, only an owner may send or withdraw, and nobody at the agency can record a client's decision.
create policy staff_update on change_order_versions for update to scopeline_staff
  using (org_id = (select app.org_id()))
  with check (org_id = (select app.org_id())
    and (status = 'draft' or (status in ('sent', 'withdrawn') and (select app.actor_role()) = 'owner')));
--> statement-breakpoint
create policy staff_delete_draft on change_order_versions for delete to scopeline_staff
  using (org_id = (select app.org_id()) and status = 'draft');
--> statement-breakpoint
create policy staff_read on change_order_lines for select to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint
create policy staff_insert on change_order_lines for insert to scopeline_staff with check (org_id = (select app.org_id()));
--> statement-breakpoint
create policy staff_update on change_order_lines for update to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint
create policy staff_delete_draft on change_order_lines for delete to scopeline_staff
  using (org_id = (select app.org_id())
    and exists (select from change_order_versions v where v.id = version_id and v.status = 'draft'));
--> statement-breakpoint
create policy staff_all on tasks to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint
create policy staff_read on time_entries for select to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint
create policy own_insert on time_entries for insert to scopeline_staff
  with check (org_id = (select app.org_id()) and membership_id = (select app.membership_id()));
--> statement-breakpoint
create policy own_update on time_entries for update to scopeline_staff
  using (org_id = (select app.org_id()) and membership_id = (select app.membership_id()));
--> statement-breakpoint
create policy own_or_owner_delete on time_entries for delete to scopeline_staff
  using (org_id = (select app.org_id())
    and (membership_id = (select app.membership_id()) or (select app.actor_role()) = 'owner'));
--> statement-breakpoint
create policy staff_all on requests to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint
create policy staff_read on audit_events for select to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint
create policy staff_insert on audit_events for insert to scopeline_staff
  with check (org_id = (select app.org_id()) and actor_role::text = (select app.actor_role()));
--> statement-breakpoint
create policy staff_read on subscriptions for select to scopeline_staff using (org_id = (select app.org_id()));
--> statement-breakpoint

-- ---------------------------------------------------------------- client portal
-- Column grants, not just row policies: hour budgets, estimates, internal notes, time and cost rates are
-- not readable by this role at all, so a careless portal query fails instead of leaking.
grant select (id, slug, name, currency, is_demo, expires_at) on organizations to scopeline_client;
--> statement-breakpoint
grant select on clients to scopeline_client;
--> statement-breakpoint
grant select (id, org_id, client_id, name, summary, due_on, scope_agreed_at, archived_at, created_at) on projects to scopeline_client;
--> statement-breakpoint
grant select (id, org_id, project_id, position, title, description, price_minor, changed_by_version_id) on scope_items to scopeline_client;
--> statement-breakpoint
grant select (id, org_id, project_id, scope_item_id, status) on tasks to scopeline_client;
--> statement-breakpoint
grant select on change_orders to scopeline_client;
--> statement-breakpoint
grant select (id, org_id, project_id, change_order_id, version, status, title, reason, sent_at, decided_at,
  decided_by_user_id, decided_by_name, decision_note, created_at) on change_order_versions to scopeline_client;
--> statement-breakpoint
grant update (status, decided_at, decided_by_user_id, decided_by_name, decision_note) on change_order_versions to scopeline_client;
--> statement-breakpoint
grant select (id, org_id, version_id, position, scope_item_id, title, price_minor) on change_order_lines to scopeline_client;
--> statement-breakpoint
grant select (id, org_id, project_id, title, body, created_by_name, status, change_order_id, created_at) on requests to scopeline_client;
--> statement-breakpoint
grant insert (org_id, project_id, title, body, created_by_name) on requests to scopeline_client;
--> statement-breakpoint
grant select, insert on audit_events to scopeline_client;
--> statement-breakpoint
create policy client_read on organizations for select to scopeline_client using (id = (select app.org_id()));
--> statement-breakpoint
create policy client_read on clients for select to scopeline_client
  using (org_id = (select app.org_id()) and id = (select app.client_id()));
--> statement-breakpoint
create policy client_read on projects for select to scopeline_client
  using (org_id = (select app.org_id()) and client_id = (select app.client_id()) and scope_agreed_at is not null);
--> statement-breakpoint
-- The subqueries below run under the policy above, so "a project this client may see" is defined once.
create policy client_read on scope_items for select to scopeline_client
  using (org_id = (select app.org_id()) and project_id in (select id from projects));
--> statement-breakpoint
create policy client_read on tasks for select to scopeline_client
  using (org_id = (select app.org_id()) and project_id in (select id from projects));
--> statement-breakpoint
create policy client_read on change_orders for select to scopeline_client
  using (org_id = (select app.org_id()) and exists (select from change_order_versions v where v.change_order_id = change_orders.id));
--> statement-breakpoint
create policy client_read on change_order_versions for select to scopeline_client
  using (org_id = (select app.org_id()) and status <> 'draft' and project_id in (select id from projects));
--> statement-breakpoint
create policy client_decide on change_order_versions for update to scopeline_client
  using (org_id = (select app.org_id()) and status = 'sent' and project_id in (select id from projects))
  with check (org_id = (select app.org_id()) and status in ('approved', 'declined') and decided_by_user_id = (select app.user_id()));
--> statement-breakpoint
create policy client_read on change_order_lines for select to scopeline_client
  using (org_id = (select app.org_id()) and version_id in (select id from change_order_versions));
--> statement-breakpoint
create policy client_read on requests for select to scopeline_client
  using (org_id = (select app.org_id()) and project_id in (select id from projects));
--> statement-breakpoint
create policy client_insert on requests for insert to scopeline_client
  with check (org_id = (select app.org_id()) and project_id in (select id from projects));
--> statement-breakpoint
create policy client_read on audit_events for select to scopeline_client
  using (org_id = (select app.org_id()) and client_visible and project_id in (select id from projects));
--> statement-breakpoint
create policy client_insert on audit_events for insert to scopeline_client
  with check (org_id = (select app.org_id()) and client_visible and actor_role = 'client' and project_id in (select id from projects));
--> statement-breakpoint

-- ---------------------------------------------------------------- rules that hold for every role, the owner included
create function app.guard_change_order_version() returns trigger language plpgsql as $$
begin
  if old.status in ('approved', 'declined', 'withdrawn') then
    raise exception 'Version % is % and can no longer change', old.version, old.status using errcode = 'SL001';
  end if;
  if old.status = 'sent' then
    if new.status not in ('approved', 'declined', 'withdrawn')
      or (new.title, new.reason, new.version, new.change_order_id, new.project_id, new.org_id)
        is distinct from (old.title, old.reason, old.version, old.change_order_id, old.project_id, old.org_id) then
      raise exception 'The terms of a sent version cannot change' using errcode = 'SL001';
    end if;
  elsif new.status not in ('draft', 'sent') then
    raise exception 'A draft must be sent before it can be %', new.status using errcode = 'SL001';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger guard_change_order_version before update on change_order_versions
  for each row execute function app.guard_change_order_version();
--> statement-breakpoint
create function app.guard_change_order_line() returns trigger language plpgsql as $$
begin
  -- FOR SHARE waits for a concurrent send, so a line cannot slip in after the client has seen the terms.
  if (select status from change_order_versions where id = new.version_id for share) is distinct from 'draft'
    or (tg_op = 'UPDATE' and new.version_id <> old.version_id) then
    raise exception 'Lines can only change while the change order is a draft' using errcode = 'SL001';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger guard_change_order_line before insert or update on change_order_lines
  for each row execute function app.guard_change_order_line();
--> statement-breakpoint
create function app.guard_agreed_scope() returns trigger language plpgsql as $$
begin
  if (select scope_agreed_at from projects where id = new.project_id for share) is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and (new.title, new.description, new.price_minor, new.budget_minutes, new.project_id)
    is not distinct from (old.title, old.description, old.price_minor, old.budget_minutes, old.project_id) then
    return new;
  end if;
  if (tg_op = 'UPDATE' and new.changed_by_version_id is not distinct from old.changed_by_version_id)
    or not exists (select from change_order_versions v
      where v.id = new.changed_by_version_id and v.project_id = new.project_id and v.status = 'approved') then
    raise exception 'Agreed scope only changes through an approved change order' using errcode = 'SL002';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger guard_agreed_scope before insert or update on scope_items
  for each row execute function app.guard_agreed_scope();
--> statement-breakpoint
create function app.guard_audit() returns trigger language plpgsql as $$
begin
  raise exception 'Audit events are append-only' using errcode = 'SL003';
end $$;
--> statement-breakpoint
create trigger guard_audit before update on audit_events for each row execute function app.guard_audit();
--> statement-breakpoint
-- A change order row can go only once its last version is gone, and only drafts can be deleted.
grant delete on change_orders to scopeline_staff;
--> statement-breakpoint
create policy staff_delete_empty on change_orders for delete to scopeline_staff
  using (org_id = (select app.org_id())
    and not exists (select from change_order_versions v where v.change_order_id = change_orders.id));
