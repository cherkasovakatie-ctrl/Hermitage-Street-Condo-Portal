-- General ledger. Invoices and payments post themselves; other activity is entered as balanced entries.
create table public.accounts (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade,
  code text not null, name text not null, kind text not null check (kind in ('asset','liability','equity','income','expense')),
  fund text not null default 'operating' check (fund in ('operating','reserve')), unique (association_id,code), unique (association_id,id));
create table public.entries (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade,
  entry_date date not null, description text not null check (description <> ''), reference text not null default '',
  voided_at timestamptz, void_reason text, created_at timestamptz not null default clock_timestamp(),
  check ((voided_at is null) = (void_reason is null)), unique (association_id,id));
create table public.entry_lines (
  association_id uuid not null, entry_id uuid not null, line_no int not null, account_id uuid not null,
  debit_cents bigint not null default 0 check (debit_cents >= 0), credit_cents bigint not null default 0 check (credit_cents >= 0),
  primary key (entry_id,line_no), check ((debit_cents > 0) <> (credit_cents > 0)),
  foreign key (association_id,entry_id) references public.entries (association_id,id) on delete cascade,
  foreign key (association_id,account_id) references public.accounts (association_id,id));

-- Copies of bills, deposits and other backup. A payment copy can show a bank account number, so it stays with staff.
alter table public.documents add column entry_id uuid, add column payment_id uuid, add column invoice_id uuid,
  add foreign key (association_id,entry_id) references public.entries (association_id,id),
  add foreign key (association_id,payment_id) references public.payments (association_id,id),
  add foreign key (association_id,invoice_id) references public.invoices (association_id,id),
  add constraint one_backup_target check (num_nonnulls(entry_id,payment_id,invoice_id) <= 1),
  add constraint payment_backup_is_private check ((payment_id is null and invoice_id is null) or access = 'board');
alter table public.documents drop constraint documents_folder_check;
alter table public.documents add constraint documents_folder_check check (folder in ('ccrs','bylaws','rules','minutes','budget_report','policy_statement','financials','insurance','contracts','reserve_study','elections','executive_session','unit_file','state_filings','taxes','backup','other'));
create index on public.documents (entry_id); create index on public.documents (payment_id); create index on public.documents (invoice_id);
create index on public.entries (association_id, entry_date); create index on public.entry_lines (account_id);

create function app.check_entry() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.voided_at is not null then raise exception 'A voided entry cannot be changed'; end if;
  if (to_jsonb(new) - 'voided_at' - 'void_reason') <> (to_jsonb(old) - 'voided_at' - 'void_reason') then raise exception 'A posted entry cannot be edited. Void it and post it again'; end if;
  return new;
end $$;
create trigger check_entry before update on public.entries for each row execute function app.check_entry();

create function app.seed_accounts(a uuid) returns void language sql security definer set search_path = '' as $$
  insert into public.accounts (association_id,code,name,kind,fund) select a, x.code, x.name, x.kind, x.fund from (values
    ('1000','Operating cash','asset','operating'),('1100','Reserve cash','asset','reserve'),('1200','Assessments receivable','asset','operating'),
    ('2000','Accounts payable','liability','operating'),('3000','Operating fund balance','equity','operating'),('3200','Reserve fund balance','equity','reserve'),
    ('3900','Transfers between funds','equity','operating'),('4000','Assessment income','income','operating'),('4100','Late fees, interest and fines','income','operating'),
    ('4200','Bank interest income','income','operating'),('4300','Reimbursements from owners','income','operating'),
    ('6000','Insurance','expense','operating'),('6010','Landscaping','expense','operating'),('6020','Water and sewer','expense','operating'),('6030','Management and bookkeeping','expense','operating'),
    ('6040','Repairs and maintenance','expense','operating'),('6050','Trash','expense','operating'),('6060','Administrative and other','expense','operating'),('7000','Reserve expenses','expense','reserve')) x(code,name,kind,fund)
  on conflict (association_id,code) do nothing $$;
create function app.new_association() returns trigger language plpgsql security definer set search_path = '' as $$ begin perform app.seed_accounts(new.id); return null; end $$;
create trigger seed_accounts after insert on public.associations for each row execute function app.new_association();
select app.seed_accounts(id) from public.associations;
insert into public.role_permissions select id, r::public.member_role, 'transactions', case r when 'manager' then 2 else 1 end from public.associations, unnest(array['manager','board']) r on conflict do nothing;

create function public.post_entry(a uuid, on_date date, what text, ref text, lines jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare e uuid;
begin
  if app.level(a,'transactions') < 2 then raise exception 'Not allowed' using errcode = '42501'; end if;
  if on_date > current_date + 1 then raise exception 'The date is in the future'; end if;
  if jsonb_array_length(lines) < 2 or (select sum((l->>'debit')::bigint) <> sum((l->>'credit')::bigint) from jsonb_array_elements(lines) l) then raise exception 'Debits and credits must be equal'; end if;
  insert into public.entries (association_id,entry_date,description,reference) values (a, on_date, trim(what), coalesce(trim(ref),'')) returning id into e;
  insert into public.entry_lines select a, e, o::int, (l->>'account')::uuid, (l->>'debit')::bigint, (l->>'credit')::bigint from jsonb_array_elements(lines) with ordinality t(l,o);
  return e;
end $$;

do $$ declare t text; begin
  foreach t in array array['accounts','entries','entry_lines'] loop
    execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from anon, authenticated', t); execute format('grant select on public.%I to authenticated', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t);
    execute format('create policy r on public.%I for select to authenticated using (app.level(association_id,''transactions'') >= 1)', t);
  end loop;
end $$;
grant insert (association_id,code,name,kind,fund) on public.accounts to authenticated; grant update (name) on public.accounts to authenticated; grant update (voided_at,void_reason) on public.entries to authenticated;
create policy i on public.accounts for insert to authenticated with check (app.level(association_id,'transactions') = 2);
create policy u on public.accounts for update to authenticated using (app.level(association_id,'transactions') = 2) with check (app.level(association_id,'transactions') = 2);
create policy u on public.entries for update to authenticated using (app.level(association_id,'transactions') = 2) with check (app.level(association_id,'transactions') = 2);
revoke all on function app.check_entry(), app.seed_accounts(uuid), app.new_association() from public, anon, authenticated;
revoke all on function public.post_entry(uuid,date,text,text,jsonb) from public, anon;
grant execute on function public.post_entry(uuid,date,text,text,jsonb) to authenticated;
