-- When an invoice was prepared for email, and for whom. The invoice itself stays unchanged.
create table public.invoice_deliveries (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade, invoice_id uuid not null references public.invoices on delete cascade,
  recipients text not null check (recipients <> ''), prepared_on date not null default current_date, prepared_at timestamptz not null default now());
create index on public.invoice_deliveries (invoice_id); create index on public.invoice_deliveries (association_id);
alter table public.invoice_deliveries enable row level security; revoke all on public.invoice_deliveries from anon, authenticated;
grant select, insert (association_id, invoice_id, recipients, prepared_on) on public.invoice_deliveries to authenticated;
create policy r on public.invoice_deliveries for select to authenticated using (app.level(association_id,'invoices') >= 1);
create policy i on public.invoice_deliveries for insert to authenticated with check (app.level(association_id,'invoices') = 2 and exists (select 1 from public.invoices v where v.id = invoice_id and v.association_id = invoice_deliveries.association_id and v.voided_at is null));
