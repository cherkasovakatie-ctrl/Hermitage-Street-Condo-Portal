-- Files brought in from a spreadsheet or a bank. Each import can be undone as one step, and nothing is deleted from the ledger.
create table public.imports (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade,
  kind text not null check (kind in ('ledger','bank')), file_name text not null check (length(file_name) between 1 and 200), row_count int not null check (row_count > 0),
  created_at timestamptz not null default clock_timestamp(), undone_at timestamptz,
  account_id uuid, balance_cents bigint, balance_on date, foreign key (association_id,account_id) references public.accounts (association_id,id), check ((balance_cents is null) = (balance_on is null)), unique (association_id,id));
alter table public.entries add column import_id uuid, add foreign key (association_id,import_id) references public.imports (association_id,id);
create index on public.entries (import_id);
-- A bank transaction waits here until staff match it to a record or post it. Money in is positive.
create table public.bank_lines (
  id uuid primary key default gen_random_uuid(), association_id uuid not null, import_id uuid not null, account_id uuid not null,
  posted_on date not null, description text not null check (length(description) between 1 and 300), amount_cents bigint not null check (amount_cents <> 0), seq int not null,
  entry_id uuid, payment_id uuid, note text check (note <> ''), created_at timestamptz not null default clock_timestamp(),
  check (num_nonnulls(entry_id,payment_id,note) <= 1), unique (account_id,posted_on,amount_cents,description,seq), unique (account_id,entry_id), unique (payment_id),
  foreign key (association_id,import_id) references public.imports (association_id,id) on delete cascade, foreign key (association_id,account_id) references public.accounts (association_id,id),
  foreign key (association_id,entry_id) references public.entries (association_id,id), foreign key (association_id,payment_id) references public.payments (association_id,id));
create index on public.bank_lines (import_id); create index on public.bank_lines (entry_id);

