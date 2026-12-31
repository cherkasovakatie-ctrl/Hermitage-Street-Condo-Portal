-- Private file storage. Paths look like <association id>/<random id>/<file name>.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types) values ('documents','documents',false,20971520,array['application/pdf','image/png','image/jpeg','text/csv','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
create function app.can_write_documents(path text) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin return app.level(split_part(path,'/',1)::uuid,'documents') = 2; exception when invalid_text_representation then return false; end $$;
revoke all on function app.can_write_documents(text) from public, anon; grant execute on function app.can_write_documents(text) to authenticated;
-- A file opens only for people who may see its row in public.documents, or for staff who may manage documents.
create policy documents_read on storage.objects for select to authenticated using (bucket_id = 'documents' and (app.can_write_documents(name) or exists (select 1 from public.documents d where d.storage_path = objects.name)));
create policy documents_add on storage.objects for insert to authenticated with check (bucket_id = 'documents' and app.can_write_documents(name));
create policy documents_remove on storage.objects for delete to authenticated using (bucket_id = 'documents' and app.can_write_documents(name));
alter table public.documents add constraint file_belongs_to_association check (split_part(storage_path,'/',1) = association_id::text);
create unique index one_row_per_file on public.documents (storage_path);
create index on public.memberships (user_id);
create index on public.people (user_id);
create index on public.people (association_id);
create index on public.unit_people (person_id);
create index on public.invoices (unit_id, due_on);
create index on public.payments (unit_id, received_on);
create index on public.payment_allocations (invoice_id);
create index on public.audit_log (association_id, at desc);
