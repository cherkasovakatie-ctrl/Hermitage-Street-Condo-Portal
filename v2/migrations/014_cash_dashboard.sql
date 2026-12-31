-- The dashboard is on the cash basis. Bank accounts are marked, so prepaid items and other assets are never counted as cash.
alter table public.accounts add column is_cash boolean not null default false, add constraint cash_is_an_asset check (kind = 'asset' or not is_cash);
update public.accounts set is_cash = true where code in ('1000','1100') and kind = 'asset';
grant insert (is_cash) on public.accounts to authenticated;
create function app.mark_cash_accounts() returns trigger language plpgsql security definer set search_path = '' as $$ begin update public.accounts set is_cash = true where association_id = new.id and code in ('1000','1100') and kind = 'asset'; return null; end $$;
revoke all on function app.mark_cash_accounts() from public, anon, authenticated;
create trigger set_cash_accounts after insert on public.associations for each row execute function app.mark_cash_accounts();

-- The calendar months in which a budget line is paid or received, for example {7,12}. Empty means every month.
create function app.valid_months(m smallint[]) returns boolean language sql immutable set search_path = '' as $$ select m is null or (cardinality(m) between 1 and 11 and m <@ array[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[] and cardinality(m) = (select count(distinct x) from unnest(m) x)) $$;
revoke all on function app.valid_months(smallint[]) from public, anon; grant execute on function app.valid_months(smallint[]) to authenticated;
alter table public.budgets add column months smallint[] check (app.valid_months(months));
