-- Maintenance requests. Owners submit them for their own unit; the manager works on them. Tenants have no access and go through their owner.
create table public.maintenance_requests (
  id uuid primary key default gen_random_uuid(), association_id uuid not null, unit_id uuid not null, title text not null check (length(trim(title)) between 1 and 120), details text not null default '' check (length(details) <= 4000),
  area text not null default 'unsure' check (area in ('unit','common','unsure')), urgent boolean not null default false,
  status text not null default 'new' check (status in ('new','in_review','scheduled','done','declined','withdrawn')), scheduled_on date, submitted_by uuid default auth.uid() references auth.users on delete set null, created_at timestamptz not null default now(), closed_at timestamptz,
  foreign key (association_id,unit_id) references public.units (association_id,id) on delete cascade);
create index on public.maintenance_requests (unit_id); create index on public.maintenance_requests (submitted_by);
create table public.request_notes (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade, request_id uuid not null references public.maintenance_requests on delete cascade,
  body text not null check (length(trim(body)) between 1 and 4000), author uuid default auth.uid() references auth.users on delete set null, created_at timestamptz not null default now());
create index on public.request_notes (request_id); create index on public.request_notes (association_id); create index on public.request_notes (author);

-- Staff change the status and the date. An owner can only withdraw a request that is still open.
create function app.check_request() returns trigger language plpgsql set search_path = '' as $$ begin
  if (to_jsonb(new) - 'status' - 'scheduled_on' - 'closed_at' - 'submitted_by') <> (to_jsonb(old) - 'status' - 'scheduled_on' - 'closed_at' - 'submitted_by') then raise exception 'A request cannot be rewritten. Add a note instead'; end if;
  if current_user = 'authenticated' and app.level(old.association_id,'units') < 2 and not (old.status in ('new','in_review','scheduled') and new.status = 'withdrawn' and new.scheduled_on is not distinct from old.scheduled_on) then raise exception 'You can only withdraw an open request'; end if;
  new.closed_at := case when new.status in ('done','declined','withdrawn') then coalesce(old.closed_at, now()) end; return new;
end $$;
revoke all on function app.check_request() from public, anon;
create trigger check_request before update on public.maintenance_requests for each row execute function app.check_request();
do $$ declare t text; begin foreach t in array array['maintenance_requests','request_notes'] loop
  execute format('alter table public.%I enable row level security; revoke all on public.%I from anon, authenticated; grant select on public.%I to authenticated; create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t, t, t, t);
end loop; end $$;
grant insert (association_id,unit_id,title,details,area,urgent), update (status,scheduled_on) on public.maintenance_requests to authenticated;
grant insert (association_id,request_id,body) on public.request_notes to authenticated;
create policy r on public.maintenance_requests for select to authenticated using (app.level(association_id,'units') >= 1 or app.owned_unit_on(unit_id, created_at::date));
create policy i on public.maintenance_requests for insert to authenticated with check (app.level(association_id,'units') = 2 or app.owns_unit(unit_id));
create policy u on public.maintenance_requests for update to authenticated using (app.level(association_id,'units') = 2 or app.owned_unit_on(unit_id, created_at::date)) with check (app.level(association_id,'units') = 2 or app.owned_unit_on(unit_id, created_at::date));
create policy r on public.request_notes for select to authenticated using (exists (select 1 from public.maintenance_requests q where q.id = request_id));
create policy i on public.request_notes for insert to authenticated with check (exists (select 1 from public.maintenance_requests q where q.id = request_id and q.association_id = request_notes.association_id and (app.level(q.association_id,'units') >= 1 or app.owned_unit_on(q.unit_id, q.created_at::date))));
