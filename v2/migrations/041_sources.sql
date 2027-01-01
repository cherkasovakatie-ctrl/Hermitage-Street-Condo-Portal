-- Where a fact comes from. Empty means the board entered it. A changed value loses its mark until someone checks it again.
alter table public.units add column source text check (source in ('public','unverified','sample')), add column source_note text not null default '' check (length(source_note) <= 300), add column parcel_no text not null default '' check (length(parcel_no) <= 40);
alter table public.unit_people add column source text check (source in ('public','unverified','sample')), add column source_note text not null default '' check (length(source_note) <= 300);
alter table public.building_facts add column source text check (source in ('public','unverified','sample')), add column source_note text not null default '' check (length(source_note) <= 300);
alter table public.associations add column building_source text check (building_source in ('public','unverified','sample')), add column sample_money boolean not null default false; grant update (sample_money) on public.associations to authenticated;
create function app.keep_source() returns trigger language plpgsql set search_path = '' as $$ begin
  if new.source is not distinct from old.source and old.source is not null and to_jsonb(new) - array['source_note','note','address','label','rented','rental_open_on','lives_here','relation'] <> to_jsonb(old) - array['source_note','note','address','label','rented','rental_open_on','lives_here','relation'] then new.source := null; new.source_note := ''; end if;
  return new; end $$;
create function app.keep_building_source() returns trigger language plpgsql set search_path = '' as $$ begin
  if (new.year_built, new.lot_square_feet) is distinct from (old.year_built, old.lot_square_feet) and new.building_source is not distinct from old.building_source then new.building_source := null; end if; return new; end $$;
revoke all on function app.keep_source(), app.keep_building_source() from public, anon, authenticated;
create trigger keep_source before update on public.units for each row execute function app.keep_source();
create trigger keep_source before update on public.unit_people for each row execute function app.keep_source();
create trigger keep_source before update on public.building_facts for each row execute function app.keep_source();
create trigger keep_building_source before update on public.associations for each row execute function app.keep_building_source();
