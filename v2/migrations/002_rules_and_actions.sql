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

-- Closed until the third migration grants access.
revoke all on public.invoice_status from anon, authenticated;
revoke all on all functions in schema app from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
