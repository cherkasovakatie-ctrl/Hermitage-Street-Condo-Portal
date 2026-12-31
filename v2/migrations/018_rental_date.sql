-- The date a unit was opened for rental. Move-in and move-out dates are starts_on and ends_on in unit_people.
alter table public.units add column rental_open_on date, add constraint rental_date_needs_rented check (rental_open_on is null or rented);
