-- Renovations inside one unit. The unit's owners decide who sees each one, so every read and write goes through these functions.
create table public.unit_projects (
  id uuid primary key default gen_random_uuid(), association_id uuid not null, unit_id uuid not null, title text not null check (length(title) between 1 and 120), finished_on date, exact text not null default 'day' check (exact in ('day','month','year')),
  contractor text not null default '' check (length(contractor) <= 120), cost_cents bigint check (cost_cents > 0), warranty_until date, note text not null default '' check (length(note) <= 500),
  share text not null default 'unit' check (share in ('unit','board','owners')), share_cost boolean not null default false, by_staff boolean not null default false, created_at timestamptz not null default now(),
  check (finished_on is not null or exact = 'day'), check (not by_staff or share <> 'unit'), unique (association_id,id), foreign key (association_id,unit_id) references public.units (association_id,id) on delete cascade);
create index on public.unit_projects (unit_id);
alter table public.unit_projects enable row level security; revoke all on public.unit_projects from anon, authenticated;
-- 3 changes it and sees everything, 2 sees the cost and receipts, 1 sees the rest, 0 sees nothing. Staff change only what staff entered.
create function app.unit_project_access(p uuid) returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select case when app.owns_unit(x.unit_id) or (x.by_staff and app.level(x.association_id,'units') = 2) then 3
    when (x.share = 'owners' and app.is_owner(x.association_id)) or (x.share in ('board','owners') and app.level(x.association_id,'units') >= 1) then case when x.share_cost then 2 else 1 end else 0 end
    from public.unit_projects x where x.id = p), 0) $$;
create function public.unit_renovations(a uuid) returns table (id uuid, unit_id uuid, title text, finished_on date, exact text, contractor text, cost_cents bigint, warranty_until date, note text, share text, share_cost boolean, access int) language sql stable security definer set search_path = '' as $$
  select x.id, x.unit_id, x.title, x.finished_on, x.exact, x.contractor, case when k.n >= 2 then x.cost_cents end, x.warranty_until, x.note, x.share, x.share_cost, k.n
  from public.unit_projects x cross join lateral (select app.unit_project_access(x.id) n) k where x.association_id = a and k.n > 0 order by x.finished_on desc nulls last, x.id $$;
create function public.save_unit_renovation(p uuid, u uuid, d jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare k uuid := p; a uuid; mine boolean; s text := d->>'share'; begin
  if k is not null then
    if app.unit_project_access(k) < 3 then raise exception 'Not allowed' using errcode = '42501'; end if; select x.unit_id into u from public.unit_projects x where x.id = k;
  end if;
  select association_id into a from public.units where id = u; mine := app.owns_unit(u);
  if a is null or not (mine or app.level(a,'units') = 2) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not mine and s = 'unit' then raise exception 'Only an owner of this unit can keep a renovation private'; end if;
  if k is null then insert into public.unit_projects (association_id,unit_id,title,by_staff,share) values (a,u,trim(d->>'title'),not mine,s) returning id into k; end if;
  update public.unit_projects x set title = trim(d->>'title'), finished_on = (d->>'finished_on')::date, exact = coalesce(d->>'exact','day'), contractor = coalesce(trim(d->>'contractor'),''), cost_cents = (d->>'cost_cents')::bigint, warranty_until = (d->>'warranty_until')::date,
    note = coalesce(trim(d->>'note'),''), share = s, share_cost = coalesce((d->>'share_cost')::boolean,false), by_staff = x.by_staff and not mine where x.id = k;
  return k;
end $$;
create function public.delete_unit_renovation(p uuid) returns void language plpgsql security definer set search_path = '' as $$ begin
  if app.unit_project_access(p) < 3 then raise exception 'Not allowed' using errcode = '42501'; end if; delete from public.unit_projects where id = p; end $$;
revoke all on function app.unit_project_access(uuid), public.unit_renovations(uuid), public.save_unit_renovation(uuid,uuid,jsonb), public.delete_unit_renovation(uuid) from public, anon;
grant execute on function app.unit_project_access(uuid), public.unit_renovations(uuid), public.save_unit_renovation(uuid,uuid,jsonb), public.delete_unit_renovation(uuid) to authenticated;

-- Receipts sit in their own folder, <association id>/renovations/<renovation id>/, which document staff cannot open unless the owner shares the cost.
alter table public.documents add column unit_project_id uuid, add foreign key (association_id,unit_project_id) references public.unit_projects (association_id,id) on delete cascade,
  add constraint receipt_is_kept_apart check (case when unit_project_id is null then split_part(storage_path,'/',2) <> 'renovations' else access = 'unit' and folder = 'unit_file' and split_part(storage_path,'/',2) = 'renovations' and split_part(storage_path,'/',3) = unit_project_id::text end);
create index on public.documents (unit_project_id);
grant select (unit_project_id), insert (unit_project_id) on public.documents to authenticated;
alter policy r on public.documents using (case when unit_project_id is not null then app.unit_project_access(unit_project_id) >= 2 else app.level(association_id,'documents') >= 1 or (access = 'members' and app.can_open_shared(association_id, folder)) or (access = 'unit' and app.owned_unit_on(unit_id, coalesce(document_date, created_at::date))) end);
alter policy i on public.documents with check (app.level(association_id,'documents') = 2 and unit_project_id is null);
alter policy u on public.documents using (app.level(association_id,'documents') = 2 and unit_project_id is null) with check (app.level(association_id,'documents') = 2 and unit_project_id is null);
alter policy d on public.documents using (app.level(association_id,'documents') = 2 and unit_project_id is null and not app.is_permanent(folder, created_at));
create policy receipt_add on public.documents for insert to authenticated with check (unit_project_id is not null and app.unit_project_access(unit_project_id) = 3);
create policy receipt_remove on public.documents for delete to authenticated using (unit_project_id is not null and app.unit_project_access(unit_project_id) = 3);
create or replace function app.can_write_documents(path text) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin return split_part(path,'/',2) <> 'renovations' and app.level(split_part(path,'/',1)::uuid,'documents') = 2; exception when invalid_text_representation then return false; end $$;
create function app.can_write_receipt(path text) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin return split_part(path,'/',2) = 'renovations' and app.unit_project_access(split_part(path,'/',3)::uuid) = 3 and exists (select 1 from public.unit_projects x where x.id = split_part(path,'/',3)::uuid and x.association_id::text = split_part(path,'/',1)); exception when invalid_text_representation then return false; end $$;
revoke all on function app.can_write_receipt(text) from public, anon; grant execute on function app.can_write_receipt(text) to authenticated;
create policy receipts_read on storage.objects for select to authenticated using (bucket_id = 'documents' and app.can_write_receipt(name));
create policy receipts_add on storage.objects for insert to authenticated with check (bucket_id = 'documents' and app.can_write_receipt(name));
create policy receipts_remove on storage.objects for delete to authenticated using (bucket_id = 'documents' and app.can_write_receipt(name));
