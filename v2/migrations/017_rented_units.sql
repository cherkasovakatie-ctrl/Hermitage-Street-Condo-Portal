-- Marks units whose owner rents them out.
alter table public.units add column rented boolean not null default false;
