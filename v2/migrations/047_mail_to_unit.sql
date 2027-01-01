-- An emailed file that belongs to one unit moves into that unit's records. Staff then remove the copy in the HOA's inbox, unless a record still uses it.
create function app.can_remove_mail_file(path text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.inbox_files f join public.inbox_items i on i.id = f.item_id where f.storage_path = path and i.status = 'filed' and app.level(f.association_id,'units') = 2 and not exists (select 1 from public.documents d where d.storage_path = path)) $$;
revoke all on function app.can_remove_mail_file(text) from public, anon; grant execute on function app.can_remove_mail_file(text) to authenticated;
create policy inbox_remove on storage.objects for delete to authenticated using (bucket_id = 'documents' and app.can_remove_mail_file(name));
create policy d on public.inbox_files for delete to authenticated using (app.can_remove_mail_file(storage_path));
grant delete on public.inbox_files to authenticated;
