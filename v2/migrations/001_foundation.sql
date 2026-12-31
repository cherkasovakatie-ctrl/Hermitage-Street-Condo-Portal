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

-- ---------- who may do what ----------
create function app.two_factor() returns boolean language sql stable set search_path = '' as $$ select coalesce(auth.jwt()->>'aal','') = 'aal2' $$;
create function app.level(a uuid, m public.app_module) returns int language sql stable security definer set search_path = '' as $$
  select case when not app.two_factor() then 0 else greatest(
    coalesce((select max(p.level) from public.memberships s join public.role_permissions p on p.association_id = s.association_id and p.role = s.role
              where s.association_id = a and s.user_id = auth.uid() and s.active and p.module = m), 0),
    case when exists (select 1 from public.company_managers c join public.associations x on x.company_id = c.company_id where x.id = a and c.user_id = auth.uid()) then 2 else 0 end) end $$;
create function app.is_member(a uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships where association_id = a and user_id = auth.uid() and active)
      or exists (select 1 from public.company_managers c join public.associations x on x.company_id = c.company_id where x.id = a and c.user_id = auth.uid()) $$;
-- Units where the signed-in person is an owner now. Tenants do not see the owner's account.
create function app.owns_unit(u uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.unit_people x join public.people p on p.id = x.person_id
    join public.memberships m on m.association_id = x.association_id and m.user_id = p.user_id and m.active
    where x.unit_id = u and x.relation = 'owner' and p.user_id = auth.uid() and x.starts_on <= current_date and (x.ends_on is null or x.ends_on >= current_date)) $$;

-- ---------- rules ----------
create function app.check_invoice() returns trigger language plpgsql set search_path = '' as $$
declare p public.invoices; s public.associations;
begin
  if tg_op = 'UPDATE' then
    if old.voided_at is not null then raise exception 'A voided invoice cannot be changed'; end if;
    if (to_jsonb(new) - 'voided_at' - 'void_reason') <> (to_jsonb(old) - 'voided_at' - 'void_reason') then raise exception 'An issued invoice cannot be edited. Void it and issue a new one'; end if;
    return new;
  end if;
  if new.parent_id is not null then
    select * into p from public.invoices where id = new.parent_id;
    select * into s from public.associations where id = new.association_id;
    if p.unit_id <> new.unit_id or p.voided_at is not null then raise exception 'The original charge must be an active invoice for the same unit'; end if;
    if p.kind not in ('regular_assessment','special_assessment') then raise exception 'Late fees and interest may only be added to assessments, never to fines'; end if;
    if not s.late_fees_enabled then raise exception 'Late fees are turned off for this association'; end if;
    if new.kind = 'late_fee' and new.amount_cents > greatest(1000, p.amount_cents / 10) then raise exception 'A late fee cannot be more than 10 percent of the assessment or 10 dollars, whichever is greater'; end if;
    if new.kind = 'late_fee' and new.issued_on <= p.due_on + s.delinquent_after_days then raise exception 'The assessment is not delinquent yet'; end if;
    if new.kind = 'interest' and new.issued_on <= p.due_on + 30 then raise exception 'Interest cannot start until 30 days after the due date'; end if;
  end if;
  return new;
end $$;
create trigger check_invoice before insert or update on public.invoices for each row execute function app.check_invoice();

create function app.check_payment() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.voided_at is not null then raise exception 'A voided payment cannot be changed'; end if;
  if (to_jsonb(new) - 'voided_at' - 'void_reason') <> (to_jsonb(old) - 'voided_at' - 'void_reason') then raise exception 'A recorded payment cannot be edited. Void it and record it again'; end if;
  return new;
end $$;
create trigger check_payment before update on public.payments for each row execute function app.check_payment();

-- Payments go to assessments first, oldest first, and only then to fees and other charges (Civ. Code 5655).
create function app.allocate(u uuid) returns void language plpgsql security definer set search_path = '' as $$
declare p record; i record; n bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended(u::text, 0));
  delete from public.payment_allocations a using public.payments x, public.invoices y where a.payment_id = x.id and a.invoice_id = y.id and x.unit_id = u and (x.voided_at is not null or y.voided_at is not null);
  for p in select x.id, x.amount_cents - coalesce((select sum(amount_cents) from public.payment_allocations where payment_id = x.id),0) as rest from public.payments x where x.unit_id = u and x.voided_at is null order by x.received_on, x.created_at loop
    for i in select y.id, y.amount_cents - coalesce((select sum(amount_cents) from public.payment_allocations where invoice_id = y.id),0) as rest from public.invoices y where y.unit_id = u and y.voided_at is null
             order by (y.kind not in ('regular_assessment','special_assessment')), y.due_on, y.created_at loop
      exit when p.rest <= 0; continue when i.rest <= 0; n := least(p.rest, i.rest);
      insert into public.payment_allocations values (p.id, i.id, n) on conflict (payment_id,invoice_id) do update set amount_cents = public.payment_allocations.amount_cents + excluded.amount_cents;
      p.rest := p.rest - n;
    end loop;
  end loop;
