-- The address used for a unit that has none of its own. {unit} stands for the unit number.
alter table public.associations add column unit_address text not null default '' check (unit_address = '' or position('{unit}' in unit_address) > 0);
grant update (unit_address) on public.associations to authenticated;
