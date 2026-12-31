-- Monthly dashboard: expense sections, the account list from the board package, and payments received by month.
alter table public.associations add column dashboard_from_year int check (dashboard_from_year between 1950 and 2100);
grant update (dashboard_from_year) on public.associations to authenticated;
alter table public.accounts add column section text check (section in ('general','maintenance','utilities','capital')), add constraint section_is_for_expenses check (section is null or kind = 'expense');
grant insert (section) on public.accounts to authenticated; grant update (section) on public.accounts to authenticated;

create function app.dashboard_accounts(a uuid) returns void language sql security definer set search_path = '' as $$
  insert into public.accounts as t (association_id,code,name,kind,fund,section) select a, x.code, x.name, 'expense', x.fund, x.section from (values
    ('6000','Insurance','operating','general'),('6030','Property management fee','operating','general'),('6060','Administrative and other','operating','general'),('6070','Annual fees','operating','general'),
    ('6010','Landscape and gardening','operating','maintenance'),('6040','Other repairs and maintenance','operating','maintenance'),('6041','Property cleaning','operating','maintenance'),('6042','Tree trimming','operating','maintenance'),
    ('6043','Plumbing','operating','maintenance'),('6044','Electrician','operating','maintenance'),('6045','Garage door repair','operating','maintenance'),
    ('6020','Water and power','operating','utilities'),('6021','Gas','operating','utilities'),('6050','Trash services','operating','utilities'),
    ('7000','Other reserve expenses','reserve','capital'),('7010','Roof coating','reserve','capital'),('7020','Building exterior painting','reserve','capital'),('7030','Stucco replacement','reserve','capital'),('7040','Windows replacement','reserve','capital')) x(code,name,fund,section)
  on conflict (association_id,code) do update set name = excluded.name, section = excluded.section $$;
create function app.new_dashboard_accounts() returns trigger language plpgsql security definer set search_path = '' as $$ begin perform app.dashboard_accounts(new.id); return null; end $$;
create trigger seed_sections after insert on public.associations for each row execute function app.new_dashboard_accounts();
select app.dashboard_accounts(id) from public.associations;
revoke all on function app.dashboard_accounts(uuid), app.new_dashboard_accounts() from public, anon, authenticated;

-- Staff see each unit. An owner sees their own unit; the others are combined, with no unit named.
create function public.received_by_month(a uuid) returns table (month date, unit_id uuid, kind text, amount_cents bigint) language sql stable security definer set search_path = '' as $$
  with who as (select app.level(a,'payments') >= 1 as staff, app.is_owner(a) as owner),
  parts as (
    select p.received_on, p.unit_id, case when z.kind in ('ev_charging','reimbursement') then z.kind::text else 'dues' end k, coalesce(z.amount_cents, p.amount_cents) c
    from public.payments p left join public.payment_splits z on z.payment_id = p.id where p.association_id = a and p.voided_at is null),
  named as (select date_trunc('month', received_on)::date m, case when (select staff from who) or app.owns_unit(parts.unit_id) then parts.unit_id end u, k, c from parts where (select staff or owner from who))
  select m, u, k, sum(c)::bigint from named group by m, u, k order by m, u, k $$;
revoke all on function public.received_by_month(uuid) from public, anon; grant execute on function public.received_by_month(uuid) to authenticated;

-- The expense names above are placeholders. They are renamed or removed when the association's own ledger arrives.
-- An account with entries or a budget cannot be deleted, because those records point to it.
grant delete on public.accounts to authenticated;
create policy d on public.accounts for delete to authenticated using (app.level(association_id,'transactions') = 2 and kind = 'expense');