end $$;
create function app.reallocate() returns trigger language plpgsql security definer set search_path = '' as $$ begin perform app.allocate(new.unit_id); return null; end $$;
create trigger allocate_invoice after insert or update on public.invoices for each row execute function app.reallocate();
create trigger allocate_payment after insert or update on public.payments for each row execute function app.reallocate();

create function app.keep_one_manager() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'manager' and old.active and (tg_op = 'DELETE' or not new.active or new.role <> 'manager') and exists (select 1 from public.associations where id = old.association_id)
     and not exists (select 1 from public.memberships where association_id = old.association_id and role = 'manager' and active and user_id <> old.user_id)
  then raise exception 'The association must keep at least one property manager'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger keep_one_manager before update or delete on public.memberships for each row execute function app.keep_one_manager();

create function app.audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  insert into public.audit_log (association_id,user_id,action,table_name,old_row,new_row)
  values (coalesce((coalesce(n,o)->>'association_id')::uuid, case when tg_table_name = 'associations' then (coalesce(n,o)->>'id')::uuid end), auth.uid(), lower(tg_op), tg_table_name, o, n);
  return null;
end $$;

-- ---------- actions the website calls ----------
create function public.create_association(name text) returns uuid language plpgsql security definer set search_path = '' as $$
declare a uuid; r public.member_role; m public.app_module;
begin
  if auth.uid() is null or not app.two_factor() then raise exception 'Sign in with two-factor authentication first' using errcode = '42501'; end if;
  insert into public.associations (name) values (create_association.name) returning id into a;
  insert into public.memberships values (a, auth.uid(), 'manager', true);
  foreach m in array enum_range(null::public.app_module) loop
    insert into public.role_permissions values (a,'manager',m,2), (a,'board',m, case when m = 'settings' then 0 else 1 end);
  end loop;
  return a;
end $$;
create function public.accept_invitations() returns int language plpgsql security definer set search_path = '' as $$
declare i record; n int := 0;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  for i in select v.* from public.invitations v join auth.users u on lower(u.email) = v.email where u.id = auth.uid() and u.email_confirmed_at is not null and v.accepted_at is null and v.expires_at > now() for update of v loop
    insert into public.memberships values (i.association_id, auth.uid(), i.role, true) on conflict (association_id,user_id,role) do update set active = true;
    update public.people set user_id = auth.uid() where id = i.person_id and user_id is null;
    update public.invitations set accepted_at = now() where id = i.id; n := n + 1;
  end loop;
  return n;
end $$;
create function public.issue_recurring(a uuid, through date) returns int language plpgsql set search_path = '' as $$
declare n int;
begin
  if app.level(a,'invoices') < 2 then raise exception 'Not allowed' using errcode = '42501'; end if;
  if through > current_date + 62 then raise exception 'Invoices can be issued at most two months ahead'; end if;
  insert into public.invoices (association_id,unit_id,kind,description,amount_cents,due_on,recurring_id)
  select r.association_id, r.unit_id, r.kind, r.description, r.amount_cents, d.due, r.id from public.recurring_charges r
  cross join lateral (select (r.first_due_on + make_interval(months => g * r.every_months))::date as due from generate_series(0, 1200) g) d
  where r.association_id = a and d.due <= least(through, coalesce(r.last_due_on, through)) on conflict (recurring_id,due_on) do nothing;
  get diagnostics n = row_count; return n;
