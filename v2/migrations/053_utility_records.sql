-- Utility bills and other files that owners keep for their own unit. A record with no unit belongs to the building's shared meters.
create table public.unit_records (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade, unit_id uuid, kind text not null check (kind in ('electric','gas','water','access','document')),
  title text not null default '' check (length(title) <= 120), provider text not null default '' check (length(provider) <= 120), starts_on date, ends_on date, usage numeric(12,2) check (usage >= 0), cost_cents bigint check (cost_cents >= 0),
  note text not null default '' check (length(note) <= 500), share text not null default 'unit' check (share in ('unit','board')), by_staff boolean not null default false, created_at timestamptz not null default now(),
  check (starts_on <= ends_on), check (kind not in ('electric','gas','water') or (starts_on is not null and ends_on is not null)), check (kind <> 'document' or title <> ''), check (not by_staff or share = 'board'), check (unit_id is not null or by_staff),
  unique (association_id,id), foreign key (association_id,unit_id) references public.units (association_id,id) on delete cascade);
create index on public.unit_records (unit_id);
-- 2 changes the record, 1 reads it, 0 sees nothing. A new owner does not see what an earlier owner added. Staff change only what staff entered.
create function app.record_level(a uuid, u uuid, share text, by_staff boolean, created timestamptz) returns int language sql stable security definer set search_path = '' as $$
  select case when by_staff and app.level(a,'units') = 2 then 2 when u is not null and app.owned_unit_on(u, created::date) then case when by_staff then 1 else 2 end
    when share = 'board' and app.level(a,'units') >= 1 then 1 else 0 end $$;
create function app.unit_record_level(r uuid) returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select app.record_level(x.association_id, x.unit_id, x.share, x.by_staff, x.created_at) from public.unit_records x where x.id = r), 0) $$;
revoke all on function app.record_level(uuid,uuid,text,boolean,timestamptz), app.unit_record_level(uuid) from public, anon;
grant execute on function app.record_level(uuid,uuid,text,boolean,timestamptz), app.unit_record_level(uuid) to authenticated;
alter table public.unit_records enable row level security; revoke all on public.unit_records from anon, authenticated;
grant select, delete on public.unit_records to authenticated;
grant insert (association_id,unit_id,kind,title,provider,starts_on,ends_on,usage,cost_cents,note,share,by_staff), update (kind,title,provider,starts_on,ends_on,usage,cost_cents,note,share) on public.unit_records to authenticated;
create policy r on public.unit_records for select to authenticated using (app.record_level(association_id,unit_id,share,by_staff,created_at) >= 1);
create policy i on public.unit_records for insert to authenticated with check (case when by_staff then app.level(association_id,'units') = 2 else app.owns_unit(unit_id) end);
create policy u on public.unit_records for update to authenticated using (app.record_level(association_id,unit_id,share,by_staff,created_at) = 2) with check (app.record_level(association_id,unit_id,share,by_staff,created_at) = 2);
create policy d on public.unit_records for delete to authenticated using (app.record_level(association_id,unit_id,share,by_staff,created_at) = 2);

-- Their files sit in <association id>/unit-records/<record id>/ and follow the record, not the permission for documents.
alter table public.documents add column unit_record_id uuid, add foreign key (association_id,unit_record_id) references public.unit_records (association_id,id) on delete cascade; create index on public.documents (unit_record_id);
grant select (unit_record_id), insert (unit_record_id) on public.documents to authenticated;
alter table public.documents drop constraint private_files_are_kept_apart, add constraint private_files_are_kept_apart check (num_nonnulls(unit_project_id,request_id,claim_id,unit_record_id) <= 1 and case
  when unit_project_id is not null then access = 'unit' and folder = 'unit_file' and split_part(storage_path,'/',2) = 'renovations' and split_part(storage_path,'/',3) = unit_project_id::text
  when request_id is not null then access = 'unit' and folder = 'unit_file' and (split_part(storage_path,'/',2) = 'inbox' or (split_part(storage_path,'/',2) = 'requests' and split_part(storage_path,'/',3) = request_id::text))
  when claim_id is not null then access = 'board' and folder = 'insurance' and split_part(storage_path,'/',2) = 'claims' and split_part(storage_path,'/',3) = claim_id::text
  when unit_record_id is not null then access = 'board' and folder = 'unit_file' and split_part(storage_path,'/',2) = 'unit-records' and split_part(storage_path,'/',3) = unit_record_id::text
  else split_part(storage_path,'/',2) not in ('renovations','requests','claims','unit-records') end);
alter policy r on public.documents using (case when unit_project_id is not null then app.unit_project_access(unit_project_id) >= 2 when request_id is not null then app.request_access(request_id) >= 1 when claim_id is not null then app.level(association_id,'claims') >= 1 when unit_record_id is not null then app.unit_record_level(unit_record_id) >= 1 else app.level(association_id,'documents') >= 1 or (access = 'members' and app.can_open_shared(association_id, folder)) or (access = 'unit' and app.owned_unit_on(unit_id, coalesce(document_date, created_at::date))) end);
alter policy i on public.documents with check (app.level(association_id,'documents') = 2 and unit_project_id is null and request_id is null and claim_id is null and unit_record_id is null);
alter policy u on public.documents using (app.level(association_id,'documents') = 2 and unit_project_id is null and request_id is null and claim_id is null and unit_record_id is null) with check (app.level(association_id,'documents') = 2 and unit_project_id is null and request_id is null and claim_id is null and unit_record_id is null);
alter policy d on public.documents using (app.level(association_id,'documents') = 2 and unit_project_id is null and request_id is null and claim_id is null and unit_record_id is null and not app.is_permanent(folder, created_at));
create policy unit_record_file_add on public.documents for insert to authenticated with check (unit_record_id is not null and app.unit_record_level(unit_record_id) = 2);
create policy unit_record_file_remove on public.documents for delete to authenticated using (unit_record_id is not null and app.unit_record_level(unit_record_id) = 2);
create or replace function app.can_write_documents(path text) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin return split_part(path,'/',2) not in ('renovations','requests','claims','unit-records') and app.level(split_part(path,'/',1)::uuid,'documents') = 2; exception when invalid_text_representation then return false; end $$;
create function app.can_write_unit_record(path text) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin return split_part(path,'/',2) = 'unit-records' and app.unit_record_level(split_part(path,'/',3)::uuid) = 2 and exists (select 1 from public.unit_records x where x.id = split_part(path,'/',3)::uuid and x.association_id::text = split_part(path,'/',1)); exception when invalid_text_representation then return false; end $$;
revoke all on function app.can_write_unit_record(text) from public, anon; grant execute on function app.can_write_unit_record(text) to authenticated;
create policy unit_record_files_read on storage.objects for select to authenticated using (bucket_id = 'documents' and app.can_write_unit_record(name));
create policy unit_record_files_add on storage.objects for insert to authenticated with check (bucket_id = 'documents' and app.can_write_unit_record(name));
create policy unit_record_files_remove on storage.objects for delete to authenticated using (bucket_id = 'documents' and app.can_write_unit_record(name));
