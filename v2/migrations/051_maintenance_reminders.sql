-- Planned building maintenance. Owners read it; staff with edit access to units change it. A repeating item moves to its next date when it is marked done.
create table public.maintenance_reminders (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade, title text not null check (length(title) between 1 and 120),
  due_on date not null, month_only boolean not null default false, every_months int check (every_months between 1 and 120), unless text not null default '' check (length(unless) <= 200), note text not null default '' check (length(note) <= 500),
  last_done_on date, closed_on date, closed_reason text not null default '' check (length(closed_reason) <= 200), created_at timestamptz not null default now());
create index on public.maintenance_reminders (association_id,due_on);
alter table public.maintenance_reminders enable row level security; revoke all on public.maintenance_reminders from anon, authenticated; grant select, delete on public.maintenance_reminders to authenticated;
create trigger audit after insert or update or delete on public.maintenance_reminders for each row execute function app.audit();
create policy r on public.maintenance_reminders for select to authenticated using (app.is_owner(association_id) or app.level(association_id,'units') >= 1);
create policy i on public.maintenance_reminders for insert to authenticated with check (app.level(association_id,'units') = 2);
create policy u on public.maintenance_reminders for update to authenticated using (app.level(association_id,'units') = 2) with check (app.level(association_id,'units') = 2);
create policy d on public.maintenance_reminders for delete to authenticated using (app.level(association_id,'units') = 2);
grant insert (association_id,title,due_on,month_only,every_months,unless,note), update (title,due_on,month_only,every_months,unless,note,last_done_on,closed_on,closed_reason) on public.maintenance_reminders to authenticated;