end $$;
create function public.update_my_contact(person uuid, new_email text, new_phone text, new_address text, delivery text, share boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.people set email = lower(nullif(trim(new_email),'')), phone = new_phone, mailing_address = new_address, notice_delivery = delivery, share_contact = share where id = person and user_id = auth.uid() and app.is_member(association_id);
  if not found then raise exception 'Not allowed' using errcode = '42501'; end if;
end $$;
create function public.balances_by_unit(a uuid) returns table (unit_id uuid, label text, balance_cents bigint) language sql stable security definer set search_path = '' as $$
  select u.id, u.label, (coalesce((select sum(amount_cents) from public.invoices i where i.unit_id = u.id and i.voided_at is null),0) - coalesce((select sum(amount_cents) from public.payments p where p.unit_id = u.id and p.voided_at is null),0))::bigint
  from public.units u where u.association_id = a and (app.level(a,'invoices') >= 1 or app.owns_unit(u.id)
    or (exists (select 1 from public.associations s where s.id = a and s.owners_see_all_balances) and exists (select 1 from public.units v where v.association_id = a and app.owns_unit(v.id)))) order by u.label $$;
create view public.invoice_status with (security_invoker = true) as
  select i.*, coalesce((select sum(x.amount_cents) from public.payment_allocations x where x.invoice_id = i.id),0)::bigint as paid_cents from public.invoices i;

-- ---------- row level security ----------
do $$ declare t text; begin
  foreach t in array array['companies','company_managers','associations','memberships','role_permissions','units','people','unit_people','pets','invitations','recurring_charges','invoices','payments','payment_allocations','documents','audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    if t not in ('audit_log','payment_allocations') then execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end if;
  end loop;
end $$;
revoke all on public.invoice_status from anon, authenticated; grant select on public.invoice_status to authenticated;
grant insert, update, delete on public.memberships, public.units, public.people, public.unit_people, public.pets, public.invitations, public.recurring_charges, public.documents to authenticated;
grant insert, update on public.role_permissions, public.invoices, public.payments to authenticated;   -- no deletes: void instead
grant update (name,fiscal_year_start_month,late_fees_enabled,delinquent_after_days,owners_see_all_balances) on public.associations to authenticated;

create policy r on public.companies for select to authenticated using (exists (select 1 from public.company_managers c where c.company_id = id and c.user_id = auth.uid()));
create policy r on public.company_managers for select to authenticated using (user_id = auth.uid());
create policy r on public.associations for select to authenticated using (app.is_member(id));
create policy w on public.associations for update to authenticated using (app.level(id,'settings') = 2) with check (app.level(id,'settings') = 2);
create policy r on public.memberships for select to authenticated using (user_id = auth.uid() or app.level(association_id,'people') >= 1);
create policy r on public.role_permissions for select to authenticated using (app.is_member(association_id));
create policy r on public.units for select to authenticated using (app.is_member(association_id));
create policy r on public.people for select to authenticated using (user_id = auth.uid() or app.level(association_id,'people') >= 1);
create policy r on public.unit_people for select to authenticated using (app.owns_unit(unit_id) or app.level(association_id,'people') >= 1);
create policy r on public.pets for select to authenticated using (app.owns_unit(unit_id) or app.level(association_id,'units') >= 1);
create policy r on public.invitations for select to authenticated using (app.level(association_id,'settings') = 2);
create policy r on public.recurring_charges for select to authenticated using (app.owns_unit(unit_id) or app.level(association_id,'invoices') >= 1);
create policy r on public.invoices for select to authenticated using (app.owns_unit(unit_id) or app.level(association_id,'invoices') >= 1);
create policy r on public.payments for select to authenticated using (app.owns_unit(unit_id) or app.level(association_id,'payments') >= 1);
create policy r on public.payment_allocations for select to authenticated using (exists (select 1 from public.invoices i where i.id = invoice_id));
create policy r on public.documents for select to authenticated using (app.level(association_id,'documents') >= 1 or (access = 'members' and app.is_member(association_id)) or (access = 'unit' and app.owns_unit(unit_id)));
create policy r on public.audit_log for select to authenticated using (app.level(association_id,'settings') = 2);
do $$ declare x text[]; begin
  foreach x slice 1 in array array[['memberships','settings'],['role_permissions','settings'],['invitations','settings'],['units','units'],['pets','units'],['people','people'],['unit_people','people'],['recurring_charges','invoices'],['invoices','invoices'],['payments','payments'],['documents','documents']] loop
    execute format('create policy i on public.%I for insert to authenticated with check (app.level(association_id,%L) = 2)', x[1], x[2]);
    execute format('create policy u on public.%I for update to authenticated using (app.level(association_id,%L) = 2) with check (app.level(association_id,%L) = 2)', x[1], x[2], x[2]);
    execute format('create policy d on public.%I for delete to authenticated using (app.level(association_id,%L) = 2)', x[1], x[2]);
  end loop;
end $$;
revoke all on all functions in schema app from public, anon;
revoke all on function public.create_association(text), public.accept_invitations(), public.issue_recurring(uuid,date), public.update_my_contact(uuid,text,text,text,text,boolean), public.balances_by_unit(uuid) from public, anon;
grant usage on schema app to authenticated;
grant execute on function app.two_factor(), app.level(uuid,public.app_module), app.is_member(uuid), app.owns_unit(uuid) to authenticated;
grant execute on function public.create_association(text), public.accept_invitations(), public.issue_recurring(uuid,date), public.update_my_contact(uuid,text,text,text,text,boolean), public.balances_by_unit(uuid) to authenticated;
