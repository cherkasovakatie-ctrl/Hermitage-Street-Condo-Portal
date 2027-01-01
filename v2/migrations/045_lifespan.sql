-- How long the work should last, which gives a date to plan its replacement. Staff can also hand a record over to the unit's owners alone.
alter table public.unit_projects add column lifespan_years int check (lifespan_years between 1 and 100);
alter table public.building_projects add column lifespan_years int check (lifespan_years between 1 and 100); grant insert (lifespan_years), update (lifespan_years) on public.building_projects to authenticated;
drop function public.unit_renovations(uuid);
create function public.unit_renovations(a uuid) returns table (id uuid, unit_id uuid, title text, finished_on date, exact text, contractor text, cost_cents bigint, warranty_until date, note text, share text, share_cost boolean, lifespan_years int, access int) language sql stable security definer set search_path = '' as $$
  select x.id, x.unit_id, x.title, x.finished_on, x.exact, x.contractor, case when k.n >= 2 then x.cost_cents end, x.warranty_until, x.note, x.share, x.share_cost, x.lifespan_years, k.n
  from public.unit_projects x cross join lateral (select app.unit_project_access(x.id) n) k where x.association_id = a and k.n > 0 order by x.finished_on desc nulls last, x.id $$;
create or replace function public.save_unit_renovation(p uuid, u uuid, d jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare k uuid := p; a uuid; mine boolean; s text := d->>'share'; begin
  if k is not null then
    if app.unit_project_access(k) < 3 then raise exception 'Not allowed' using errcode = '42501'; end if; select x.unit_id into u from public.unit_projects x where x.id = k;
  end if;
  select association_id into a from public.units where id = u; mine := app.owns_unit(u);
  if a is null or not (mine or app.level(a,'units') = 2) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if k is null then insert into public.unit_projects (association_id,unit_id,title,by_staff,share) values (a,u,trim(d->>'title'),not mine and s <> 'unit',s) returning id into k; end if;
  update public.unit_projects x set title = trim(d->>'title'), finished_on = (d->>'finished_on')::date, exact = coalesce(d->>'exact','day'), contractor = coalesce(trim(d->>'contractor'),''), cost_cents = (d->>'cost_cents')::bigint, warranty_until = (d->>'warranty_until')::date,
    lifespan_years = (d->>'lifespan_years')::int, note = coalesce(trim(d->>'note'),''), share = s, share_cost = coalesce((d->>'share_cost')::boolean,false), by_staff = x.by_staff and not mine and s <> 'unit' where x.id = k;
  return k;
end $$;
revoke all on function public.unit_renovations(uuid) from public, anon; grant execute on function public.unit_renovations(uuid) to authenticated;
