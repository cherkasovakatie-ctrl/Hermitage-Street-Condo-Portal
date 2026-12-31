-- One payment can be split across charge types, for example 500 dollars of dues and 75 dollars of EV charging.
alter table public.recurring_charges drop constraint recurring_charges_kind_check;
alter table public.recurring_charges add constraint recurring_charges_kind_check check (kind in ('regular_assessment','special_assessment','ev_charging'));
create or replace function app.new_association() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.seed_accounts(new.id);
  insert into public.accounts (association_id,code,name,kind) values (new.id,'4310','EV charging income','income') on conflict do nothing;
  return null;
end $$;
insert into public.accounts (association_id,code,name,kind) select id,'4310','EV charging income','income' from public.associations on conflict do nothing;

-- Late fees, interest and fines cannot be chosen: assessments are always paid before those.
create table public.payment_splits (
  association_id uuid not null, payment_id uuid not null, kind public.charge_kind not null check (kind in ('regular_assessment','special_assessment','ev_charging','reimbursement')),
  amount_cents bigint not null check (amount_cents > 0), primary key (payment_id,kind),
  foreign key (association_id,payment_id) references public.payments (association_id,id) on delete cascade);
alter table public.payment_splits enable row level security;
revoke all on public.payment_splits from anon, authenticated; grant select on public.payment_splits to authenticated;
create policy r on public.payment_splits for select to authenticated using (exists (select 1 from public.payments p where p.id = payment_id));
create trigger audit after insert or update or delete on public.payment_splits for each row execute function app.audit();

-- Each split goes to its own kind of charge first. Anything left follows the usual order: assessments first, oldest first.
create or replace function app.allocate(u uuid) returns void language plpgsql security definer set search_path = '' as $$
declare p record; z record; i record; n bigint; want bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended(u::text, 0));
  delete from public.payment_allocations a using public.payments x, public.invoices y where a.payment_id = x.id and a.invoice_id = y.id and x.unit_id = u and (x.voided_at is not null or y.voided_at is not null);
  for p in select x.id, x.amount_cents - coalesce((select sum(amount_cents) from public.payment_allocations where payment_id = x.id),0) as rest from public.payments x where x.unit_id = u and x.voided_at is null order by x.received_on, x.created_at loop
    for z in select s.kind, s.amount_cents from public.payment_splits s where s.payment_id = p.id union all select null, null loop
      want := case when z.kind is null then p.rest else least(p.rest, z.amount_cents - coalesce((select sum(a.amount_cents) from public.payment_allocations a join public.invoices y on y.id = a.invoice_id where a.payment_id = p.id and y.kind = z.kind),0)) end;
      for i in select y.id, y.amount_cents - coalesce((select sum(amount_cents) from public.payment_allocations where invoice_id = y.id),0) as rest from public.invoices y where y.unit_id = u and y.voided_at is null and (z.kind is null or y.kind = z.kind)
               order by (y.kind not in ('regular_assessment','special_assessment')), y.due_on, y.created_at loop
        exit when want <= 0; continue when i.rest <= 0; n := least(want, i.rest);
        insert into public.payment_allocations values (p.id, i.id, n) on conflict (payment_id,invoice_id) do update set amount_cents = public.payment_allocations.amount_cents + excluded.amount_cents;
        want := want - n; p.rest := p.rest - n;
      end loop;
    end loop;
  end loop;
end $$;

-- splits: [{"kind":"regular_assessment","amount":50000},{"kind":"ev_charging","amount":7500}]. The payment is their total.
create function public.record_payment(u uuid, on_date date, how public.pay_method, ref text, splits jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare a uuid; p uuid;
begin
  select association_id into a from public.units where id = u;
  if a is null or app.level(a,'payments') < 2 then raise exception 'Not allowed' using errcode = '42501'; end if;
  if on_date > current_date + 1 then raise exception 'The date is in the future'; end if;
  if exists (select 1 from jsonb_array_elements(splits) s group by s->>'kind' having count(*) > 1) then raise exception 'Use each charge type once'; end if;
  insert into public.payments (association_id,unit_id,amount_cents,received_on,method,reference) select a, u, sum((s->>'amount')::bigint), on_date, how, coalesce(trim(ref),'') from jsonb_array_elements(splits) s returning id into p;
  insert into public.payment_splits select a, p, (s->>'kind')::public.charge_kind, (s->>'amount')::bigint from jsonb_array_elements(splits) s;
  delete from public.payment_allocations where payment_id = p;
  perform app.allocate(u);
  return p;
end $$;
revoke all on function public.record_payment(uuid,date,public.pay_method,text,jsonb) from public, anon;
grant execute on function public.record_payment(uuid,date,public.pay_method,text,jsonb) to authenticated;

-- Staff see every line with its unit. Owners see the same totals, but dues are combined by day so no unit is named.
create function public.general_ledger(a uuid) returns table (source text, source_id uuid, entry_date date, entry text, reference text, account text, debit_cents bigint, credit_cents bigint)
language sql stable security definer set search_path = '' as $$
  with who as (select app.level(a,'transactions') >= 1 as staff, exists (select 1 from public.units u where u.association_id = a and app.owns_unit(u.id)) as owner),
  dues as (
    select 'invoice'::text s, i.id, case when i.recurring_id is null then i.issued_on else i.due_on end d, i.description e, 'Unit '||u.label r, i.amount_cents c, '1200'::text dr,
           case when i.kind in ('regular_assessment','special_assessment') then '4000' when i.kind = 'reimbursement' then '4300' when i.kind = 'ev_charging' then '4310' else '4100' end cr
    from public.invoices i join public.units u on u.id = i.unit_id where i.association_id = a and i.voided_at is null
    union all
    select 'payment', p.id, p.received_on, 'Payment received', 'Unit '||u.label||case when p.reference <> '' then ', '||p.reference else '' end, p.amount_cents, '1000', '1200'
    from public.payments p join public.units u on u.id = p.unit_id where p.association_id = a and p.voided_at is null),
  shown as (
    select s, id, d, e, r, c, dr, cr from dues where (select staff from who)
    union all
    select s, null, d, case s when 'invoice' then 'Charges billed to owners' else 'Payments received from owners' end, '', sum(c)::bigint, dr, cr from dues where not (select staff from who) and (select owner from who) group by s, d, dr, cr),
  lines as (
    select s, id, d, e, r, x.code, x.debit, x.credit from shown cross join lateral (values (dr, c, 0::bigint), (cr, 0::bigint, c)) x(code,debit,credit)
      where not (s = 'payment' and x.credit > 0 and exists (select 1 from public.payment_splits z where z.payment_id = shown.id))
    union all
    select s, shown.id, d, e||': '||replace(z.kind::text,'_',' '), r, cr, 0::bigint, z.amount_cents from shown join public.payment_splits z on z.payment_id = shown.id where s = 'payment'
    union all
    select 'entry', n.id, n.entry_date, n.description, n.reference, c.code, l.debit_cents, l.credit_cents
    from public.entries n join public.entry_lines l on l.entry_id = n.id join public.accounts c on c.id = l.account_id
    where n.association_id = a and n.voided_at is null and ((select staff from who) or (select owner from who)))
  select l.s, l.id, l.d, l.e, l.r, c.code||' '||c.name, l.debit, l.credit from lines l join public.accounts c on c.association_id = a and c.code = l.code order by l.d desc, l.s, l.id, l.credit, c.code $$;
revoke all on function public.general_ledger(uuid) from public, anon; grant execute on function public.general_ledger(uuid) to authenticated;
