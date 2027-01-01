-- Photos and documents on a maintenance request. Whoever can read the request can open them: the unit's owners, the board and the manager.
create function app.request_access(r uuid) returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select case when app.level(q.association_id,'units') = 2 or app.owned_unit_on(q.unit_id, q.created_at::date) then 2 when app.level(q.association_id,'units') >= 1 then 1 else 0 end from public.maintenance_requests q where q.id = r), 0) $$;
revoke all on function app.request_access(uuid) from public, anon; grant execute on function app.request_access(uuid) to authenticated;
alter table public.maintenance_requests add unique (association_id,id);
alter table public.documents add column request_id uuid, add column added_by uuid default auth.uid() references auth.users on delete set null, add foreign key (association_id,request_id) references public.maintenance_requests (association_id,id) on delete cascade,
  drop constraint receipt_is_kept_apart, add constraint private_files_are_kept_apart check (num_nonnulls(unit_project_id,request_id) <= 1 and case
    when unit_project_id is not null then access = 'unit' and folder = 'unit_file' and split_part(storage_path,'/',2) = 'renovations' and split_part(storage_path,'/',3) = unit_project_id::text
    when request_id is not null then access = 'unit' and folder = 'unit_file' and split_part(storage_path,'/',2) = 'requests' and split_part(storage_path,'/',3) = request_id::text
    else split_part(storage_path,'/',2) not in ('renovations','requests') end);
create index on public.documents (request_id); create index on public.documents (added_by);
grant select (request_id,added_by), insert (request_id) on public.documents to authenticated;
alter policy r on public.documents using (case when unit_project_id is not null then app.unit_project_access(unit_project_id) >= 2 when request_id is not null then app.request_access(request_id) >= 1 else app.level(association_id,'documents') >= 1 or (access = 'members' and app.can_open_shared(association_id, folder)) or (access = 'unit' and app.owned_unit_on(unit_id, coalesce(document_date, created_at::date))) end);
alter policy i on public.documents with check (app.level(association_id,'documents') = 2 and unit_project_id is null and request_id is null);
alter policy u on public.documents using (app.level(association_id,'documents') = 2 and unit_project_id is null and request_id is null) with check (app.level(association_id,'documents') = 2 and unit_project_id is null and request_id is null);
alter policy d on public.documents using (app.level(association_id,'documents') = 2 and unit_project_id is null and request_id is null and not app.is_permanent(folder, created_at));
create policy request_file_add on public.documents for insert to authenticated with check (request_id is not null and app.request_access(request_id) = 2);
create policy request_file_remove on public.documents for delete to authenticated using (request_id is not null and (app.level(association_id,'units') = 2 or (added_by = (select auth.uid()) and app.request_access(request_id) = 2)));
create or replace function app.can_write_documents(path text) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin return split_part(path,'/',2) not in ('renovations','requests') and app.level(split_part(path,'/',1)::uuid,'documents') = 2; exception when invalid_text_representation then return false; end $$;
create function app.can_add_request_file(path text) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin return split_part(path,'/',2) = 'requests' and app.request_access(split_part(path,'/',3)::uuid) = 2 and exists (select 1 from public.maintenance_requests q where q.id = split_part(path,'/',3)::uuid and q.association_id::text = split_part(path,'/',1)); exception when invalid_text_representation then return false; end $$;
-- A file can be removed by staff or by the person who added it.
create function app.can_remove_request_file(path text) returns boolean language sql stable security definer set search_path = '' as $$
  select app.can_add_request_file(path) and not exists (select 1 from public.documents d where d.storage_path = path and d.added_by is distinct from auth.uid() and app.level(d.association_id,'units') < 2) $$;
revoke all on function app.can_add_request_file(text), app.can_remove_request_file(text) from public, anon; grant execute on function app.can_add_request_file(text), app.can_remove_request_file(text) to authenticated;
create policy request_files_read on storage.objects for select to authenticated using (bucket_id = 'documents' and app.can_add_request_file(name));
create policy request_files_add on storage.objects for insert to authenticated with check (bucket_id = 'documents' and app.can_add_request_file(name));
create policy request_files_remove on storage.objects for delete to authenticated using (bucket_id = 'documents' and app.can_remove_request_file(name));
