-- The board's monthly financial review (Civ. Code 5500 and 5501) and the yearly managing agent fee statement (AB 739).
alter table public.associations add column board_size int check (board_size between 1 and 25);
grant update (board_size) on public.associations to authenticated;
alter table public.memberships add column is_treasurer boolean not null default false, add constraint treasurer_is_a_director check (role = 'board' or not is_treasurer);

create table public.reconciliations (
  association_id uuid not null, account_id uuid not null, month date not null check (extract(day from month) = 1),
  statement_cents bigint not null, in_transit_cents bigint not null default 0 check (in_transit_cents >= 0), outstanding_cents bigint not null default 0 check (outstanding_cents >= 0), note text not null default '',
  primary key (account_id,month), foreign key (association_id,account_id) references public.accounts (association_id,id));
create table public.review_months (
  association_id uuid not null references public.associations on delete cascade, month date not null check (extract(day from month) = 1), ratified_on date not null, minutes_document_id uuid references public.documents on delete set null,
  primary key (association_id,month), check (ratified_on >= month));
create table public.review_signoffs (
  association_id uuid not null references public.associations on delete cascade, month date not null check (extract(day from month) = 1), item text not null check (item in ('a','b','c','d','e','f','g')),
  user_id uuid not null default auth.uid() references auth.users on delete cascade, signed_at timestamptz not null default now(), primary key (association_id,month,item,user_id));
create table public.agent_fee_statements (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade, starts_on date not null, ends_on date not null check (ends_on > starts_on), separate_interests int not null check (separate_interests > 0),
  base_cents bigint not null default 0 check (base_cents >= 0), schedule_cents bigint not null default 0 check (schedule_cents >= 0), reimbursable_cents bigint not null default 0 check (reimbursable_cents >= 0), paid_cents bigint not null default 0 check (paid_cents >= 0), note text not null default '',
  unique (association_id,starts_on));

-- Only a board member with two-factor sign-in can sign a review, and only as themselves. The manager's account cannot.
create function app.is_director(a uuid) returns boolean language sql stable security definer set search_path = '' as $$ select app.two_factor() and exists (select 1 from public.memberships m where m.association_id = a and m.user_id = auth.uid() and m.role = 'board' and m.active) $$;
create function app.is_ratified(a uuid, m date) returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from public.review_months r where r.association_id = a and r.month = m) $$;
revoke all on function app.is_director(uuid), app.is_ratified(uuid,date) from public, anon; grant execute on function app.is_director(uuid), app.is_ratified(uuid,date) to authenticated;
do $$ declare t text; begin
  foreach t in array array['reconciliations','review_months','review_signoffs','agent_fee_statements'] loop
    execute format('alter table public.%I enable row level security; revoke all on public.%I from anon, authenticated; grant select on public.%I to authenticated; create policy r on public.%I for select to authenticated using (app.level(association_id,''transactions'') >= 1); create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t, t, t, t, t);
  end loop;
  foreach t in array array['reconciliations','review_months','agent_fee_statements'] loop
    execute format('grant insert, update, delete on public.%I to authenticated; create policy i on public.%I for insert to authenticated with check (app.level(association_id,''transactions'') = 2); create policy u on public.%I for update to authenticated using (app.level(association_id,''transactions'') = 2) with check (app.level(association_id,''transactions'') = 2); create policy d on public.%I for delete to authenticated using (app.level(association_id,''transactions'') = 2)', t, t, t, t);
  end loop;
end $$;
grant insert (association_id,month,item), delete on public.review_signoffs to authenticated;
create policy i on public.review_signoffs for insert to authenticated with check (user_id = (select auth.uid()) and app.is_director(association_id) and month <= current_date and (item = 'g' or not app.is_ratified(association_id, month)));
create policy d on public.review_signoffs for delete to authenticated using (user_id = (select auth.uid()) and app.is_director(association_id) and (item = 'g' or not app.is_ratified(association_id, month)));
