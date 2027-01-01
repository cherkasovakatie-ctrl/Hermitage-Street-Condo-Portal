-- Size details of each unit, and the year the building was built.
alter table public.units add column bathrooms numeric(3,1) check (bathrooms between 0 and 10), add column square_feet int check (square_feet between 100 and 20000);
alter table public.associations add column year_built int check (year_built between 1800 and 2100); grant update (year_built) on public.associations to authenticated;
