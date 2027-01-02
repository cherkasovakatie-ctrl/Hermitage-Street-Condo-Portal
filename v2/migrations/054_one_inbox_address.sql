-- One address for everything. The portal says which senders it takes mail from, so all other mail stays in Gmail and only its sender's address is checked.
alter table public.associations add column inbox_one boolean not null default false;
create function app.inbox_knows(a uuid, sender text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.people p where p.association_id = a and lower(p.email) = lower(trim(sender))) or exists (select 1 from public.vendors v where v.association_id = a and v.email <> '' and lower(v.email) = lower(trim(sender)))
    or exists (select 1 from public.associations x where x.id = a and x.inbox_email <> '' and lower(x.inbox_email) = lower(trim(sender))) $$;
-- A first guess at the kind of message. Staff can file it anywhere. In a reply, only the subject counts, because replies often mention old problems.
create function app.mail_kind(subject text, body text) returns text language sql immutable set search_path = '' as $$
  select case when subject ~* '\m(receipts?|invoices?|bills?|statement|paid|payment)\M' then 'receipt'
    when subject ~* '\m(leak|leaks|leaking|broken|broke|repair|clog|clogged|burst|flooded|overflowing|sewage|smoke|sparks|gas smell|smell gas|no water|no hot water|not working|stuck|maintenance request)\M' then 'request'
    when subject !~* '^\s*(re|fwd?):' and body ~* '\m(leaking|is broken|needs repair|clogged|burst|overflowing|sewage|sparks|gas smell|smell gas|no water|no hot water|not working)\M' then 'request' else 'document' end $$;
create function public.takes_email_from(key text, sender text) returns boolean language plpgsql security definer set search_path = '' as $$ declare a uuid := app.inbox_of(key); begin
  if a is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.associations set inbox_one = true, inbox_on = true where id = a and not (inbox_one and inbox_on); return app.inbox_knows(a, sender); end $$;
create or replace function public.receive_email(key text, m jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a uuid := app.inbox_of(key); i uuid; who uuid; u uuid; units int; rel text; sender text := lower(trim(m->>'from')); c text := m->>'category'; ok boolean := coalesce((m->>'verified')::boolean,false); hot boolean; filed boolean := false; staff boolean; guess boolean := m->>'category' = 'auto'; about text := coalesce(m->>'subject',''); begin
  if a is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if (select count(*) from public.inbox_items where association_id = a and created_at > now() - interval '1 hour') >= 200 then raise exception 'Too many messages in one hour'; end if;
  if guess then
    if not app.inbox_knows(a, sender) then return jsonb_build_object('ignored', true); end if; c := app.mail_kind(about, coalesce(m->>'body',''));
  end if;
  if c not in ('request','receipt','document') then raise exception 'Unknown category'; end if;
  select min(p.id::text)::uuid into who from public.people p where p.association_id = a and lower(p.email) = sender having count(*) = 1;
  select count(distinct x.unit_id), min(x.unit_id::text)::uuid, min(x.relation) into units, u, rel from public.unit_people x where x.person_id = who and x.starts_on <= current_date and (x.ends_on is null or x.ends_on >= current_date); if units <> 1 then u := null; end if;
  staff := exists (select 1 from public.people p join public.memberships s on s.user_id = p.user_id where p.id = who and s.association_id = a and s.active and s.role in ('board','manager'));
  hot := c = 'request' and not (guess and staff) and coalesce(m->>'subject','') || ' ' || coalesce(m->>'body','') ~* '\m(urgent|emergency|leak|leaks|leaking|flood|flooded|flooding|burst|smoke|fire|sparks|sewage|overflowing|gas smell|smell gas|no water)\M';
  insert into public.inbox_items (association_id,message_id,received_at,from_email,from_name,subject,body,category,urgent,verified,file_count,person_id,unit_id) values (a, left(m->>'message_id',200), (m->>'received_at')::timestamptz, left(sender,200), left(coalesce(m->>'name',''),120), left(coalesce(m->>'subject',''),200), left(coalesce(m->>'body',''),8000), c, hot, ok, least(coalesce((m->>'files')::int,0),40), who, u) on conflict do nothing returning id into i;
  if i is null then return jsonb_build_object('duplicate', true); end if;
  update public.associations set inbox_on = true where id = a and not inbox_on;
  -- At the one address the kind is a guess, so a request files itself only when the subject names a problem and the sender is not staff.
  filed := c = 'request' and ok and u is not null and (not guess or (app.mail_kind(about,'') = 'request' and not staff));
  if filed then perform app.to_request(i, u, m->>'subject'); end if;
  return jsonb_build_object('item', i, 'association', a, 'urgent', hot, 'category', c, 'filed', filed, 'known', ok and who is not null, 'unit', (select label from public.units where id = u),
    'board', case when hot then coalesce((select jsonb_agg(distinct lower(z.email)) from public.memberships s join auth.users z on z.id = s.user_id where s.association_id = a and s.active and s.role in ('board','manager')),'[]') else '[]' end,
    'owners', case when filed and rel <> 'owner' then coalesce((select jsonb_agg(distinct lower(p.email)) from public.unit_people x join public.people p on p.id = x.person_id where x.unit_id = u and x.relation = 'owner' and p.email is not null and x.starts_on <= current_date and (x.ends_on is null or x.ends_on >= current_date)),'[]') else '[]' end); end $$;
revoke all on function app.inbox_knows(uuid,text), app.mail_kind(text,text), public.takes_email_from(text,text) from public, anon, authenticated; grant execute on function public.takes_email_from(text,text) to anon;

-- Pictures of the building, such as the garage, doors or fire extinguishers.
alter table public.documents drop constraint documents_folder_check, add constraint documents_folder_check check (folder in ('ccrs','bylaws','rules','minutes','budget_report','policy_statement','financials','insurance','contracts','reserve_study','elections','executive_session','unit_file','state_filings','taxes','backup','other','vendor_invoices','check_registers','bank_statements','canceled_checks','receipts','reimbursements','permits','amortization','photos'));
