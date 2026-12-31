-- Each person's own choice of dashboard years. Nobody else can read or change it.
-- period: all, back:N (this year and N earlier years), or FIRST-LAST.
create table public.preferences (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  dashboard_period text not null default 'all' check (dashboard_period ~ '^(all|back:[0-9]{1,2}|[0-9]{4}-[0-9]{4})$'), dashboard_next_year boolean not null default true);
alter table public.preferences enable row level security;
revoke all on public.preferences from anon, authenticated; grant select, insert, update on public.preferences to authenticated;
create policy r on public.preferences for select to authenticated using (user_id = (select auth.uid()));
create policy i on public.preferences for insert to authenticated with check (user_id = (select auth.uid()));
create policy u on public.preferences for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
