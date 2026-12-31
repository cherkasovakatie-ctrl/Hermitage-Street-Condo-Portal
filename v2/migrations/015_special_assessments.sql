-- Special assessments have their own income account, in the same fund as the capital work they pay for.
create function app.special_assessment_account() returns trigger language plpgsql security definer set search_path = '' as $$ begin insert into public.accounts (association_id,code,name,kind,fund) values (new.id,'4010','Special assessment income','income','reserve') on conflict do nothing; return null; end $$;
revoke all on function app.special_assessment_account() from public, anon, authenticated;
create trigger seed_special_assessment after insert on public.associations for each row execute function app.special_assessment_account();
insert into public.accounts (association_id,code,name,kind,fund) select id,'4010','Special assessment income','income','reserve' from public.associations on conflict do nothing;
do $$ declare f text; g text; begin
  f := pg_get_functiondef('public.general_ledger(uuid)'::regprocedure); g := replace(f, $q$when i.kind in ('regular_assessment','special_assessment') then '4000'$q$, $q$when i.kind = 'regular_assessment' then '4000' when i.kind = 'special_assessment' then '4010'$q$);
  if f = g then raise exception 'general_ledger was not changed'; end if; execute g;
  f := pg_get_functiondef('public.received_by_month(uuid)'::regprocedure); g := replace(f, $q$z.kind in ('ev_charging','reimbursement')$q$, $q$z.kind in ('ev_charging','reimbursement','special_assessment')$q$);
  if f = g then raise exception 'received_by_month was not changed'; end if; execute g;
end $$;
