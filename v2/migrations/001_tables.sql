-- HOA portal v2: units, people, invoices, payments, documents.
-- Record keeping only: nothing here can move money. Money is stored in whole cents.
-- Every table has row level security. Staff access needs two-factor sign-in (aal2).
create schema if not exists app;

create type public.member_role as enum ('manager','board','owner','tenant');
create type public.app_module  as enum ('units','people','invoices','payments','documents','settings');
create type public.charge_kind as enum ('regular_assessment','special_assessment','late_fee','interest','fine','reimbursement');
create type public.pay_method  as enum ('check','bank_transfer','zelle','cash','other');
create type public.doc_access  as enum ('board','members','unit');

create table public.companies (id uuid primary key default gen_random_uuid(), name text not null);
create table public.company_managers (company_id uuid references public.companies on delete cascade, user_id uuid references auth.users on delete cascade, primary key (company_id,user_id));
create table public.associations (
  id uuid primary key default gen_random_uuid(), company_id uuid references public.companies, name text not null,
  fiscal_year_start_month int not null default 1 check (fiscal_year_start_month between 1 and 12),
  late_fees_enabled boolean not null default false,          -- stays off until the CC&Rs are checked
  delinquent_after_days int not null default 15 check (delinquent_after_days >= 15),
  owners_see_all_balances boolean not null default false,    -- stays off until the attorney answers
  created_at timestamptz not null default now());
create table public.memberships (
  association_id uuid references public.associations on delete cascade, user_id uuid references auth.users on delete cascade,
  role public.member_role not null, active boolean not null default true, primary key (association_id,user_id,role));
create table public.role_permissions (                       -- 0 none, 1 read, 2 write
  association_id uuid references public.associations on delete cascade, role public.member_role, module public.app_module,
  level int not null check (level between 0 and 2), primary key (association_id,role,module),
  check (role in ('manager','board') or level = 0));          -- owners and tenants only ever get their own records

create table public.units (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade,
  label text not null, address text not null default '', ownership_bp int check (ownership_bp between 0 and 10000),
  unique (association_id,label), unique (association_id,id));
create table public.people (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade,
  user_id uuid references auth.users on delete set null, full_name text not null, email text, phone text, mailing_address text,
  notice_delivery text not null default 'mail' check (notice_delivery in ('mail','email','both')),
  share_contact boolean not null default false,
  check (notice_delivery = 'mail' or email is not null), unique (association_id,id));
create table public.unit_people (
  association_id uuid not null, unit_id uuid not null, person_id uuid not null,
  relation text not null check (relation in ('owner','resident','tenant')), starts_on date not null default current_date, ends_on date,
  primary key (unit_id,person_id,relation), check (ends_on is null or ends_on >= starts_on),
  foreign key (association_id,unit_id) references public.units (association_id,id) on delete cascade,
  foreign key (association_id,person_id) references public.people (association_id,id) on delete cascade);
create table public.pets (
  id uuid primary key default gen_random_uuid(), association_id uuid not null, unit_id uuid not null, name text not null, kind text not null,
  foreign key (association_id,unit_id) references public.units (association_id,id) on delete cascade);
create table public.invitations (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade,
  email text not null check (email = lower(email)), role public.member_role not null, person_id uuid,
  expires_at timestamptz not null default now() + interval '14 days', accepted_at timestamptz,
  foreign key (association_id,person_id) references public.people (association_id,id) on delete cascade);

create table public.recurring_charges (
  id uuid primary key default gen_random_uuid(), association_id uuid not null, unit_id uuid not null, kind public.charge_kind not null check (kind in ('regular_assessment','special_assessment')),
  description text not null, amount_cents bigint not null check (amount_cents > 0), every_months int not null default 1 check (every_months in (1,3,6,12)),
  first_due_on date not null, last_due_on date, unique (association_id,id),
  foreign key (association_id,unit_id) references public.units (association_id,id));
create table public.invoices (
  id uuid primary key default gen_random_uuid(), association_id uuid not null, unit_id uuid not null, kind public.charge_kind not null,
  description text not null, amount_cents bigint not null check (amount_cents > 0), issued_on date not null default current_date, due_on date not null,
  recurring_id uuid, parent_id uuid, voided_at timestamptz, void_reason text, created_at timestamptz not null default clock_timestamp(),
  check ((voided_at is null) = (void_reason is null)), check ((kind in ('late_fee','interest')) = (parent_id is not null)),
  unique (association_id,id), unique (recurring_id,due_on),
  foreign key (association_id,unit_id) references public.units (association_id,id),
  foreign key (association_id,recurring_id) references public.recurring_charges (association_id,id),
  foreign key (association_id,parent_id) references public.invoices (association_id,id));
create unique index one_late_fee_per_charge on public.invoices (parent_id) where kind = 'late_fee' and voided_at is null;
create table public.payments (
  id uuid primary key default gen_random_uuid(), association_id uuid not null, unit_id uuid not null, amount_cents bigint not null check (amount_cents > 0),
  received_on date not null, method public.pay_method not null, reference text not null default '',
  voided_at timestamptz, void_reason text, created_at timestamptz not null default clock_timestamp(),
  check ((voided_at is null) = (void_reason is null)), unique (association_id,id),
  foreign key (association_id,unit_id) references public.units (association_id,id));
create table public.payment_allocations (
  payment_id uuid references public.payments on delete cascade, invoice_id uuid references public.invoices on delete cascade,
  amount_cents bigint not null check (amount_cents > 0), primary key (payment_id,invoice_id));

create table public.documents (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade, unit_id uuid,
  folder text not null check (folder in ('ccrs','bylaws','rules','minutes','budget_report','policy_statement','financials','insurance','contracts','reserve_study','elections','executive_session','unit_file','other')),
  title text not null, document_date date, access public.doc_access not null default 'board', storage_path text not null, created_at timestamptz not null default now(),
  check ((access = 'unit') = (unit_id is not null)), check (folder <> 'executive_session' or access = 'board'),
  foreign key (association_id,unit_id) references public.units (association_id,id));
create table public.audit_log (
  id bigint generated always as identity primary key, association_id uuid, at timestamptz not null default clock_timestamp(), user_id uuid,
  action text not null, table_name text not null, old_row jsonb, new_row jsonb);

-- Closed until the policies are added in the third migration.
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('revoke all on public.%I from anon, authenticated', t.tablename);
  end loop;
end $$;
