-- Email sent to the HOA's own address arrives here through a small script in the HOA's Gmail account. The script proves itself with a key; only a fingerprint of the key is stored.
update storage.buckets set allowed_mime_types = allowed_mime_types || array['image/heic','image/heif'] where id = 'documents';
alter table public.associations add column inbox_email text not null default '' check (inbox_email = '' or inbox_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'), add column inbox_on boolean not null default false; grant update (inbox_email) on public.associations to authenticated;
create table app.inbox_keys (association_id uuid primary key references public.associations on delete cascade, key_hash text not null, created_at timestamptz not null default now());
alter table app.inbox_keys enable row level security; revoke all on app.inbox_keys from public, anon, authenticated;
create table public.inbox_items (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade, message_id text not null, received_at timestamptz not null, from_email text not null, from_name text not null default '', subject text not null default '', body text not null default '',
  category text not null check (category in ('request','receipt','document')), urgent boolean not null default false, verified boolean not null default false, file_count int not null default 0, person_id uuid references public.people on delete set null, unit_id uuid references public.units on delete set null,
  status text not null default 'new' check (status in ('new','filed','dismissed')), request_id uuid references public.maintenance_requests on delete set null, outcome text not null default '', created_at timestamptz not null default now(), unique (association_id,message_id), unique (association_id,id));
create index on public.inbox_items (person_id); create index on public.inbox_items (unit_id); create index on public.inbox_items (request_id);
create table public.inbox_files (id uuid primary key default gen_random_uuid(), association_id uuid not null, item_id uuid not null, name text not null, storage_path text not null unique, foreign key (association_id,item_id) references public.inbox_items (association_id,id) on delete cascade);
create index on public.inbox_files (item_id);
do $$ declare t text; begin foreach t in array array['inbox_items','inbox_files'] loop execute format('alter table public.%I enable row level security; revoke all on public.%I from anon, authenticated; grant select on public.%I to authenticated; create policy r on public.%I for select to authenticated using (app.level(association_id,''units'') >= 1)', t, t, t, t); end loop; end $$;
-- Files that came by email keep their place in storage when they are filed.
alter table public.documents drop constraint private_files_are_kept_apart, add constraint private_files_are_kept_apart check (num_nonnulls(unit_project_id,request_id) <= 1 and case
  when unit_project_id is not null then access = 'unit' and folder = 'unit_file' and split_part(storage_path,'/',2) = 'renovations' and split_part(storage_path,'/',3) = unit_project_id::text
  when request_id is not null then access = 'unit' and folder = 'unit_file' and (split_part(storage_path,'/',2) = 'inbox' or (split_part(storage_path,'/',2) = 'requests' and split_part(storage_path,'/',3) = request_id::text))
  else split_part(storage_path,'/',2) not in ('renovations','requests') end);

create function public.create_inbox_key(a uuid) returns text language plpgsql security definer set search_path = '' as $$ declare k text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); begin
  if app.level(a,'settings') < 2 then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into app.inbox_keys values (a, encode(sha256(convert_to(k,'UTF8')),'hex'), now()) on conflict (association_id) do update set key_hash = excluded.key_hash, created_at = now(); return k; end $$;
create function app.inbox_of(key text) returns uuid language sql stable security definer set search_path = '' as $$ select association_id from app.inbox_keys where key_hash = encode(sha256(convert_to(coalesce(key,''),'UTF8')),'hex') $$;
create function app.to_request(i uuid, u uuid, what text) returns uuid language plpgsql security definer set search_path = '' as $$ declare m public.inbox_items; r uuid; begin
  select * into m from public.inbox_items where id = i for update;
  insert into public.maintenance_requests (association_id,unit_id,title,details,area,urgent,submitted_by) values (m.association_id, u, left(coalesce(nullif(trim(what),''),'Request by email'),120), left(m.body,3800) || E'\n\nSent by email from ' || m.from_email, 'unsure', m.urgent, (select user_id from public.people where id = m.person_id)) returning id into r;
  insert into public.documents (association_id,folder,title,document_date,access,unit_id,request_id,storage_path) select f.association_id, 'unit_file', f.name, m.received_at::date, 'unit', u, r, f.storage_path from public.inbox_files f where f.item_id = i;
  update public.inbox_items set status = 'filed', request_id = r, unit_id = u, outcome = 'Maintenance request' where id = i; return r; end $$;

