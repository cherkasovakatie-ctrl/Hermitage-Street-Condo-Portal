-- City permits for the building and its units, and how long each kind of CapEx lasts. Permits are public records, so every owner can read them.
create table public.permits (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade, unit_id uuid,
  permit_no text not null check (length(permit_no) between 1 and 40), work text not null check (length(work) between 1 and 300), issued_on date, status text not null default '' check (length(status) <= 60), status_on date,
  url text check (url ~ '^https://' and length(url) <= 300), unique (association_id,permit_no), foreign key (association_id,unit_id) references public.units (association_id,id) on delete cascade);
create index on public.permits (unit_id);
alter table public.permits enable row level security; revoke all on public.permits from anon, authenticated; grant select, delete on public.permits to authenticated;
grant insert (association_id,unit_id,permit_no,work,issued_on,status,status_on,url), update (unit_id,permit_no,work,issued_on,status,status_on,url) on public.permits to authenticated;
create trigger audit after insert or update or delete on public.permits for each row execute function app.audit();
create policy r on public.permits for select to authenticated using (app.is_owner(association_id) or app.level(association_id,'units') >= 1);
create policy i on public.permits for insert to authenticated with check (app.level(association_id,'units') = 2);
create policy u on public.permits for update to authenticated using (app.level(association_id,'units') = 2) with check (app.level(association_id,'units') = 2);
create policy d on public.permits for delete to authenticated using (app.level(association_id,'units') = 2);
alter table public.accounts add column lifespan_years int check (lifespan_years between 1 and 100), add constraint lifespan_is_for_capex check (lifespan_years is null or kind = 'expense');
grant update (lifespan_years) on public.accounts to authenticated;
alter table public.documents drop constraint documents_folder_check, add constraint documents_folder_check check (folder in ('ccrs','bylaws','rules','minutes','budget_report','policy_statement','financials','insurance','contracts','reserve_study','elections','executive_session','unit_file','state_filings','taxes','backup','other','vendor_invoices','check_registers','bank_statements','canceled_checks','receipts','reimbursements','permits'));
