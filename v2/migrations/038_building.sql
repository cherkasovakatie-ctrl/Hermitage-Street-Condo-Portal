-- What the building is made of and what has been done to it. Owners read it; staff with edit access to units change it.
create table public.building_facts (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade,
  topic text not null check (topic in ('basics','materials','systems','parking','amenities')), label text not null check (length(label) between 1 and 60), value text not null check (length(value) between 1 and 500), unique (association_id,label));
create table public.building_projects (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade,
  title text not null check (length(title) between 1 and 120), finished_on date, year_only boolean not null default false, contractor text not null default '', cost_cents bigint check (cost_cents > 0), warranty_until date, note text not null default '' check (length(note) <= 500),
  check (finished_on is not null or not year_only), unique (association_id,id));
alter table public.documents add column project_id uuid, add foreign key (association_id,project_id) references public.building_projects (association_id,id) on delete set null (project_id);
create index on public.documents (project_id);
grant select (project_id), insert (project_id), update (project_id) on public.documents to authenticated;
do $$ declare t text; begin foreach t in array array['building_facts','building_projects'] loop
  execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from anon, authenticated', t); execute format('grant select, delete on public.%I to authenticated', t);
  execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t);
  execute format('create policy r on public.%I for select to authenticated using (app.is_owner(association_id) or app.level(association_id,''units'') >= 1)', t);
  execute format('create policy i on public.%I for insert to authenticated with check (app.level(association_id,''units'') = 2)', t);
  execute format('create policy u on public.%I for update to authenticated using (app.level(association_id,''units'') = 2) with check (app.level(association_id,''units'') = 2)', t);
  execute format('create policy d on public.%I for delete to authenticated using (app.level(association_id,''units'') = 2)', t); end loop; end $$;
grant insert (association_id,topic,label,value), update (value) on public.building_facts to authenticated;
grant insert (association_id,title,finished_on,year_only,contractor,cost_cents,warranty_until,note), update (title,finished_on,year_only,contractor,cost_cents,warranty_until,note) on public.building_projects to authenticated;