-- A message from a person on file, which Gmail confirmed is really from them, becomes a request by itself. Everything else waits for the board or manager.
create function public.receive_email(key text, m jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a uuid := app.inbox_of(key); i uuid; who uuid; u uuid; units int; rel text; sender text := lower(trim(m->>'from')); c text := m->>'category'; ok boolean := coalesce((m->>'verified')::boolean,false); hot boolean; begin
  if a is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if (select count(*) from public.inbox_items where association_id = a and created_at > now() - interval '1 hour') >= 200 then raise exception 'Too many messages in one hour'; end if;
  if c not in ('request','receipt','document') then raise exception 'Unknown category'; end if;
  select min(p.id::text)::uuid into who from public.people p where p.association_id = a and lower(p.email) = sender having count(*) = 1;
  select count(distinct x.unit_id), min(x.unit_id::text)::uuid, min(x.relation) into units, u, rel from public.unit_people x where x.person_id = who and x.starts_on <= current_date and (x.ends_on is null or x.ends_on >= current_date); if units <> 1 then u := null; end if;
  hot := c = 'request' and coalesce(m->>'subject','') || ' ' || coalesce(m->>'body','') ~* '\m(urgent|emergency|leak|leaks|leaking|flood|flooded|flooding|burst|smoke|fire|sparks|sewage|overflowing|gas smell|smell gas|no water)\M';
  insert into public.inbox_items (association_id,message_id,received_at,from_email,from_name,subject,body,category,urgent,verified,file_count,person_id,unit_id) values (a, left(m->>'message_id',200), (m->>'received_at')::timestamptz, left(sender,200), left(coalesce(m->>'name',''),120), left(coalesce(m->>'subject',''),200), left(coalesce(m->>'body',''),8000), c, hot, ok, least(coalesce((m->>'files')::int,0),12), who, u) on conflict do nothing returning id into i;
  if i is null then return jsonb_build_object('duplicate', true); end if;
  update public.associations set inbox_on = true where id = a and not inbox_on;
  if c = 'request' and ok and u is not null then perform app.to_request(i, u, m->>'subject'); end if;
  return jsonb_build_object('item', i, 'association', a, 'urgent', hot, 'known', ok and who is not null, 'unit', (select label from public.units where id = u),
    'board', case when hot then coalesce((select jsonb_agg(distinct lower(z.email)) from public.memberships s join auth.users z on z.id = s.user_id where s.association_id = a and s.active and s.role in ('board','manager')),'[]') else '[]' end,
    'owners', case when c = 'request' and ok and rel <> 'owner' and u is not null then coalesce((select jsonb_agg(distinct lower(p.email)) from public.unit_people x join public.people p on p.id = x.person_id where x.unit_id = u and x.relation = 'owner' and p.email is not null and x.starts_on <= current_date and (x.ends_on is null or x.ends_on >= current_date)),'[]') else '[]' end); end $$;
create function public.receive_email_file(key text, item uuid, file text, path text) returns void language plpgsql security definer set search_path = '' as $$ declare m public.inbox_items; begin
  select * into m from public.inbox_items where id = item and association_id = app.inbox_of(key); if m.id is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if path not like m.association_id || '/inbox/' || m.id || '/%' or not exists (select 1 from storage.objects where bucket_id = 'documents' and name = path) then raise exception 'The file was not uploaded'; end if;
  insert into public.inbox_files (association_id,item_id,name,storage_path) values (m.association_id, m.id, left(coalesce(nullif(trim(file),''),'File'),120), path);
  if m.request_id is not null then insert into public.documents (association_id,folder,title,document_date,access,unit_id,request_id,storage_path) values (m.association_id,'unit_file',left(coalesce(nullif(trim(file),''),'File'),120),m.received_at::date,'unit',m.unit_id,m.request_id,path); end if; end $$;
-- The script may add files to a message it has just delivered, and to nothing else.
create function app.inbox_takes(path text) returns boolean language plpgsql stable security definer set search_path = '' as $$ begin
  return split_part(path,'/',2) = 'inbox' and exists (select 1 from public.inbox_items i where i.id = split_part(path,'/',3)::uuid and i.association_id::text = split_part(path,'/',1) and i.created_at > now() - interval '30 minutes' and (select count(*) from storage.objects o where o.bucket_id = 'documents' and o.name like i.association_id || '/inbox/' || i.id || '/%') < i.file_count); exception when invalid_text_representation then return false; end $$;
create policy inbox_add on storage.objects for insert to anon with check (bucket_id = 'documents' and app.inbox_takes(name));
create policy inbox_read on storage.objects for select to authenticated using (bucket_id = 'documents' and exists (select 1 from public.inbox_files f where f.storage_path = objects.name));

create function public.inbox_to_request(i uuid, u uuid, title text) returns uuid language plpgsql security definer set search_path = '' as $$ declare m public.inbox_items; begin
  select * into m from public.inbox_items where id = i; if m.id is null or app.level(m.association_id,'units') < 2 then raise exception 'Not allowed' using errcode = '42501'; end if;
  if m.status <> 'new' then raise exception 'This message was already filed'; end if; if not exists (select 1 from public.units where id = u and association_id = m.association_id) then raise exception 'Choose the unit'; end if; return app.to_request(i, u, title); end $$;
create function public.close_inbox_item(i uuid, how text) returns void language plpgsql security definer set search_path = '' as $$ declare m public.inbox_items; begin
  select * into m from public.inbox_items where id = i for update; if m.id is null or app.level(m.association_id,'units') < 2 then raise exception 'Not allowed' using errcode = '42501'; end if;
  if m.request_id is not null then raise exception 'This message is already a maintenance request'; end if;
  update public.inbox_items set status = case when how is null then 'new' when how = '' then 'dismissed' else 'filed' end, outcome = coalesce(how,'') where id = i; end $$;
revoke all on function app.inbox_of(text), app.to_request(uuid,uuid,text), app.inbox_takes(text), public.create_inbox_key(uuid), public.receive_email(text,jsonb), public.receive_email_file(text,uuid,text,text), public.inbox_to_request(uuid,uuid,text), public.close_inbox_item(uuid,text) from public, anon, authenticated;
grant usage on schema app to anon; grant execute on function app.inbox_takes(text), public.receive_email(text,jsonb), public.receive_email_file(text,uuid,text,text) to anon;
grant execute on function public.create_inbox_key(uuid), public.inbox_to_request(uuid,uuid,text), public.close_inbox_item(uuid,text) to authenticated;
