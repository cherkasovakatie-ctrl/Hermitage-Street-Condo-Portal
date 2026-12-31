-- Cars kept at a unit. An electric car carries an insurance request until a current certificate is on file.
create table public.vehicles (
  id uuid primary key default gen_random_uuid(), association_id uuid not null, unit_id uuid not null, person_id uuid not null references public.people on delete cascade,
  model text not null check (model <> ''), color text not null default '', plate text not null default '' check (length(plate) <= 12), parking text not null default '', is_ev boolean not null default false,
  insurance_document_id uuid references public.documents on delete set null, insurance_expires_on date,
  foreign key (association_id,unit_id) references public.units (association_id,id) on delete cascade);
create index on public.vehicles (unit_id); create index on public.vehicles (person_id);
alter table public.vehicles enable row level security; revoke all on public.vehicles from anon, authenticated; grant select, insert, update, delete on public.vehicles to authenticated;
-- An owner sees the cars of people whose time at the unit they can see, so a buyer does not see the previous residents' cars.
create policy r on public.vehicles for select to authenticated using (app.level(association_id,'units') >= 1 or (app.owns_unit(unit_id) and exists (select 1 from public.unit_people x where x.unit_id = vehicles.unit_id and x.person_id = vehicles.person_id)));
create policy i on public.vehicles for insert to authenticated with check (app.level(association_id,'units') = 2);
create policy u on public.vehicles for update to authenticated using (app.level(association_id,'units') = 2) with check (app.level(association_id,'units') = 2);
create policy d on public.vehicles for delete to authenticated using (app.level(association_id,'units') = 2);
create trigger audit after insert or update or delete on public.vehicles for each row execute function app.audit();
