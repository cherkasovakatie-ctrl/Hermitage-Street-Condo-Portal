-- A short note about a person in a unit, such as being away at college. The family's dates stay the same.
alter table public.unit_people add column note text not null default '' check (length(note) <= 300);
