-- An archived vehicle may have only a known year. The date is then stored as January 1 of that year.
alter table public.vehicles add column ended_year_only boolean not null default false, add constraint vehicles_year_only_check check (not ended_year_only or (ended_on is not null and extract(month from ended_on) = 1 and extract(day from ended_on) = 1));
