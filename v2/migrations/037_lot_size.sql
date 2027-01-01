-- The size of the lot the building stands on.
alter table public.associations add column lot_square_feet int check (lot_square_feet between 500 and 10000000); grant update (lot_square_feet) on public.associations to authenticated;