create function public.import_entries(a uuid, file text, items jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare i uuid; n int := jsonb_array_length(items);
begin
  if app.level(a,'transactions') < 2 then raise exception 'Not allowed' using errcode = '42501'; end if;
  if n not between 1 and 20000 then raise exception 'Import between 1 and 20,000 entries at a time'; end if;
  if exists (select 1 from jsonb_array_elements(items) e where (e->>'on')::date > current_date + 1) then raise exception 'The date is in the future'; end if;
  if exists (select 1 from jsonb_array_elements(items) e where jsonb_array_length(e->'lines') < 2
     or (select sum((l->>'debit')::bigint) is distinct from sum((l->>'credit')::bigint) from jsonb_array_elements(e->'lines') l)) then raise exception 'Debits and credits must be equal'; end if;
  insert into public.imports (association_id,kind,file_name,row_count) values (a,'ledger',left(file,200),n) returning id into i;
  create temp table incoming on commit drop as select gen_random_uuid() id, e from jsonb_array_elements(items) e;
  insert into public.entries (id,association_id,entry_date,description,reference,import_id) select id, a, (e->>'on')::date, trim(e->>'what'), coalesce(trim(e->>'ref'),''), i from incoming;
  insert into public.entry_lines select a, x.id, o::int, (l->>'account')::uuid, (l->>'debit')::bigint, (l->>'credit')::bigint from incoming x, jsonb_array_elements(x.e->'lines') with ordinality t(l,o);
  drop table incoming;
  return i;
end $$;

-- Returns how many lines were new. A line already imported from an overlapping statement is skipped.
create function public.import_bank(a uuid, acct uuid, file text, items jsonb, balance bigint default null, balance_date date default null) returns int language plpgsql security definer set search_path = '' as $$
declare i uuid; n int;
begin
  if app.level(a,'transactions') < 2 then raise exception 'Not allowed' using errcode = '42501'; end if;
  if jsonb_array_length(items) not between 1 and 20000 then raise exception 'Import between 1 and 20,000 entries at a time'; end if;
  if not exists (select 1 from public.accounts where id = acct and association_id = a and is_cash) then raise exception 'Choose a bank account'; end if;
  insert into public.imports (association_id,kind,file_name,row_count,account_id,balance_cents,balance_on) values (a,'bank',left(file,200),1,acct,balance,case when balance is not null then balance_date end) returning id into i;
  insert into public.bank_lines (association_id,import_id,account_id,posted_on,description,amount_cents,seq)
    select a, i, acct, d, w, c, row_number() over (partition by d, w, c) from (select (e->>'on')::date d, left(trim(e->>'what'),300) w, (e->>'amount')::bigint c from jsonb_array_elements(items) e) x
    on conflict (account_id,posted_on,amount_cents,description,seq) do nothing;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Every transaction in this file is already in the portal'; end if;
  update public.imports set row_count = n where id = i;
  return n;
end $$;

-- Ties a bank line to a record that is already in the portal, or explains why none is needed. With nothing given, the line is open again.
create function public.match_bank_line(line uuid, entry uuid, payment uuid, why text) returns void language plpgsql security definer set search_path = '' as $$
declare b public.bank_lines; begin
  select * into b from public.bank_lines where id = line for update;
  if b.id is null or app.level(b.association_id,'transactions') < 2 then raise exception 'Not allowed' using errcode = '42501'; end if;
  if entry is not null and not exists (select 1 from public.entries e join public.entry_lines l on l.entry_id = e.id where e.id = entry and e.association_id = b.association_id and e.voided_at is null and l.account_id = b.account_id
      having sum(l.debit_cents - l.credit_cents) = b.amount_cents) then raise exception 'The amounts do not match'; end if;
  if payment is not null and not exists (select 1 from public.payments p join public.accounts c on c.id = b.account_id and c.code = '1000' where p.id = payment and p.association_id = b.association_id and p.voided_at is null and p.amount_cents = b.amount_cents) then raise exception 'The amounts do not match'; end if;
  update public.bank_lines set entry_id = entry, payment_id = payment, note = nullif(trim(why),'') where id = line;
end $$;

-- Posts a bank line to the ledger, or records it as a payment from one unit.
create function public.post_bank_line(line uuid, acct uuid, u uuid, splits jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare b public.bank_lines; c text; begin
  select * into b from public.bank_lines where id = line for update;
  if b.id is null or app.level(b.association_id,'transactions') < 2 then raise exception 'Not allowed' using errcode = '42501'; end if;
  if num_nonnulls(b.entry_id,b.payment_id,b.note) > 0 then raise exception 'This transaction was already reviewed'; end if;
  if u is not null then
    if not exists (select 1 from public.units x where x.id = u and x.association_id = b.association_id) or not exists (select 1 from public.accounts x where x.id = b.account_id and x.code = '1000')
       or b.amount_cents is distinct from (select sum((s->>'amount')::bigint) from jsonb_array_elements(splits) s) then raise exception 'The amounts do not match'; end if;
    update public.bank_lines set payment_id = public.record_payment(u, b.posted_on, 'bank_transfer', left(b.description,80), splits) where id = line;
  else
    select code into c from public.accounts where id = acct and association_id = b.association_id;
    if c is null or acct = b.account_id or c = '1200' then raise exception 'Choose a different account'; end if;
    update public.bank_lines set entry_id = public.post_entry(b.association_id, b.posted_on, b.description, 'Bank import', jsonb_build_array(
      jsonb_build_object('account', b.account_id, 'debit', greatest(b.amount_cents,0), 'credit', greatest(-b.amount_cents,0)),
      jsonb_build_object('account', acct, 'debit', greatest(-b.amount_cents,0), 'credit', greatest(b.amount_cents,0)))) where id = line;
  end if;
end $$;

create function public.undo_import(i uuid) returns void language plpgsql security definer set search_path = '' as $$
declare m public.imports; begin
  select * into m from public.imports where id = i for update;
  if m.id is null or app.level(m.association_id,'transactions') < 2 then raise exception 'Not allowed' using errcode = '42501'; end if;
  if m.undone_at is not null then raise exception 'This import was already undone'; end if;
  if exists (select 1 from public.bank_lines where import_id = i and num_nonnulls(entry_id,payment_id,note) > 0) then raise exception 'Some of these transactions were already reviewed'; end if;
  delete from public.bank_lines where import_id = i;
  update public.entries set voided_at = clock_timestamp(), void_reason = 'Import undone' where import_id = i and voided_at is null;
  update public.imports set undone_at = clock_timestamp() where id = i;
end $$;

-- When a matched record is voided, its bank line needs review again.
create function app.reopen_bank_line() returns trigger language plpgsql security definer set search_path = '' as $$ begin
  if new.voided_at is not null and old.voided_at is null then
    if tg_table_name = 'entries' then update public.bank_lines set entry_id = null where entry_id = new.id; else update public.bank_lines set payment_id = null where payment_id = new.id; end if;
  end if; return null; end $$;
create trigger reopen_bank_line after update on public.entries for each row execute function app.reopen_bank_line();
create trigger reopen_bank_line after update on public.payments for each row execute function app.reopen_bank_line();

do $$ declare t text; begin foreach t in array array['imports','bank_lines'] loop
  execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from anon, authenticated', t); execute format('grant select on public.%I to authenticated', t);
  execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t);
  execute format('create policy r on public.%I for select to authenticated using (app.level(association_id,''transactions'') >= 1)', t); end loop; end $$;
revoke all on function app.reopen_bank_line() from public, anon, authenticated;
revoke all on function public.import_entries(uuid,text,jsonb), public.import_bank(uuid,uuid,text,jsonb,bigint,date), public.match_bank_line(uuid,uuid,uuid,text), public.post_bank_line(uuid,uuid,uuid,jsonb), public.undo_import(uuid) from public, anon;
grant execute on function public.import_entries(uuid,text,jsonb), public.import_bank(uuid,uuid,text,jsonb,bigint,date), public.match_bank_line(uuid,uuid,uuid,text), public.post_bank_line(uuid,uuid,uuid,jsonb), public.undo_import(uuid) to authenticated;
