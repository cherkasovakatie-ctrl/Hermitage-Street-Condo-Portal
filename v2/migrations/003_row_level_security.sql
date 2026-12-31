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
grant usage on schema app to authenticated;
grant execute on function app.two_factor(), app.level(uuid,public.app_module), app.is_member(uuid), app.owns_unit(uuid) to authenticated;
-- create_association is not granted: a new association is set up by the project owner, not by any visitor who signs up.
grant execute on function public.accept_invitations(), public.issue_recurring(uuid,date), public.update_my_contact(uuid,text,text,text,text,boolean), public.balances_by_unit(uuid) to authenticated;
