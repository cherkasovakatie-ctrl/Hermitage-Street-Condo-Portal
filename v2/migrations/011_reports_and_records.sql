-- Financial reports, budgets, and records that stay available for every year.
create function app.is_owner(a uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.units u where u.association_id = a and app.owns_unit(u.id)) $$;
revoke all on function app.is_owner(uuid) from public, anon; grant execute on function app.is_owner(uuid) to authenticated;

alter table public.associations add column accounting_basis text not null default 'modified_accrual' check (accounting_basis in ('accrual','modified_accrual'));
grant update (accounting_basis) on public.associations to authenticated;
alter policy r on public.accounts using (app.level(association_id,'transactions') >= 1 or app.is_owner(association_id));

-- Reserve interest belongs to the reserve fund.
create function app.reserve_interest_account() returns trigger language plpgsql security definer set search_path = '' as $$
begin insert into public.accounts (association_id,code,name,kind,fund) values (new.id,'4210','Reserve interest income','income','reserve') on conflict do nothing; return null; end $$;
revoke all on function app.reserve_interest_account() from public, anon, authenticated;
create trigger seed_reserve_interest after insert on public.associations for each row execute function app.reserve_interest_account();
insert into public.accounts (association_id,code,name,kind,fund) select id,'4210','Reserve interest income','income','reserve' from public.associations on conflict do nothing;

create table public.budgets (
  association_id uuid not null, fiscal_year int not null check (fiscal_year between 2000 and 2100), account_id uuid not null, amount_cents bigint not null check (amount_cents >= 0),
  primary key (association_id,fiscal_year,account_id), foreign key (association_id,account_id) references public.accounts (association_id,id));
alter table public.budgets enable row level security; revoke all on public.budgets from anon, authenticated; grant select, insert, update, delete on public.budgets to authenticated;
create policy r on public.budgets for select to authenticated using (app.level(association_id,'transactions') >= 1 or app.is_owner(association_id));
create policy i on public.budgets for insert to authenticated with check (app.level(association_id,'transactions') = 2);
create policy u on public.budgets for update to authenticated using (app.level(association_id,'transactions') = 2) with check (app.level(association_id,'transactions') = 2);
create policy d on public.budgets for delete to authenticated using (app.level(association_id,'transactions') = 2);
create trigger audit after insert or update or delete on public.budgets for each row execute function app.audit();

-- Money owed before the portal started is not this year's income, and it is paid in the same order as dues.
do $$ declare f text; g text; begin
  f := pg_get_functiondef('app.allocate(uuid)'::regprocedure); g := replace(f, $q$y.kind not in ('regular_assessment','special_assessment')$q$, $q$y.kind not in ('regular_assessment','special_assessment','opening_balance')$q$);
  if f = g then raise exception 'allocate was not changed'; end if; execute g;
  f := pg_get_functiondef('public.general_ledger(uuid)'::regprocedure); g := replace(f, $q$when i.kind = 'ev_charging' then '4310' else$q$, $q$when i.kind = 'ev_charging' then '4310' when i.kind = 'opening_balance' then '3000' else$q$);
  if f = g then raise exception 'general_ledger was not changed'; end if;
  -- A complete order, so the website can read a long ledger in pages without missing a line.
  f := g; g := replace(f, 'l.credit, c.code', 'l.credit, c.code, l.debit, l.e');
  if f = g then raise exception 'general_ledger order was not changed'; end if; execute g;
end $$;

-- Record folders.
alter table public.documents drop constraint documents_folder_check;
alter table public.documents add constraint documents_folder_check check (folder in ('ccrs','bylaws','rules','minutes','budget_report','policy_statement','financials','insurance','contracts','reserve_study','elections','executive_session','unit_file','state_filings','taxes','backup','other',
  'vendor_invoices','check_registers','bank_statements','canceled_checks','receipts','reimbursements'));
alter table public.documents add column approved_on date, add column numbers_covered boolean not null default false;
-- These can show bank, card or Social Security numbers. Owners may open them only after those numbers are covered.
alter table public.documents add constraint numbers_covered_before_sharing check (access = 'board' or numbers_covered or folder not in ('taxes','vendor_invoices','bank_statements','canceled_checks','receipts','reimbursements','backup'));

-- Members are owners. A tenant opens only the governing documents that are shared.
create function app.can_open_shared(a uuid, folder text) returns boolean language sql stable security definer set search_path = '' as $$ select app.is_owner(a) or (app.is_member(a) and folder in ('ccrs','bylaws','rules')) $$;
revoke all on function app.can_open_shared(uuid,text) from public, anon; grant execute on function app.can_open_shared(uuid,text) to authenticated;
alter policy r on public.documents using (app.level(association_id,'documents') >= 1 or (access = 'members' and app.can_open_shared(association_id, folder)) or (access = 'unit' and app.owns_unit(unit_id)));

-- An association record can be deleted only in the first day, to fix an upload mistake. After that it is kept for good.
create function app.is_permanent(folder text, created timestamptz) returns boolean language sql stable set search_path = '' as $$ select folder not in ('other','unit_file') and created < now() - interval '1 day' $$;
create function app.file_is_permanent(path text) returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from public.documents d where d.storage_path = path and app.is_permanent(d.folder, d.created_at)) $$;
revoke all on function app.is_permanent(text,timestamptz), app.file_is_permanent(text) from public, anon; grant execute on function app.is_permanent(text,timestamptz), app.file_is_permanent(text) to authenticated;
alter policy d on public.documents using (app.level(association_id,'documents') = 2 and not app.is_permanent(folder, created_at));
alter policy documents_remove on storage.objects using (bucket_id = 'documents' and app.can_write_documents(name) and not app.file_is_permanent(name));
revoke insert, update on public.documents from authenticated;
grant insert (id,association_id,unit_id,folder,title,document_date,access,storage_path,entry_id,payment_id,invoice_id,approved_on,numbers_covered) on public.documents to authenticated;
grant update (title,document_date,folder,access,unit_id,approved_on,numbers_covered) on public.documents to authenticated;
create function app.keep_record() returns trigger language plpgsql set search_path = '' as $$
begin
  if app.is_permanent(old.folder, old.created_at) and not app.is_permanent(new.folder, old.created_at) then raise exception 'This record is kept permanently and cannot move to that folder'; end if;
  return new;
end $$;
revoke all on function app.keep_record() from public, anon, authenticated;
create trigger keep_record before update on public.documents for each row execute function app.keep_record();
