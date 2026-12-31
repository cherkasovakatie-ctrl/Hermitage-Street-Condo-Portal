-- Energy upgrades an owner asks for or has installed: EV chargers, heat pumps, cooling, windows and gas-to-electric appliances.
create table public.unit_upgrades (
  id uuid primary key default gen_random_uuid(), association_id uuid not null, unit_id uuid not null,
  kind text not null check (kind in ('ev_charger','heat_pump_hvac','heat_pump_water','cooling','windows','appliance','other')), place text not null default 'unknown' check (place in ('unknown','unit','common')), energy_code text not null default 'unknown' check (energy_code in ('unknown','yes','no')),
  requested_on date, decision text not null default 'none' check (decision in ('none','approved','denied')), decided_on date, installed_on date, note text not null default '',
  proof_document_id uuid references public.documents on delete set null, insurance_document_id uuid references public.documents on delete set null, insurance_expires_on date,
  foreign key (association_id,unit_id) references public.units (association_id,id) on delete cascade, check ((decision = 'none') = (decided_on is null)));
create index on public.unit_upgrades (unit_id);
alter table public.unit_upgrades enable row level security; revoke all on public.unit_upgrades from anon, authenticated; grant select, insert, update, delete on public.unit_upgrades to authenticated;
create policy r on public.unit_upgrades for select to authenticated using (app.owns_unit(unit_id) or app.level(association_id,'units') >= 1);
create policy i on public.unit_upgrades for insert to authenticated with check (app.level(association_id,'units') = 2);
create policy u on public.unit_upgrades for update to authenticated using (app.level(association_id,'units') = 2) with check (app.level(association_id,'units') = 2);
create policy d on public.unit_upgrades for delete to authenticated using (app.level(association_id,'units') = 2);
create trigger audit after insert or update or delete on public.unit_upgrades for each row execute function app.audit();
