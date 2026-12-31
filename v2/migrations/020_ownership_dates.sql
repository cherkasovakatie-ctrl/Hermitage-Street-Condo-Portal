-- An owner sees a unit's records only from the day their own ownership started.
create function app.owned_unit_on(u uuid, d date) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.unit_people x join public.people p on p.id = x.person_id
    join public.memberships m on m.association_id = x.association_id and m.user_id = p.user_id and m.active
    where x.unit_id = u and x.relation = 'owner' and p.user_id = auth.uid() and x.starts_on <= least(d, current_date) and (x.ends_on is null or x.ends_on >= current_date)) $$;
revoke all on function app.owned_unit_on(uuid,date) from public, anon; grant execute on function app.owned_unit_on(uuid,date) to authenticated;
alter policy r on public.invoices using (app.owned_unit_on(unit_id, due_on) or app.level(association_id,'invoices') >= 1);
alter policy r on public.payments using (app.owned_unit_on(unit_id, received_on) or app.level(association_id,'payments') >= 1);
alter policy r on public.recurring_charges using ((app.owns_unit(unit_id) and (last_due_on is null or app.owned_unit_on(unit_id, last_due_on))) or app.level(association_id,'invoices') >= 1);
alter policy r on public.unit_people using ((app.owns_unit(unit_id) and (ends_on is null or app.owned_unit_on(unit_id, ends_on))) or app.level(association_id,'people') >= 1);
alter policy r on public.documents using (app.level(association_id,'documents') >= 1 or (access = 'members' and app.can_open_shared(association_id, folder)) or (access = 'unit' and app.owned_unit_on(unit_id, coalesce(document_date, created_at::date))));

create or replace function public.balances_by_unit(a uuid) returns table (unit_id uuid, label text, balance_cents bigint) language sql stable security definer set search_path = '' as $$
  with v as (select u.id, u.label, app.level(a,'invoices') >= 1 as staff, app.owns_unit(u.id) as mine from public.units u where u.association_id = a),
  -- An owner's balance starts with their own ownership.
  s as (select v.*, case when v.mine and not v.staff then (select min(x.starts_on) from public.unit_people x join public.people p on p.id = x.person_id where x.unit_id = v.id and x.relation = 'owner' and p.user_id = auth.uid() and (x.ends_on is null or x.ends_on >= current_date)) else '-infinity'::date end as since from v)
  select s.id, s.label, (coalesce((select sum(i.amount_cents) from public.invoices i where i.unit_id = s.id and i.voided_at is null and i.due_on >= s.since),0) - coalesce((select sum(p.amount_cents) from public.payments p where p.unit_id = s.id and p.voided_at is null and p.received_on >= s.since),0))::bigint
  from s where s.staff or s.mine or (exists (select 1 from public.associations z where z.id = a and z.owners_see_all_balances) and app.is_owner(a)) order by s.label $$;
do $$ declare f text; g text; begin
  f := pg_get_functiondef('public.received_by_month(uuid)'::regprocedure); g := replace(f, 'app.owns_unit(parts.unit_id)', 'app.owned_unit_on(parts.unit_id, received_on)');
  if f = g then raise exception 'received_by_month was not changed'; end if; execute g;
end $$;
