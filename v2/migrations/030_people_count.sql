-- Bedrooms, which owners live in their unit, and pet details. The portal shows a count of residents; it never stores anyone's age.
alter table public.units add column bedrooms int check (bedrooms between 0 and 10);
alter table public.unit_people add column lives_here boolean not null default true, add constraint only_owners_live_elsewhere check (relation = 'owner' or lives_here);
alter table public.pets add column breed text not null default '', add column birth_year int check (birth_year between 1980 and 2100);
update public.unit_people x set lives_here = false from public.units u where u.id = x.unit_id and u.rented and x.relation = 'owner';
