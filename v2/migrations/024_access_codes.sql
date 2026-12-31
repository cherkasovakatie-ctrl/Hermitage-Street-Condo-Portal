-- Gate and door codes. The code sits outside the public schema, so it can be read only through show_access_code, which records who opened it. The code itself is never copied into the audit log.
create table public.access_codes (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade, name text not null check (name <> ''), note text not null default '', changed_on date not null default current_date);
create table app.access_code_values (access_id uuid primary key references public.access_codes on delete cascade, code text not null check (code <> ''));
revoke all on app.access_code_values from public, anon, authenticated; alter table app.access_code_values enable row level security;
alter table public.access_codes enable row level security; revoke all on public.access_codes from anon, authenticated; grant select, delete on public.access_codes to authenticated;
create policy r on public.access_codes for select to authenticated using (app.is_owner(association_id) or app.level(association_id,'units') >= 1);
create policy d on public.access_codes for delete to authenticated using (app.level(association_id,'units') = 2);
create trigger audit after insert or update or delete on public.access_codes for each row execute function app.audit();

create function public.save_access_code(a uuid, access_id uuid, name text, note text, code text) returns uuid language plpgsql security definer set search_path = '' as $$
declare k uuid := access_id; begin
  if app.level(a,'units') <> 2 then raise exception 'You do not have permission to do that' using errcode = '42501'; end if;
  if k is null then
    if coalesce(trim(code),'') = '' then raise exception 'Enter the code'; end if;
    insert into public.access_codes (association_id,name,note) values (a, save_access_code.name, coalesce(save_access_code.note,'')) returning id into k;
  else
    update public.access_codes c set name = save_access_code.name, note = coalesce(save_access_code.note,''), changed_on = case when coalesce(trim(code),'') = '' then c.changed_on else current_date end where c.id = k and c.association_id = a;
    if not found then raise exception 'This code no longer exists'; end if;
  end if;
  if coalesce(trim(code),'') <> '' then insert into app.access_code_values values (k, trim(code)) on conflict on constraint access_code_values_pkey do update set code = excluded.code; end if;
  return k;
end $$;
create function public.show_access_code(access_id uuid) returns text language plpgsql security definer set search_path = '' as $$
declare a uuid; v text; begin
  select c.association_id, x.code into a, v from public.access_codes c join app.access_code_values x on x.access_id = c.id where c.id = show_access_code.access_id;
  if a is null or not (app.is_owner(a) or app.level(a,'units') >= 1) then raise exception 'You do not have permission to do that' using errcode = '42501'; end if;
  insert into public.audit_log (association_id,user_id,action,table_name,new_row) values (a, auth.uid(), 'view', 'access_codes', jsonb_build_object('id', show_access_code.access_id));
  return v;
end $$;
revoke all on function public.save_access_code(uuid,uuid,text,text,text), public.show_access_code(uuid) from public, anon; grant execute on function public.save_access_code(uuid,uuid,text,text,text), public.show_access_code(uuid) to authenticated;
